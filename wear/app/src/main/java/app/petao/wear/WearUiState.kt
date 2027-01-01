package app.petao.wear

import app.petao.wear.model.ActiveWorkoutDraft
import app.petao.wear.model.PersistedAppState
import app.petao.wear.model.WorkoutDomainLogic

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

internal data class OngoingSummary(
    val title: String,
    val subtitle: String,
    val anchorCompletedAt: Long?,
    val key: String
)

internal fun buildOngoingSummary(
    draft: ActiveWorkoutDraft,
    restAlertSec: Int,
    isEnglish: Boolean = false
): OngoingSummary {
    val subtitle = if (draft.sessionKind == "indoor_climbing") {
        val done = draft.climbingRoutes.count { it.isCompleted }
        if (isEnglish) "$done/${draft.climbingRoutes.size} routes" else "$done/${draft.climbingRoutes.size} vías"
    } else {
        val done = draft.blocks.sumOf { b -> b.sets.count { it.isCompleted } }
        val total = draft.blocks.sumOf { it.sets.size }
        if (isEnglish) "$done/$total sets" else "$done/$total series"
    }
    val title = draft.name.ifBlank {
        if (draft.sessionKind == "indoor_climbing") {
            if (isEnglish) "Climbing" else "Escalada"
        } else {
            if (isEnglish) "Workout" else "Entreno"
        }
    }
    val anchor = WorkoutDomainLogic.findAnchorCompletedAt(draft)
    return OngoingSummary(
        title = title,
        subtitle = subtitle,
        anchorCompletedAt = anchor,
        key = "$title|$subtitle|${anchor ?: 0L}|$restAlertSec"
    )
}

internal fun resolveScreenAfterPull(
    curScreen: WearScreen,
    updatedDraft: ActiveWorkoutDraft?,
    prevClientRequestId: String?
): WearScreen {
    return when {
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

internal fun resolveInitialScreen(state: PersistedAppState): WearScreen = when {
    state.apiToken.isBlank() -> WearScreen.Pairing
    state.localDraft?.sessionKind == "indoor_climbing" -> WearScreen.ClimbingSession
    state.localDraft != null -> WearScreen.StrengthOverview
    else -> WearScreen.Home
}

internal fun resolveParentScreen(screen: WearScreen, sessionKind: String?): WearScreen? = when (screen) {
    is WearScreen.StrengthSet,
    is WearScreen.EquipmentPicker -> WearScreen.StrengthOverview
    is WearScreen.ClimbingRouteDetail,
    is WearScreen.ManualGradePicker -> WearScreen.ClimbingSession
    is WearScreen.Finish -> if (sessionKind == "indoor_climbing") {
        WearScreen.ClimbingSession
    } else {
        WearScreen.StrengthOverview
    }
    WearScreen.Pairing,
    WearScreen.Home,
    WearScreen.StrengthOverview,
    WearScreen.ClimbingSession -> null
}

internal fun applyCycledRestAlert(cur: PersistedAppState, nowMs: Long): Pair<PersistedAppState, Boolean> {
    val nextPreset = WorkoutDomainLogic.nextRestAlertPreset(cur.restAlertSec)
    val draft = cur.localDraft ?: return cur.copy(restAlertSec = nextPreset) to false
    return cur.copy(
        restAlertSec = nextPreset,
        localDraft = draft.copy(restAlertSec = nextPreset, metaUpdatedAtMs = nowMs),
        dirtyPendingSync = true
    ) to true
}
