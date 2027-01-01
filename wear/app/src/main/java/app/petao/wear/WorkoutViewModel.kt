package app.petao.wear

import android.app.Application
import android.content.Context
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import androidx.annotation.StringRes
import app.petao.wear.data.LocalWorkoutStore
import app.petao.wear.data.PetaoApiClient
import app.petao.wear.data.PetaoApiException
import app.petao.wear.model.ActiveWorkoutDraft
import app.petao.wear.model.DraftClimbingRoute
import app.petao.wear.model.DraftMutations
import app.petao.wear.model.DraftSetRow
import app.petao.wear.model.PendingFinishItem
import app.petao.wear.model.PersistedAppState
import app.petao.wear.model.PutLiveWorkoutRequest
import app.petao.wear.model.RoutineSummary
import app.petao.wear.model.WorkoutDomainLogic
import app.petao.wear.ongoing.LiveWorkoutOngoingService
import app.petao.wear.tile.PetaoQuickTileService
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID

class WorkoutViewModel(application: Application) : AndroidViewModel(application) {
    private val store = LocalWorkoutStore(application)
    private val api = PetaoApiClient()

    private val _ui = MutableStateFlow(
        run {
            val loaded = store.load()
            WearUiState(appState = loaded, screen = resolveInitialScreen(loaded))
        }
    )
    val ui: StateFlow<WearUiState> = _ui.asStateFlow()

    private val _clockSec = MutableStateFlow(System.currentTimeMillis() / 1000L)
    val clockSec: StateFlow<Long> = _clockSec.asStateFlow()

    private var pushJob: Job? = null
    private val pushMutex = Mutex()
    private val finishMutex = Mutex()
    private val saveMutex = Mutex()
    private var lastSyncedClock = 0L
    private var lastActivityEpochSec = System.currentTimeMillis() / 1000L
    private var authInvalid = false
    private var lastOngoingKey = ""

    init {
        startClockAndPolling()
        updateOngoingService(_ui.value.appState)
        if (_ui.value.appState.apiToken.isNotBlank()) {
            viewModelScope.launch {
                flushPendingFinishes()
                refreshAll()
            }
        }
    }

    fun refreshClock() {
        _clockSec.value = System.currentTimeMillis() / 1000L
    }

    private fun markUserActivity() {
        lastActivityEpochSec = System.currentTimeMillis() / 1000L
    }

    private fun startClockAndPolling() {
        viewModelScope.launch {
            while (true) {
                delay(1000L)
                val sec = System.currentTimeMillis() / 1000L
                _clockSec.value = sec
                val st = _ui.value.appState
                val pollIntervalSec = if (st.dirtyPendingSync || st.pendingFinishQueue.isNotEmpty() || (sec - lastActivityEpochSec) < 45L) 8L else 24L
                if (!authInvalid && st.apiToken.isNotBlank() && sec - lastSyncedClock >= pollIntervalSec) {
                    lastSyncedClock = sec
                    syncLoopTick()
                }
            }
        }
    }

    private fun vibrateShort() {
        try {
            val ctx = getApplication<Application>()
            val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                (ctx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager).defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                ctx.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
            }
            vibrator.vibrate(VibrationEffect.createOneShot(45L, VibrationEffect.DEFAULT_AMPLITUDE))
        } catch (_: Exception) {
            // Ignorar
        }
    }

    private fun persistAndUpdate(
        transform: (PersistedAppState) -> PersistedAppState,
        screenTransform: ((WearScreen, PersistedAppState) -> WearScreen)? = null
    ) {
        markUserActivity()
        var nextState = _ui.value.appState
        _ui.update { cur ->
            nextState = transform(cur.appState)
            val nextScreen = screenTransform?.invoke(cur.screen, nextState) ?: cur.screen
            cur.copy(appState = nextState, screen = nextScreen, errorMessage = null)
        }
        val snapshot = nextState
        viewModelScope.launch(Dispatchers.IO) {
            saveMutex.withLock { store.save(snapshot) }
        }
        updateOngoingService(snapshot)
    }

    private fun str(@StringRes id: Int, vararg args: Any): String =
        getApplication<Application>().getString(id, *args)

    private fun isEnglish(): Boolean = WorkoutDomainLogic.isEnglishLocale()

    private fun updateOngoingService(state: PersistedAppState) {
        val ctx = getApplication<Application>()
        val draft = state.localDraft
        if (draft == null) {
            if (lastOngoingKey != "NONE") {
                lastOngoingKey = "NONE"
                LiveWorkoutOngoingService.stop(ctx)
                runCatching { PetaoQuickTileService.requestUpdate(ctx) }
            }
            return
        }
        val summary = buildOngoingSummary(draft, state.restAlertSec, isEnglish = isEnglish())
        if (summary.key == lastOngoingKey) return
        lastOngoingKey = summary.key
        LiveWorkoutOngoingService.startOrUpdate(
            context = ctx,
            title = summary.title,
            subtitle = summary.subtitle,
            anchorCompletedAt = summary.anchorCompletedAt,
            restAlertSec = state.restAlertSec
        )
        runCatching { PetaoQuickTileService.requestUpdate(ctx) }
    }

    fun clearBanner() {
        _ui.update { it.copy(statusMessage = null, errorMessage = null) }
    }

    fun navigate(screen: WearScreen) {
        markUserActivity()
        _ui.update { it.copy(screen = screen, errorMessage = null) }
    }

    fun updateServerUrl(url: String) {
        persistAndUpdate({ it.copy(serverUrl = url.trim()) })
    }

    fun cycleRestAlertPreset() {
        vibrateShort()
        val nowMs = System.currentTimeMillis()
        var shouldPush = false
        persistAndUpdate({ cur ->
            val (next, push) = applyCycledRestAlert(cur, nowMs)
            shouldPush = push
            next
        })
        if (shouldPush) schedulePush(immediate = true)
    }

    fun unpair() {
        persistAndUpdate(
            transform = {
                PersistedAppState(serverUrl = it.serverUrl, restAlertSec = it.restAlertSec)
            },
            screenTransform = { _, _ -> WearScreen.Pairing }
        )
    }

    fun pairWithCode(serverUrl: String, code: String) {
        val cleanUrl = serverUrl.trim()
        if (cleanUrl.isBlank()) {
            _ui.update { it.copy(errorMessage = str(R.string.pair_err_missing_url)) }
            return
        }
        _ui.update { it.copy(isBusy = true, errorMessage = null, statusMessage = null) }
        viewModelScope.launch {
            val res = api.redeemPairCode(cleanUrl, code)
            res.onSuccess { pair ->
                authInvalid = false
                vibrateShort()
                persistAndUpdate(
                    transform = {
                        it.copy(
                            serverUrl = cleanUrl,
                            apiToken = pair.token,
                            timeZone = pair.timeZone.ifBlank { it.timeZone },
                            baseRevision = 0,
                            dirtyPendingSync = false,
                            pendingClearClientRequestId = null
                        )
                    },
                    screenTransform = { _, _ -> WearScreen.Home }
                )
                _ui.update { it.copy(isBusy = false, statusMessage = str(R.string.pair_status_paired)) }
                refreshAll()
            }.onFailure { err ->
                _ui.update {
                    it.copy(
                        isBusy = false,
                        errorMessage = err.message ?: str(R.string.pair_err_invalid_pin)
                    )
                }
            }
        }
    }

    fun onAppResumed() {
        val s = _ui.value.appState
        if (s.apiToken.isBlank() || authInvalid) return
        lastSyncedClock = System.currentTimeMillis() / 1000L
        viewModelScope.launch {
            flushPendingFinishes()
            if (_ui.value.appState.dirtyPendingSync) {
                pushDraftNow()
            } else {
                pullDraft(force = _ui.value.screen is WearScreen.Home)
            }
        }
    }

    fun refreshAll() {
        val s = _ui.value.appState
        if (s.apiToken.isBlank()) return
        authInvalid = false
        viewModelScope.launch {
            _ui.update { it.copy(isSyncing = true) }
            flushPendingFinishes()
            if (_ui.value.appState.dirtyPendingSync) {
                pushDraftNow()
                if (!_ui.value.appState.dirtyPendingSync) {
                    pullDraft(force = true)
                }
            } else {
                pullDraft(force = true)
            }
            if (!authInvalid) {
                api.listRoutines(_ui.value.appState.serverUrl, _ui.value.appState.apiToken)
                    .onSuccess { resp ->
                        persistAndUpdate({ it.copy(cachedRoutines = resp.items) })
                    }
            }
            _ui.update { it.copy(isSyncing = false) }
        }
    }

    private fun syncLoopTick() {
        val s = _ui.value.appState
        if (s.apiToken.isBlank() || authInvalid || _ui.value.isSyncing) return
        viewModelScope.launch {
            flushPendingFinishes()
            if (_ui.value.appState.dirtyPendingSync) {
                pushDraftNow()
            } else {
                pullDraft(force = false)
            }
        }
    }

    private suspend fun flushPendingFinishes() = finishMutex.withLock {
        val s = _ui.value.appState
        if (s.apiToken.isBlank() || authInvalid || s.pendingFinishQueue.isEmpty()) return@withLock
        val removeIds = mutableSetOf<String>()
        var restoreItem: PendingFinishItem? = null
        var restoreError: String? = null
        var syncedAny = false
        for (item in s.pendingFinishQueue) {
            val res = api.finishLiveWorkout(s.serverUrl, s.apiToken, item.draft, item.perceivedDifficulty)
            if (res.isSuccess) {
                removeIds.add(item.id)
                syncedAny = true
            } else {
                val err = res.exceptionOrNull()
                if (err is PetaoApiException && err.statusCode == 401) {
                    authInvalid = true
                    _ui.update { it.copy(errorMessage = str(R.string.vm_invalid_session)) }
                    break
                } else if (err is PetaoApiException && (err.statusCode == 400 || err.statusCode == 422)) {
                    removeIds.add(item.id)
                    if (restoreItem == null) {
                        restoreItem = item
                        restoreError = err.message ?: str(R.string.vm_fix_pending_fmt, err.statusCode)
                    }
                } else if (err is PetaoApiException && (err.statusCode == 404 || err.statusCode == 409)) {
                    removeIds.add(item.id)
                }
            }
        }
        if (removeIds.isNotEmpty()) {
            var restored = false
            persistAndUpdate(
                transform = { cur ->
                    val remaining = cur.pendingFinishQueue.filterNot { it.id in removeIds }
                    if (restoreItem != null && cur.localDraft == null) {
                        restored = true
                        cur.copy(
                            pendingFinishQueue = remaining,
                            localDraft = restoreItem.draft,
                            dirtyPendingSync = false,
                            forceReplacePending = false,
                            pendingClearClientRequestId = null
                        )
                    } else {
                        cur.copy(pendingFinishQueue = remaining)
                    }
                },
                screenTransform = { curScreen, updated ->
                    if (!restored) return@persistAndUpdate curScreen
                    val restoredDraft = updated.localDraft ?: return@persistAndUpdate curScreen
                    if (restoredDraft.sessionKind == "indoor_climbing") {
                        WearScreen.ClimbingSession
                    } else {
                        WearScreen.StrengthOverview
                    }
                }
            )
            if (restoreItem != null) {
                _ui.update { it.copy(errorMessage = restoreError) }
            } else if (syncedAny) {
                _ui.update { it.copy(statusMessage = str(R.string.vm_pending_synced)) }
            }
        }
    }

    private suspend fun pullDraft(force: Boolean) {
        val s = _ui.value.appState
        if (authInvalid) return
        val since = if (force) null else s.baseRevision
        api.getLiveWorkout(s.serverUrl, s.apiToken, since).onSuccess { resp ->
            if (resp.unchanged) return@onSuccess
            val cur = _ui.value.appState
            if (resp.revision > cur.baseRevision) markUserActivity()
            if (cur.dirtyPendingSync) return@onSuccess
            val pendingFinishIds = cur.pendingFinishQueue.mapNotNull { it.draft.clientRequestId }.toSet()
            if (resp.draft?.clientRequestId != null && resp.draft.clientRequestId in pendingFinishIds) {
                return@onSuccess
            }

            val prevClientRequestId = cur.localDraft?.clientRequestId
            var applied = false
            persistAndUpdate(
                transform = { current ->
                    // Re-comprobar dentro de _ui.update para evitar pisar ediciones concurrentes
                    if (current.dirtyPendingSync) {
                        current
                    } else {
                        applied = true
                        val nextExercises = if (resp.exercises.isNotEmpty()) resp.exercises else current.cachedExercises
                        val nextDraft = resp.draft
                        val syncedRest = nextDraft?.restAlertSec ?: current.restAlertSec
                        current.copy(
                            baseRevision = maxOf(current.baseRevision, resp.revision),
                            localDraft = nextDraft,
                            restAlertSec = syncedRest,
                            cachedExercises = nextExercises
                        )
                    }
                },
                screenTransform = { curScreen, updated ->
                    if (!applied) return@persistAndUpdate curScreen
                    resolveScreenAfterPull(curScreen, updated.localDraft, prevClientRequestId)
                }
            )
        }.onFailure { err ->
            if (err is PetaoApiException && err.statusCode == 401) {
                authInvalid = true
                _ui.update { it.copy(errorMessage = str(R.string.vm_invalid_session)) }
            } else if (force) {
                _ui.update { it.copy(errorMessage = err.message ?: str(R.string.vm_offline)) }
            }
        }
    }

    private fun schedulePush(immediate: Boolean = false) {
        pushJob?.cancel()
        pushJob = viewModelScope.launch {
            if (!immediate) delay(350L)
            pushDraftNow()
        }
    }

    private suspend fun pushDraftNow() = pushMutex.withLock {
        val s = _ui.value.appState
        if (s.apiToken.isBlank() || authInvalid || !s.dirtyPendingSync) return@withLock
        val req = PutLiveWorkoutRequest(
            baseRevision = s.baseRevision,
            source = "wear",
            forceReplace = s.forceReplacePending,
            expectedClientRequestId = if (s.localDraft == null) s.pendingClearClientRequestId else null,
            draft = s.localDraft
        )
        api.putLiveWorkout(s.serverUrl, s.apiToken, req).onSuccess { resp ->
            persistAndUpdate({ cur ->
                val localChangedWhileInFlight = cur.localDraft != req.draft
                // Si el usuario descartó/finalizó localmente mientras volaba un PUT no nulo, no resucitar
                if (cur.localDraft == null && req.draft != null) {
                    return@persistAndUpdate cur.copy(
                        baseRevision = maxOf(cur.baseRevision, resp.revision),
                        cachedExercises = if (resp.exercises.isNotEmpty()) resp.exercises else cur.cachedExercises
                    )
                }
                val finalDraft = when {
                    !localChangedWhileInFlight -> resp.draft
                    cur.localDraft != null && resp.draft != null ->
                        WorkoutDomainLogic.mergeDrafts(resp.draft, cur.localDraft)
                    else -> cur.localDraft
                }
                val syncedRest = finalDraft?.restAlertSec ?: cur.restAlertSec
                cur.copy(
                    baseRevision = maxOf(cur.baseRevision, resp.revision),
                    localDraft = finalDraft,
                    restAlertSec = syncedRest,
                    cachedExercises = if (resp.exercises.isNotEmpty()) resp.exercises else cur.cachedExercises,
                    dirtyPendingSync = localChangedWhileInFlight,
                    forceReplacePending = if (localChangedWhileInFlight) cur.forceReplacePending else false,
                    pendingClearClientRequestId = if (!localChangedWhileInFlight && req.draft == null) null else cur.pendingClearClientRequestId
                )
            })
        }.onFailure { err ->
            when {
                err is PetaoApiException && err.statusCode == 401 -> {
                    authInvalid = true
                    _ui.update { it.copy(errorMessage = str(R.string.vm_invalid_session)) }
                }
                err is PetaoApiException && err.statusCode == 400 -> {
                    persistAndUpdate({
                        it.copy(
                            dirtyPendingSync = false,
                            forceReplacePending = false,
                            pendingClearClientRequestId = null
                        )
                    })
                    _ui.update {
                        it.copy(errorMessage = err.message ?: str(R.string.vm_sync_error_400))
                    }
                    pullDraft(force = true)
                }
            }
        }
    }

    private fun todayLocalIso(): String {
        val tz = runCatching { ZoneId.of(_ui.value.appState.timeZone) }.getOrDefault(ZoneId.of("Europe/Madrid"))
        return LocalDate.now(tz).toString()
    }

    private fun makeUid(prefix: String): String =
        "${prefix}_${UUID.randomUUID().toString().replace("-", "").take(10)}"

    fun startRoutine(routine: RoutineSummary) {
        val s = _ui.value.appState
        _ui.update { it.copy(isBusy = true, errorMessage = null) }
        viewModelScope.launch {
            val res = api.startLiveWorkout(s.serverUrl, s.apiToken, "strength", routine.id)
            res.onSuccess { resp ->
                vibrateShort()
                persistAndUpdate(
                    transform = {
                        it.copy(
                            baseRevision = maxOf(it.baseRevision, resp.revision),
                            localDraft = resp.draft,
                            cachedExercises = if (resp.exercises.isNotEmpty()) resp.exercises else it.cachedExercises,
                            dirtyPendingSync = false,
                            forceReplacePending = false
                        )
                    },
                    screenTransform = { _, _ -> WearScreen.StrengthOverview }
                )
                _ui.update { it.copy(isBusy = false) }
            }.onFailure {
                // Fallback 100% offline con caché de rutina
                val (offlineDraft, offlineExercises) = DraftMutations.buildOfflineStrengthDraft(
                    routine = routine,
                    clientRequestId = makeUid("wk"),
                    dateIso = todayLocalIso(),
                    startedAtSec = System.currentTimeMillis() / 1000L,
                    restAlertSec = s.restAlertSec,
                    nowMs = System.currentTimeMillis(),
                    makeSetUid = { makeUid("set") },
                    exerciseFallbackPrefix = str(R.string.common_exercise)
                )
                vibrateShort()
                persistAndUpdate(
                    transform = {
                        it.copy(
                            localDraft = offlineDraft,
                            cachedExercises = offlineExercises,
                            dirtyPendingSync = true,
                            forceReplacePending = true
                        )
                    },
                    screenTransform = { _, _ -> WearScreen.StrengthOverview }
                )
                _ui.update { it.copy(isBusy = false, statusMessage = str(R.string.vm_started_offline)) }
            }
        }
    }

    fun startClimbing() {
        val s = _ui.value.appState
        _ui.update { it.copy(isBusy = true, errorMessage = null) }
        viewModelScope.launch {
            val res = api.startLiveWorkout(s.serverUrl, s.apiToken, "indoor_climbing", null)
            res.onSuccess { resp ->
                vibrateShort()
                persistAndUpdate(
                    transform = {
                        it.copy(
                            baseRevision = maxOf(it.baseRevision, resp.revision),
                            localDraft = resp.draft,
                            dirtyPendingSync = false,
                            forceReplacePending = false
                        )
                    },
                    screenTransform = { _, _ -> WearScreen.ClimbingSession }
                )
                _ui.update { it.copy(isBusy = false) }
            }.onFailure {
                val draft = DraftMutations.buildOfflineClimbingDraft(
                    clientRequestId = makeUid("wk"),
                    dateIso = todayLocalIso(),
                    startedAtSec = System.currentTimeMillis() / 1000L,
                    restAlertSec = s.restAlertSec,
                    nowMs = System.currentTimeMillis(),
                    defaultName = str(R.string.common_indoor_climbing)
                )
                vibrateShort()
                persistAndUpdate(
                    transform = {
                        it.copy(
                            localDraft = draft,
                            dirtyPendingSync = true,
                            forceReplacePending = true
                        )
                    },
                    screenTransform = { _, _ -> WearScreen.ClimbingSession }
                )
                _ui.update { it.copy(isBusy = false, statusMessage = str(R.string.vm_climbing_offline)) }
            }
        }
    }

    fun mutateDraft(immediateSync: Boolean = false, transform: (ActiveWorkoutDraft) -> ActiveWorkoutDraft) {
        val cur = _ui.value.appState.localDraft ?: return
        val next = transform(cur)
        persistAndUpdate({
            it.copy(localDraft = next, dirtyPendingSync = true)
        })
        schedulePush(immediate = immediateSync)
    }

    fun selectBlockEquipment(blockIndex: Int, equipment: String) {
        val nowMs = System.currentTimeMillis()
        vibrateShort()
        mutateDraft(immediateSync = true) { draft ->
            DraftMutations.selectBlockEquipment(draft, blockIndex, equipment, nowMs)
        }
        val firstPending = _ui.value.appState.localDraft?.blocks?.getOrNull(blockIndex)
            ?.sets?.indexOfFirst { !it.isCompleted }?.takeIf { it >= 0 } ?: 0
        navigate(WearScreen.StrengthSet(blockIndex, firstPending))
    }

    fun updateSet(blockIndex: Int, setIndex: Int, immediate: Boolean = false, transform: (DraftSetRow) -> DraftSetRow) {
        val nowMs = System.currentTimeMillis()
        mutateDraft(immediateSync = immediate) { draft ->
            DraftMutations.updateSet(draft, blockIndex, setIndex, nowMs, transform)
        }
    }

    fun addSetToBlock(blockIndex: Int) {
        val nowMs = System.currentTimeMillis()
        vibrateShort()
        val exMap = _ui.value.appState.cachedExercises.associateBy { it.id }
        var newIndex = 0
        mutateDraft(immediateSync = false) { draft ->
            val (updated, idx) = DraftMutations.addSetToBlock(draft, blockIndex, exMap, makeUid("set"), nowMs)
            newIndex = idx
            updated
        }
        navigate(WearScreen.StrengthSet(blockIndex, newIndex))
    }

    fun completeSetAndAdvance(blockIndex: Int, setIndex: Int) {
        val state = _ui.value.appState
        val draft = state.localDraft ?: return
        val result = DraftMutations.toggleSetCompletionAndFindNext(
            draft = draft,
            blockIndex = blockIndex,
            setIndex = setIndex,
            cachedExercises = state.cachedExercises,
            nowSec = System.currentTimeMillis() / 1000L,
            nowMs = System.currentTimeMillis()
        ) ?: return
        vibrateShort()
        persistAndUpdate({ it.copy(localDraft = result.first, dirtyPendingSync = true) })
        schedulePush(immediate = true)
        val nextPendingIdx = result.second
        val isNowCompleted = result.first.blocks.getOrNull(blockIndex)?.sets?.getOrNull(setIndex)?.isCompleted == true
        if (nextPendingIdx != null) {
            navigate(WearScreen.StrengthSet(blockIndex, nextPendingIdx))
        } else if (isNowCompleted) {
            navigate(WearScreen.StrengthOverview)
        }
    }

    fun addClimbingRoute(colorId: String? = null, manualGrade: String = "", completed: Boolean = true) {
        val nowSec = System.currentTimeMillis() / 1000L
        val nowMs = System.currentTimeMillis()
        vibrateShort()
        mutateDraft(immediateSync = true) { draft ->
            DraftMutations.addClimbingRoute(draft, makeUid("rt"), colorId, manualGrade, completed, nowSec, nowMs)
        }
    }

    fun preloadClimbingWarmups() {
        val plan = _ui.value.appState.localDraft?.climbingPlan ?: return
        if (plan.warmupColors.isEmpty()) return
        val nowMs = System.currentTimeMillis()
        vibrateShort()
        mutateDraft(immediateSync = true) { draft ->
            DraftMutations.preloadClimbingWarmups(
                draft,
                plan.warmupColors,
                nowMs,
                warmupNote = str(R.string.common_warmup)
            ) { makeUid("rt") }
        }
    }

    fun updateClimbingRoute(routeUid: String, immediate: Boolean = true, transform: (DraftClimbingRoute) -> DraftClimbingRoute) {
        val nowMs = System.currentTimeMillis()
        mutateDraft(immediateSync = immediate) { draft ->
            DraftMutations.updateClimbingRoute(draft, routeUid, nowMs, transform)
        }
    }

    fun duplicateClimbingRoute(routeUid: String) {
        val nowSec = System.currentTimeMillis() / 1000L
        val nowMs = System.currentTimeMillis()
        vibrateShort()
        mutateDraft(immediateSync = true) { draft ->
            DraftMutations.duplicateClimbingRoute(draft, routeUid, makeUid("rt"), nowSec, nowMs)
        }
    }

    fun deleteClimbingRoute(routeUid: String) {
        vibrateShort()
        mutateDraft(immediateSync = true) { draft ->
            DraftMutations.deleteClimbingRoute(draft, routeUid)
        }
        navigate(WearScreen.ClimbingSession)
    }

    fun discardDraft() {
        vibrateShort()
        persistAndUpdate(
            transform = {
                it.copy(
                    pendingClearClientRequestId = it.localDraft?.clientRequestId,
                    localDraft = null,
                    dirtyPendingSync = true,
                    forceReplacePending = true
                )
            },
            screenTransform = { _, _ -> WearScreen.Home }
        )
        schedulePush(immediate = true)
    }

    fun finishWorkout(perceivedDifficulty: String?, includeDirtyUnchecked: Boolean) {
        pushJob?.cancel()
        val state = _ui.value.appState
        val rawDraft = state.localDraft ?: return
        val nowSec = System.currentTimeMillis() / 1000L
        val finalDraft = DraftMutations.finalizeDraftForSubmission(
            rawDraft = rawDraft,
            perceivedDifficulty = perceivedDifficulty,
            includeDirtyUnchecked = includeDirtyUnchecked,
            nowSec = nowSec
        )

        val validationError = DraftMutations.validateDraftForFinish(finalDraft, isEnglish = isEnglish())
        if (validationError != null) {
            _ui.update { it.copy(errorMessage = validationError) }
            return
        }

        _ui.update { it.copy(isBusy = true, errorMessage = null) }
        viewModelScope.launch {
            val res = api.finishLiveWorkout(state.serverUrl, state.apiToken, finalDraft, perceivedDifficulty)
            res.onSuccess {
                vibrateShort()
                persistAndUpdate(
                    transform = {
                        it.copy(
                            localDraft = null,
                            dirtyPendingSync = false,
                            forceReplacePending = false,
                            pendingClearClientRequestId = null
                        )
                    },
                    screenTransform = { _, _ -> WearScreen.Home }
                )
                _ui.update { it.copy(isBusy = false, statusMessage = str(R.string.vm_workout_saved)) }
            }.onFailure { err ->
                // Error determinista HTTP 400: mantener borrador abierto para que el usuario corrija
                if (err is PetaoApiException && err.statusCode == 400) {
                    _ui.update {
                        it.copy(
                            isBusy = false,
                            errorMessage = err.message ?: str(R.string.vm_fix_before_save)
                        )
                    }
                    return@onFailure
                }
                if (err is PetaoApiException && err.statusCode == 401) {
                    authInvalid = true
                }
                // Si no hay red o es fallo transitorio (429/5xx), encolar para no perder la sesión
                val item = PendingFinishItem(
                    id = finalDraft.clientRequestId ?: makeUid("fin"),
                    draft = finalDraft,
                    perceivedDifficulty = perceivedDifficulty,
                    queuedAtSec = nowSec
                )
                persistAndUpdate(
                    transform = {
                        it.copy(
                            localDraft = null,
                            dirtyPendingSync = false,
                            forceReplacePending = false,
                            pendingClearClientRequestId = null,
                            pendingFinishQueue = it.pendingFinishQueue + item
                        )
                    },
                    screenTransform = { _, _ -> WearScreen.Home }
                )
                _ui.update {
                    it.copy(
                        isBusy = false,
                        statusMessage = str(R.string.vm_saved_offline_fmt, err.message?.take(24) ?: str(R.string.vm_no_network))
                    )
                }
            }
        }
    }
}
