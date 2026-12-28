package app.petao.wear

import android.app.Application
import android.content.Context
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import app.petao.wear.data.LocalWorkoutStore
import app.petao.wear.data.PetaoApiClient
import app.petao.wear.data.PetaoApiException
import app.petao.wear.model.ActiveWorkoutDraft
import app.petao.wear.model.DraftClimbingRoute
import app.petao.wear.model.DraftExerciseBlock
import app.petao.wear.model.DraftSetRow
import app.petao.wear.model.LiveExerciseLite
import app.petao.wear.model.PendingFinishItem
import app.petao.wear.model.PersistedAppState
import app.petao.wear.model.PutLiveWorkoutRequest
import app.petao.wear.model.RoutineSummary
import app.petao.wear.model.WorkoutDomainLogic
import app.petao.wear.ongoing.LiveWorkoutOngoingService
import app.petao.wear.tile.PetaoQuickTileService
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID

sealed interface WearScreen {
    data object Pairing : WearScreen
    data object Home : WearScreen
    data object StrengthOverview : WearScreen
    data class StrengthSet(val blockIndex: Int, val setIndex: Int) : WearScreen
    data class EquipmentPicker(val blockIndex: Int) : WearScreen
    data object ClimbingSession : WearScreen
    data class ClimbingRouteDetail(val routeUid: String) : WearScreen
    data object ManualGradePicker : WearScreen
    data object Finish : WearScreen
}

data class WearUiState(
    val appState: PersistedAppState = PersistedAppState(),
    val screen: WearScreen = WearScreen.Pairing,
    val isBusy: Boolean = false,
    val isSyncing: Boolean = false,
    val statusMessage: String? = null,
    val errorMessage: String? = null
)

class WorkoutViewModel(application: Application) : AndroidViewModel(application) {
    private val store = LocalWorkoutStore(application)
    private val api = PetaoApiClient()

    private val _ui = MutableStateFlow(
        run {
            val loaded = store.load()
            val initialScreen = when {
                loaded.apiToken.isBlank() -> WearScreen.Pairing
                loaded.localDraft?.sessionKind == "indoor_climbing" -> WearScreen.ClimbingSession
                loaded.localDraft != null -> WearScreen.StrengthOverview
                else -> WearScreen.Home
            }
            WearUiState(appState = loaded, screen = initialScreen)
        }
    )
    val ui: StateFlow<WearUiState> = _ui.asStateFlow()

    private val _clockSec = MutableStateFlow(System.currentTimeMillis() / 1000L)
    val clockSec: StateFlow<Long> = _clockSec.asStateFlow()

    private var pushJob: Job? = null
    private var lastSyncedClock = 0L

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

    private fun startClockAndPolling() {
        viewModelScope.launch {
            while (true) {
                delay(1000L)
                val sec = System.currentTimeMillis() / 1000L
                _clockSec.value = sec
                if (_ui.value.appState.apiToken.isNotBlank() && sec - lastSyncedClock >= 8L) {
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
        var nextState = _ui.value.appState
        _ui.update { cur ->
            nextState = transform(cur.appState)
            store.save(nextState)
            val nextScreen = screenTransform?.invoke(cur.screen, nextState) ?: cur.screen
            cur.copy(appState = nextState, screen = nextScreen, errorMessage = null)
        }
        updateOngoingService(nextState)
        runCatching { PetaoQuickTileService.requestUpdate(getApplication()) }
    }

    private fun updateOngoingService(state: PersistedAppState) {
        val ctx = getApplication<Application>()
        val draft = state.localDraft
        if (draft == null) {
            LiveWorkoutOngoingService.stop(ctx)
            return
        }
        val subtitle = if (draft.sessionKind == "indoor_climbing") {
            val done = draft.climbingRoutes.count { it.isCompleted }
            "$done/${draft.climbingRoutes.size} vías"
        } else {
            val done = draft.blocks.sumOf { b -> b.sets.count { it.isCompleted } }
            val total = draft.blocks.sumOf { it.sets.size }
            "$done/$total series"
        }
        val anchor = WorkoutDomainLogic.findAnchorCompletedAt(draft)
        LiveWorkoutOngoingService.startOrUpdate(
            context = ctx,
            title = draft.name.ifBlank { if (draft.sessionKind == "indoor_climbing") "Escalada" else "Entreno" },
            subtitle = subtitle,
            anchorCompletedAt = anchor,
            restAlertSec = state.restAlertSec
        )
    }

    fun clearBanner() {
        _ui.update { it.copy(statusMessage = null, errorMessage = null) }
    }

    fun navigate(screen: WearScreen) {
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
            val nextPreset = WorkoutDomainLogic.nextRestAlertPreset(cur.restAlertSec)
            val draft = cur.localDraft
            if (draft != null) {
                shouldPush = true
                cur.copy(
                    restAlertSec = nextPreset,
                    localDraft = draft.copy(restAlertSec = nextPreset, metaUpdatedAtMs = nowMs),
                    dirtyPendingSync = true
                )
            } else {
                cur.copy(restAlertSec = nextPreset)
            }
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
            _ui.update { it.copy(errorMessage = "Configura la URL del servidor") }
            return
        }
        _ui.update { it.copy(isBusy = true, errorMessage = null, statusMessage = null) }
        viewModelScope.launch {
            val res = api.redeemPairCode(cleanUrl, code)
            res.onSuccess { pair ->
                vibrateShort()
                persistAndUpdate(
                    transform = {
                        it.copy(
                            serverUrl = cleanUrl,
                            apiToken = pair.token,
                            baseRevision = 0,
                            dirtyPendingSync = false
                        )
                    },
                    screenTransform = { _, _ -> WearScreen.Home }
                )
                _ui.update { it.copy(isBusy = false, statusMessage = "Reloj vinculado") }
                refreshAll()
            }.onFailure { err ->
                _ui.update {
                    it.copy(
                        isBusy = false,
                        errorMessage = err.message ?: "PIN inválido o sin conexión"
                    )
                }
            }
        }
    }

    fun onAppResumed() {
        val s = _ui.value.appState
        if (s.apiToken.isBlank()) return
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
            api.listRoutines(_ui.value.appState.serverUrl, _ui.value.appState.apiToken)
                .onSuccess { resp ->
                    persistAndUpdate({ it.copy(cachedRoutines = resp.items) })
                }
            _ui.update { it.copy(isSyncing = false) }
        }
    }

    private fun syncLoopTick() {
        val s = _ui.value.appState
        if (s.apiToken.isBlank() || _ui.value.isSyncing) return
        viewModelScope.launch {
            flushPendingFinishes()
            if (_ui.value.appState.dirtyPendingSync) {
                pushDraftNow()
            } else {
                pullDraft(force = false)
            }
        }
    }

    private suspend fun flushPendingFinishes() {
        val s = _ui.value.appState
        if (s.apiToken.isBlank() || s.pendingFinishQueue.isEmpty()) return
        val remaining = mutableListOf<PendingFinishItem>()
        for (item in s.pendingFinishQueue) {
            val res = api.finishLiveWorkout(s.serverUrl, s.apiToken, item.draft, item.perceivedDifficulty)
            if (res.isFailure) {
                remaining.add(item)
            }
        }
        if (remaining.size != s.pendingFinishQueue.size) {
            persistAndUpdate({ it.copy(pendingFinishQueue = remaining) })
            _ui.update { it.copy(statusMessage = "Sesión pendiente sincronizada") }
        }
    }

    private suspend fun pullDraft(force: Boolean) {
        val s = _ui.value.appState
        val since = if (force) null else s.baseRevision
        api.getLiveWorkout(s.serverUrl, s.apiToken, since).onSuccess { resp ->
            if (resp.unchanged) return@onSuccess
            val cur = _ui.value.appState
            if (cur.dirtyPendingSync) return@onSuccess

            val prevClientRequestId = cur.localDraft?.clientRequestId
            val nextExercises = if (resp.exercises.isNotEmpty()) resp.exercises else cur.cachedExercises
            val nextDraft = resp.draft
            persistAndUpdate(
                transform = {
                    val syncedRest = nextDraft?.restAlertSec ?: it.restAlertSec
                    it.copy(
                        baseRevision = maxOf(it.baseRevision, resp.revision),
                        localDraft = nextDraft,
                        restAlertSec = syncedRest,
                        cachedExercises = nextExercises
                    )
                },
                screenTransform = { curScreen, updated ->
                    val updatedDraft = updated.localDraft
                    when {
                        updatedDraft == null && curScreen !is WearScreen.Pairing -> WearScreen.Home
                        updatedDraft != null && curScreen !is WearScreen.Pairing -> {
                            val isNewSession =
                                prevClientRequestId != null &&
                                updatedDraft.clientRequestId != null &&
                                prevClientRequestId != updatedDraft.clientRequestId
                            val isStrengthScreen =
                                curScreen is WearScreen.StrengthOverview ||
                                curScreen is WearScreen.StrengthSet ||
                                curScreen is WearScreen.EquipmentPicker
                            val isClimbingScreen =
                                curScreen is WearScreen.ClimbingSession ||
                                curScreen is WearScreen.ClimbingRouteDetail ||
                                curScreen is WearScreen.ManualGradePicker
                            when {
                                updatedDraft.sessionKind == "indoor_climbing" &&
                                    (curScreen is WearScreen.Home || isStrengthScreen || isNewSession) ->
                                    WearScreen.ClimbingSession
                                updatedDraft.sessionKind != "indoor_climbing" &&
                                    (curScreen is WearScreen.Home || isClimbingScreen || isNewSession) ->
                                    WearScreen.StrengthOverview
                                else -> curScreen
                            }
                        }
                        else -> curScreen
                    }
                }
            )
        }.onFailure { err ->
            if (err is PetaoApiException && err.statusCode == 401) {
                _ui.update { it.copy(errorMessage = "Sesión inválida · vuelve a vincular") }
            } else if (force) {
                _ui.update { it.copy(errorMessage = err.message ?: "Sin conexión") }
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

    private suspend fun pushDraftNow() {
        val s = _ui.value.appState
        if (s.apiToken.isBlank() || !s.dirtyPendingSync) return
        val req = PutLiveWorkoutRequest(
            baseRevision = s.baseRevision,
            source = "wear",
            forceReplace = s.forceReplacePending,
            draft = s.localDraft
        )
        api.putLiveWorkout(s.serverUrl, s.apiToken, req).onSuccess { resp ->
            val cur = _ui.value.appState
            // Solo limpiar dirty si no hubo un cambio posterior mientras volaba la petición
            val merged = if (cur.localDraft != null && resp.draft != null) {
                WorkoutDomainLogic.mergeDrafts(resp.draft, cur.localDraft)
            } else {
                resp.draft
            }
            val finalDraft = if (cur.localDraft == req.draft) resp.draft else merged
            persistAndUpdate({
                val syncedRest = finalDraft?.restAlertSec ?: it.restAlertSec
                it.copy(
                    baseRevision = maxOf(it.baseRevision, resp.revision),
                    localDraft = finalDraft,
                    restAlertSec = syncedRest,
                    cachedExercises = if (resp.exercises.isNotEmpty()) resp.exercises else it.cachedExercises,
                    dirtyPendingSync = cur.localDraft != req.draft,
                    forceReplacePending = false
                )
            })
        }.onFailure { err ->
            when {
                err is PetaoApiException && err.statusCode == 401 -> {
                    _ui.update { it.copy(errorMessage = "Sesión inválida · vuelve a vincular") }
                }
                err is PetaoApiException && err.statusCode == 400 -> {
                    persistAndUpdate({
                        it.copy(dirtyPendingSync = false, forceReplacePending = false)
                    })
                    _ui.update {
                        it.copy(errorMessage = err.message ?: "Error de sincronización (400)")
                    }
                    pullDraft(force = true)
                }
            }
        }
    }

    private fun todayMadridIso(): String = LocalDate.now(ZoneId.of("Europe/Madrid")).toString()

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
                val nowSec = System.currentTimeMillis() / 1000L
                val nowMs = System.currentTimeMillis()
                val blocks = routine.items.map { item ->
                    val defaultReps = if (item.targetRepsMax != null) {
                        ((item.targetRepsMin + item.targetRepsMax) / 2.0)
                    } else {
                        item.targetRepsMin.toDouble()
                    }
                    DraftExerciseBlock(
                        exerciseId = item.exerciseId,
                        equipment = item.equipment,
                        targetHint = if (item.targetRepsMax != null) {
                            "${item.targetSets}×${item.targetRepsMin}-${item.targetRepsMax}"
                        } else {
                            "${item.targetSets}×${item.targetRepsMin}"
                        },
                        defaultReps = defaultReps,
                        routineItemNotes = item.notes,
                        blockNote = "",
                        sets = List(item.targetSets.coerceAtLeast(1)) {
                            DraftSetRow(
                                uid = makeUid("set"),
                                repsInput = WorkoutDomainLogic.formatReps(defaultReps),
                                updatedAtMs = nowMs
                            )
                        },
                        updatedAtMs = nowMs
                    )
                }
                val offlineExercises = routine.items.map { item ->
                    LiveExerciseLite(
                        id = item.exerciseId,
                        name = item.exerciseName.ifBlank { "Ejercicio #${item.exerciseId}" },
                        equipment = item.equipment,
                        loadMode = item.loadMode,
                        loadUnit = item.loadUnit,
                        loadOptions = item.loadOptions
                    )
                }
                val offlineDraft = ActiveWorkoutDraft(
                    clientRequestId = makeUid("wk"),
                    sessionKind = "strength",
                    routineId = routine.id,
                    name = routine.name,
                    dateIso = todayMadridIso(),
                    startedAt = nowSec,
                    blocks = blocks,
                    metaUpdatedAtMs = nowMs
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
                _ui.update { it.copy(isBusy = false, statusMessage = "Iniciado offline") }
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
                val nowSec = System.currentTimeMillis() / 1000L
                val nowMs = System.currentTimeMillis()
                val draft = ActiveWorkoutDraft(
                    clientRequestId = makeUid("wk"),
                    sessionKind = "indoor_climbing",
                    name = "Escalada indoor",
                    dateIso = todayMadridIso(),
                    startedAt = nowSec,
                    metaUpdatedAtMs = nowMs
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
                _ui.update { it.copy(isBusy = false, statusMessage = "Escalada offline") }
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
            val updatedBlocks = draft.blocks.mapIndexed { idx, block ->
                if (idx != blockIndex) block
                else block.copy(equipment = equipment, updatedAtMs = nowMs)
            }
            draft.copy(blocks = updatedBlocks)
        }
        val firstPending = _ui.value.appState.localDraft?.blocks?.getOrNull(blockIndex)
            ?.sets?.indexOfFirst { !it.isCompleted }?.takeIf { it >= 0 } ?: 0
        navigate(WearScreen.StrengthSet(blockIndex, firstPending))
    }

    fun updateSet(blockIndex: Int, setIndex: Int, immediate: Boolean = false, transform: (DraftSetRow) -> DraftSetRow) {
        val nowMs = System.currentTimeMillis()
        mutateDraft(immediateSync = immediate) { draft ->
            val blocks = draft.blocks.mapIndexed { bi, b ->
                if (bi != blockIndex) b
                else {
                    val sets = b.sets.mapIndexed { si, s ->
                        if (si != setIndex) s else transform(s).copy(dirtyByUser = true, updatedAtMs = nowMs)
                    }
                    b.copy(sets = sets)
                }
            }
            draft.copy(blocks = blocks)
        }
    }

    fun addSetToBlock(blockIndex: Int) {
        val nowMs = System.currentTimeMillis()
        vibrateShort()
        val exMap = _ui.value.appState.cachedExercises.associateBy { it.id }
        var newIndex = 0
        mutateDraft(immediateSync = false) { draft ->
            val blocks = draft.blocks.mapIndexed { bi, b ->
                if (bi != blockIndex) b
                else {
                    val ex = exMap[b.exerciseId]
                    val defaultLabel = if (ex?.loadMode == "options") ex.loadOptions.firstOrNull() else null
                    val newSet = DraftSetRow(
                        uid = makeUid("set"),
                        loadLabel = defaultLabel,
                        updatedAtMs = nowMs
                    )
                    newIndex = b.sets.size
                    b.copy(sets = b.sets + newSet)
                }
            }
            draft.copy(blocks = blocks)
        }
        navigate(WearScreen.StrengthSet(blockIndex, newIndex))
    }

    fun completeSetAndAdvance(blockIndex: Int, setIndex: Int) {
        val state = _ui.value.appState
        val draft = state.localDraft ?: return
        val block = draft.blocks.getOrNull(blockIndex) ?: return
        val row = block.sets.getOrNull(setIndex) ?: return
        val ex = state.cachedExercises.firstOrNull { it.id == block.exerciseId }
        val loadMode = ex?.loadMode ?: "weight"
        val defaultLabel = if (loadMode == "options") ex?.loadOptions?.firstOrNull() else null
        val activeEquip = block.equipment ?: ex?.equipment
        val prevSession = activeEquip?.let { eq -> ex?.byEquipment?.firstOrNull { it.equipment == eq }?.previousSession }
            ?: ex?.previousSession
        val prevSet = prevSession?.sets?.getOrNull(setIndex)
        val copyable = if (loadMode in listOf("weight", "assisted", "custom_number")) {
            WorkoutDomainLogic.copyableWeightForSet(block.sets, setIndex, prevSet)
        } else null

        val nextDone = !row.isCompleted
        val nowSec = System.currentTimeMillis() / 1000L
        val nowMs = System.currentTimeMillis()
        vibrateShort()

        updateSet(blockIndex, setIndex, immediate = true) { current ->
            WorkoutDomainLogic.completeSetWithAutoFill(
                row = current,
                nextCompleted = nextDone,
                loadMode = loadMode,
                defaultLoadLabel = defaultLabel,
                copyableWeight = copyable,
                prevSet = prevSet,
                defaultReps = block.defaultReps,
                nowSec = nowSec,
                nowMs = nowMs
            )
        }

        if (nextDone) {
            val nextPendingIdx = block.sets.indices.firstOrNull { idx ->
                idx > setIndex && !block.sets[idx].isCompleted
            }
            if (nextPendingIdx != null) {
                navigate(WearScreen.StrengthSet(blockIndex, nextPendingIdx))
            }
        }
    }

    fun addClimbingRoute(colorId: String? = null, manualGrade: String = "", completed: Boolean = true) {
        val nowSec = System.currentTimeMillis() / 1000L
        val nowMs = System.currentTimeMillis()
        vibrateShort()
        val route = DraftClimbingRoute(
            uid = makeUid("rt"),
            colors = if (colorId != null) listOf(colorId) else emptyList(),
            manualGradeInput = manualGrade,
            attempts = 1,
            isCompleted = completed,
            completedAt = if (completed) nowSec else null,
            notes = "",
            updatedAtMs = nowMs
        )
        mutateDraft(immediateSync = true) { draft ->
            draft.copy(climbingRoutes = draft.climbingRoutes + route)
        }
    }

    fun preloadClimbingWarmups() {
        val plan = _ui.value.appState.localDraft?.climbingPlan ?: return
        if (plan.warmupColors.isEmpty()) return
        val nowMs = System.currentTimeMillis()
        vibrateShort()
        val warmups = plan.warmupColors.map { colorId ->
            DraftClimbingRoute(
                uid = makeUid("rt"),
                colors = listOf(colorId),
                attempts = 1,
                isCompleted = false,
                notes = "Calentamiento",
                updatedAtMs = nowMs
            )
        }
        mutateDraft(immediateSync = true) { draft ->
            draft.copy(climbingRoutes = draft.climbingRoutes + warmups)
        }
    }

    fun updateClimbingRoute(routeUid: String, immediate: Boolean = true, transform: (DraftClimbingRoute) -> DraftClimbingRoute) {
        val nowMs = System.currentTimeMillis()
        mutateDraft(immediateSync = immediate) { draft ->
            draft.copy(
                climbingRoutes = draft.climbingRoutes.map { r ->
                    if (r.uid != routeUid) r else transform(r).copy(updatedAtMs = nowMs)
                }
            )
        }
    }

    fun duplicateClimbingRoute(routeUid: String) {
        val nowSec = System.currentTimeMillis() / 1000L
        val nowMs = System.currentTimeMillis()
        vibrateShort()
        mutateDraft(immediateSync = true) { draft ->
            val src = draft.climbingRoutes.firstOrNull { it.uid == routeUid } ?: return@mutateDraft draft
            val copy = src.copy(
                uid = makeUid("rt"),
                completedAt = if (src.isCompleted) nowSec else null,
                updatedAtMs = nowMs
            )
            draft.copy(climbingRoutes = draft.climbingRoutes + copy)
        }
    }

    fun deleteClimbingRoute(routeUid: String) {
        vibrateShort()
        mutateDraft(immediateSync = true) { draft ->
            val deleted = ((draft.deletedItemUids ?: emptyList()) + routeUid).distinct().takeLast(200)
            draft.copy(
                climbingRoutes = draft.climbingRoutes.filterNot { it.uid == routeUid },
                deletedItemUids = deleted
            )
        }
        navigate(WearScreen.ClimbingSession)
    }

    fun discardDraft() {
        vibrateShort()
        persistAndUpdate(
            transform = {
                it.copy(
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
        val state = _ui.value.appState
        val rawDraft = state.localDraft ?: return
        val nowSec = System.currentTimeMillis() / 1000L
        val finalDraft = if (includeDirtyUnchecked) {
            rawDraft.copy(
                perceivedDifficulty = perceivedDifficulty,
                blocks = rawDraft.blocks.map { b ->
                    b.copy(sets = b.sets.map { s ->
                        if (!s.isCompleted && s.dirtyByUser && WorkoutDomainLogic.parseReps(s.repsInput) > 0.0) {
                            s.copy(isCompleted = true, completedAt = s.completedAt ?: nowSec)
                        } else s
                    })
                }
            )
        } else {
            rawDraft.copy(perceivedDifficulty = perceivedDifficulty)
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
                            baseRevision = it.baseRevision + 1
                        )
                    },
                    screenTransform = { _, _ -> WearScreen.Home }
                )
                _ui.update { it.copy(isBusy = false, statusMessage = "¡Entreno guardado!") }
            }.onFailure { err ->
                // Si no hay red, encolar en pendingFinishQueue para no perder la sesión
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
                            pendingFinishQueue = it.pendingFinishQueue + item
                        )
                    },
                    screenTransform = { _, _ -> WearScreen.Home }
                )
                _ui.update {
                    it.copy(
                        isBusy = false,
                        statusMessage = "Guardado offline (${err.message?.take(24) ?: "sin red"})"
                    )
                }
            }
        }
    }
}
