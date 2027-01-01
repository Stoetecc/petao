package app.petao.wear

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.wear.ambient.AmbientLifecycleObserver
import androidx.wear.compose.material.Text
import androidx.wear.compose.material.TimeText
import app.petao.wear.model.WorkoutDomainLogic
import app.petao.wear.ui.screens.ClimbingRouteDetailScreen
import app.petao.wear.ui.screens.ClimbingSessionScreen
import app.petao.wear.ui.screens.EquipmentPickerScreen
import app.petao.wear.ui.screens.FinishWorkoutScreen
import app.petao.wear.ui.screens.HomeLauncherScreen
import app.petao.wear.ui.screens.ManualGradePickerScreen
import app.petao.wear.ui.screens.PairingScreen
import app.petao.wear.ui.screens.StrengthSessionScreen
import app.petao.wear.ui.screens.StrengthSetScreen
import app.petao.wear.ui.theme.PetaoColors
import app.petao.wear.ui.theme.PetaoWearTheme
import kotlinx.coroutines.flow.MutableStateFlow

class MainActivity : ComponentActivity() {
    private val vm: WorkoutViewModel by viewModels()
    private val isAmbient = MutableStateFlow(false)

    private val ambientObserver = AmbientLifecycleObserver(
        this,
        object : AmbientLifecycleObserver.AmbientLifecycleCallback {
            override fun onEnterAmbient(ambientDetails: AmbientLifecycleObserver.AmbientDetails) {
                isAmbient.value = true
            }

            override fun onExitAmbient() {
                isAmbient.value = false
            }

            override fun onUpdateAmbient() {
                vm.refreshClock()
            }
        }
    )

    private val notificationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { /* La app funciona igual si el usuario omite el permiso */ }

    override fun onResume() {
        super.onResume()
        vm.onAppResumed()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        lifecycle.addObserver(ambientObserver)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }

        setContent {
            PetaoWearTheme {
                val ui by vm.ui.collectAsState()
                val ambient by isAmbient.collectAsState()
                val draft = ui.appState.localDraft
                val parentScreen = if (ambient) null else resolveParentScreen(ui.screen, draft?.sessionKind)
                BackHandler(enabled = parentScreen != null) {
                    parentScreen?.let(vm::navigate)
                }

                if (ambient && draft != null) {
                    val nowSec by vm.clockSec.collectAsState()
                    val elapsedMin = ((nowSec - draft.startedAt).coerceAtLeast(0L)) / 60L
                    val subtitle = if (draft.sessionKind == "indoor_climbing") {
                        stringResource(
                            R.string.common_routes_progress_fmt,
                            draft.climbingRoutes.count { it.isCompleted },
                            draft.climbingRoutes.size
                        )
                    } else {
                        val done = draft.blocks.sumOf { b -> b.sets.count { it.isCompleted } }
                        val total = draft.blocks.sumOf { it.sets.size }
                        stringResource(R.string.common_sets_progress_fmt, done, total)
                    }
                    Column(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(PetaoColors.Black),
                        verticalArrangement = Arrangement.Center,
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        TimeText()
                        Text(
                            text = draft.name.ifBlank { stringResource(R.string.app_name) },
                            color = PetaoColors.TextMuted,
                            fontSize = 14.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = stringResource(R.string.common_ambient_summary_fmt, subtitle, elapsedMin),
                            color = PetaoColors.TextPrimary,
                            fontSize = 18.sp,
                            fontWeight = FontWeight.Normal
                        )
                    }
                    return@PetaoWearTheme
                }

                Box(modifier = Modifier.fillMaxSize()) {
                when (val screen = ui.screen) {
                    is WearScreen.Pairing -> PairingScreen(
                        serverUrl = ui.appState.serverUrl,
                        isBusy = ui.isBusy,
                        errorMessage = ui.errorMessage,
                        onPair = vm::pairWithCode
                    )

                    is WearScreen.Home -> HomeLauncherScreen(
                        routines = ui.appState.cachedRoutines,
                        pendingFinishCount = ui.appState.pendingFinishQueue.size,
                        isSyncing = ui.isSyncing,
                        isBusy = ui.isBusy,
                        statusMessage = ui.statusMessage,
                        errorMessage = ui.errorMessage,
                        onStartClimbing = vm::startClimbing,
                        onStartRoutine = vm::startRoutine,
                        onRefresh = vm::refreshAll,
                        onUnpair = vm::unpair
                    )

                    is WearScreen.StrengthOverview -> if (draft != null) {
                        StrengthSessionScreen(
                            draft = draft,
                            exercises = ui.appState.cachedExercises,
                            clockSec = vm.clockSec,
                            restAlertSec = ui.appState.restAlertSec,
                            dirtyPendingSync = ui.appState.dirtyPendingSync,
                            onCycleRestAlert = vm::cycleRestAlertPreset,
                            onOpenBlock = { bi, si -> vm.navigate(WearScreen.StrengthSet(bi, si)) },
                            onOpenEquipmentPicker = { bi -> vm.navigate(WearScreen.EquipmentPicker(bi)) },
                            onOpenFinish = { vm.navigate(WearScreen.Finish) },
                            onDiscard = vm::discardDraft
                        )
                    } else {
                        LaunchedEffect(Unit) { vm.navigate(WearScreen.Home) }
                    }

                    is WearScreen.EquipmentPicker -> {
                        val block = draft?.blocks?.getOrNull(screen.blockIndex)
                        if (draft != null && block != null) {
                            val ex = ui.appState.cachedExercises.firstOrNull { it.id == block.exerciseId }
                            EquipmentPickerScreen(
                                exerciseName = ex?.name ?: stringResource(R.string.common_equipment),
                                onSelect = { eq -> vm.selectBlockEquipment(screen.blockIndex, eq) },
                                onBack = { vm.navigate(WearScreen.StrengthOverview) }
                            )
                        } else {
                            LaunchedEffect(Unit) { vm.navigate(WearScreen.StrengthOverview) }
                        }
                    }

                    is WearScreen.StrengthSet -> {
                        val block = draft?.blocks?.getOrNull(screen.blockIndex)
                        if (block != null) {
                            val ex = ui.appState.cachedExercises.firstOrNull { it.id == block.exerciseId }
                            val anchor = WorkoutDomainLogic.findAnchorCompletedAt(draft)
                            StrengthSetScreen(
                                block = block,
                                exercise = ex,
                                setIndex = screen.setIndex,
                                anchorCompletedAt = anchor,
                                clockSec = vm.clockSec,
                                restAlertSec = ui.appState.restAlertSec,
                                onBack = { vm.navigate(WearScreen.StrengthOverview) },
                                onSelectSet = { nextIdx ->
                                    vm.navigate(WearScreen.StrengthSet(screen.blockIndex, nextIdx))
                                },
                                onAddSet = { vm.addSetToBlock(screen.blockIndex) },
                                onUpdateSet = { fn -> vm.updateSet(screen.blockIndex, screen.setIndex, transform = fn) },
                                onCompleteSet = { vm.completeSetAndAdvance(screen.blockIndex, screen.setIndex) },
                                onCycleRestAlert = vm::cycleRestAlertPreset
                            )
                        } else {
                            LaunchedEffect(Unit) { vm.navigate(WearScreen.StrengthOverview) }
                        }
                    }

                    is WearScreen.ClimbingSession -> if (draft != null) {
                        ClimbingSessionScreen(
                            draft = draft,
                            clockSec = vm.clockSec,
                            restAlertSec = ui.appState.restAlertSec,
                            dirtyPendingSync = ui.appState.dirtyPendingSync,
                            onCycleRestAlert = vm::cycleRestAlertPreset,
                            onQuickAddColor = { colorId -> vm.addClimbingRoute(colorId = colorId, completed = true) },
                            onOpenManualGrade = { vm.navigate(WearScreen.ManualGradePicker) },
                            onPreloadWarmups = vm::preloadClimbingWarmups,
                            onUpdateRoute = { uid, fn -> vm.updateClimbingRoute(uid, transform = fn) },
                            onOpenRouteDetail = { uid -> vm.navigate(WearScreen.ClimbingRouteDetail(uid)) },
                            onOpenFinish = { vm.navigate(WearScreen.Finish) },
                            onDiscard = vm::discardDraft
                        )
                    } else {
                        LaunchedEffect(Unit) { vm.navigate(WearScreen.Home) }
                    }

                    is WearScreen.ClimbingRouteDetail -> {
                        val route = draft?.climbingRoutes?.firstOrNull { it.uid == screen.routeUid }
                        if (route != null) {
                            ClimbingRouteDetailScreen(
                                route = route,
                                recommendedMaxAttempts = draft.climbingPlan?.recommendedMaxAttempts,
                                onBack = { vm.navigate(WearScreen.ClimbingSession) },
                                onUpdate = { fn -> vm.updateClimbingRoute(route.uid, transform = fn) },
                                onDuplicate = { vm.duplicateClimbingRoute(route.uid) },
                                onDelete = { vm.deleteClimbingRoute(route.uid) }
                            )
                        } else {
                            LaunchedEffect(Unit) { vm.navigate(WearScreen.ClimbingSession) }
                        }
                    }

                    is WearScreen.ManualGradePicker -> ManualGradePickerScreen(
                        onPickGrade = { grade ->
                            vm.addClimbingRoute(colorId = null, manualGrade = grade, completed = true)
                            vm.navigate(WearScreen.ClimbingSession)
                        },
                        onBack = { vm.navigate(WearScreen.ClimbingSession) }
                    )

                    is WearScreen.Finish -> if (draft != null) {
                        FinishWorkoutScreen(
                            draft = draft,
                            isBusy = ui.isBusy,
                            onBack = {
                                vm.navigate(resolveParentScreen(screen, draft.sessionKind) ?: WearScreen.Home)
                            },
                            onConfirmFinish = vm::finishWorkout
                        )
                    } else {
                        LaunchedEffect(Unit) { vm.navigate(WearScreen.Home) }
                    }
                }

                val showGlobalError =
                    !ui.errorMessage.isNullOrBlank() &&
                        ui.screen !is WearScreen.Pairing &&
                        ui.screen !is WearScreen.Home
                if (showGlobalError) {
                    Text(
                        text = ui.errorMessage.orEmpty(),
                        color = PetaoColors.TextPrimary,
                        fontSize = 10.sp,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        textAlign = TextAlign.Center,
                        modifier = Modifier
                            .align(Alignment.TopCenter)
                            .fillMaxWidth(0.82f)
                            .padding(top = 18.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(PetaoColors.Rose.copy(alpha = 0.9f))
                            .clickable { vm.clearBanner() }
                            .padding(horizontal = 8.dp, vertical = 4.dp)
                    )
                }
                }
            }
        }
    }
}
