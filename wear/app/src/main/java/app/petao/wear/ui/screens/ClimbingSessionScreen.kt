package app.petao.wear.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.itemsIndexed
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState
import androidx.wear.compose.material.PositionIndicator
import androidx.wear.compose.material.Scaffold
import androidx.wear.compose.material.Text
import androidx.wear.compose.material.TimeText
import app.petao.wear.model.ActiveWorkoutDraft
import app.petao.wear.model.DraftClimbingRoute
import app.petao.wear.model.NaturalClimbLevels
import app.petao.wear.model.WorkoutDomainLogic
import app.petao.wear.ui.theme.PetaoColors
import kotlinx.coroutines.flow.StateFlow

@Composable
fun ClimbingSessionScreen(
    draft: ActiveWorkoutDraft,
    clockSec: StateFlow<Long>,
    restAlertSec: Int,
    dirtyPendingSync: Boolean,
    onCycleRestAlert: () -> Unit,
    onQuickAddColor: (String) -> Unit,
    onOpenManualGrade: () -> Unit,
    onPreloadWarmups: () -> Unit,
    onUpdateRoute: (String, (DraftClimbingRoute) -> DraftClimbingRoute) -> Unit,
    onOpenRouteDetail: (String) -> Unit,
    onOpenFinish: () -> Unit,
    onDiscard: () -> Unit
) {
    val listState = rememberScalingLazyListState()
    val routes = draft.climbingRoutes
    val lastRoute = routes.lastOrNull()
    val anchor = remember(routes, draft.recordItemTimestamps) {
        WorkoutDomainLogic.findAnchorCompletedAt(draft)
    }
    val plan = draft.climbingPlan

    Scaffold(
        timeText = { TimeText() },
        positionIndicator = { PositionIndicator(scalingLazyListState = listState) }
    ) {
        ScalingLazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .background(PetaoColors.Black),
            state = listState,
            verticalArrangement = Arrangement.spacedBy(5.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            // Header: timer + rest + plan progress
            item {
                Column(
                    modifier = Modifier.fillMaxWidth(0.92f),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(3.dp)
                ) {
                    Text(
                        text = if (plan != null) {
                            "Escalada · ${routes.size}/${plan.recommendedMinRoutes}-${plan.recommendedMaxRoutes}"
                        } else {
                            "Escalada · ${routes.count { it.isCompleted }}/${routes.size}"
                        },
                        color = PetaoColors.Amber,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Bold,
                        maxLines = 1
                    )
                    ClimbingTimersRow(
                        startedAt = draft.startedAt,
                        anchorCompletedAt = anchor,
                        clockSec = clockSec,
                        restAlertSec = restAlertSec,
                        dirtyPendingSync = dirtyPendingSync,
                        onCycleRestAlert = onCycleRestAlert
                    )
                }
            }

            // Quick card for the LAST logged route (+1 attempt / Top <-> Project)
            if (lastRoute != null) {
                item {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth(0.94f)
                            .clip(RoundedCornerShape(12.dp))
                            .background(PetaoColors.Surface)
                            .border(1.dp, PetaoColors.Amber.copy(alpha = 0.55f), RoundedCornerShape(12.dp))
                            .clickable { onOpenRouteDetail(lastRoute.uid) }
                            .padding(horizontal = 10.dp, vertical = 7.dp),
                        verticalArrangement = Arrangement.spacedBy(5.dp)
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(5.dp)
                        ) {
                            Text(
                                text = "R${routes.size}",
                                color = PetaoColors.TextMuted,
                                fontSize = 10.sp,
                                fontWeight = FontWeight.Bold
                            )
                            lastRoute.colors.forEach { cid ->
                                val hex = NaturalClimbLevels.BY_ID[cid]?.hex ?: 0xFF71717A
                                Box(
                                    modifier = Modifier
                                        .size(9.dp)
                                        .clip(CircleShape)
                                        .background(Color(hex))
                                        .border(0.8.dp, Color.White.copy(alpha = 0.4f), CircleShape)
                                )
                            }
                            Text(
                                text = WorkoutDomainLogic.formatClimbingRouteTitle(lastRoute),
                                color = PetaoColors.TextPrimary,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(5.dp)
                        ) {
                            Box(
                                modifier = Modifier
                                    .weight(1f)
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(PetaoColors.SurfaceAlt)
                                    .clickable {
                                        onUpdateRoute(lastRoute.uid) { r ->
                                            r.copy(attempts = (r.attempts + 1).coerceAtMost(100))
                                        }
                                    }
                                    .padding(vertical = 5.dp),
                                contentAlignment = Alignment.Center
                            ) {
                                Text(
                                    text = "+1 pegue (${lastRoute.attempts})",
                                    color = PetaoColors.TextPrimary,
                                    fontSize = 10.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                            Box(
                                modifier = Modifier
                                    .weight(1f)
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(if (lastRoute.isCompleted) PetaoColors.EmeraldBg else PetaoColors.SurfaceAlt)
                                    .border(
                                        1.dp,
                                        if (lastRoute.isCompleted) PetaoColors.Emerald else PetaoColors.Border,
                                        RoundedCornerShape(8.dp)
                                    )
                                    .clickable {
                                        val now = System.currentTimeMillis() / 1000L
                                        onUpdateRoute(lastRoute.uid) { r ->
                                            val nextDone = !r.isCompleted
                                            r.copy(isCompleted = nextDone, completedAt = if (nextDone) now else null)
                                        }
                                    }
                                    .padding(vertical = 5.dp),
                                contentAlignment = Alignment.Center
                            ) {
                                Text(
                                    text = if (lastRoute.isCompleted) "✓ Top" else "○ Proy.",
                                    color = if (lastRoute.isCompleted) PetaoColors.Emerald else PetaoColors.TextMuted,
                                    fontSize = 10.sp,
                                    fontWeight = FontWeight.Bold
                                )
                            }
                        }
                    }
                }
            }

            if (routes.isEmpty() && plan != null && plan.warmupColors.isNotEmpty()) {
                item {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth(0.92f)
                            .clip(RoundedCornerShape(10.dp))
                            .background(PetaoColors.SkyBg)
                            .border(1.dp, PetaoColors.Sky.copy(alpha = 0.5f), RoundedCornerShape(10.dp))
                            .clickable { onPreloadWarmups() }
                            .padding(vertical = 7.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = "+ Precargar calentamiento",
                            color = PetaoColors.Sky,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                }
            }

            // 1-tap Natural Climb 2-column grid + "+ Grado"
            val gridEntries: List<Pair<String, Boolean>> =
                NaturalClimbLevels.ALL.map { it.id to false } + ("manual" to true)
            itemsIndexed(gridEntries.chunked(2)) { _, pair ->
                Row(
                    modifier = Modifier.fillMaxWidth(0.94f),
                    horizontalArrangement = Arrangement.spacedBy(5.dp)
                ) {
                    pair.forEach { (id, isManual) ->
                        if (isManual) {
                            Box(
                                modifier = Modifier
                                    .weight(1f)
                                    .clip(RoundedCornerShape(12.dp))
                                    .background(PetaoColors.SurfaceAlt)
                                    .border(1.dp, PetaoColors.Amber.copy(alpha = 0.5f), RoundedCornerShape(12.dp))
                                    .clickable { onOpenManualGrade() }
                                    .padding(vertical = 10.dp),
                                contentAlignment = Alignment.Center
                            ) {
                                Text(
                                    text = "+ Grado",
                                    color = PetaoColors.Amber,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.Bold
                                )
                            }
                        } else {
                            val lvl = NaturalClimbLevels.BY_ID[id]!!
                            val role = WorkoutDomainLogic.climbingRoleForColor(plan, id)
                            Column(
                                modifier = Modifier
                                    .weight(1f)
                                    .clip(RoundedCornerShape(12.dp))
                                    .background(PetaoColors.Surface)
                                    .border(
                                        1.dp,
                                        if (role != null) Color(lvl.hex).copy(alpha = 0.7f) else PetaoColors.Border.copy(alpha = 0.6f),
                                        RoundedCornerShape(12.dp)
                                    )
                                    .clickable { onQuickAddColor(id) }
                                    .padding(horizontal = 8.dp, vertical = 7.dp),
                                verticalArrangement = Arrangement.spacedBy(2.dp)
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .size(10.dp)
                                            .clip(CircleShape)
                                            .background(Color(lvl.hex))
                                            .border(0.8.dp, Color.White.copy(alpha = 0.35f), CircleShape)
                                    )
                                    Text(
                                        text = lvl.colorEs,
                                        color = PetaoColors.TextPrimary,
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.Bold,
                                        maxLines = 1
                                    )
                                }
                                Text(
                                    text = if (role != null) "$role · ${lvl.gradeRange}" else lvl.gradeRange,
                                    color = PetaoColors.TextMuted,
                                    fontSize = 9.sp,
                                    maxLines = 1
                                )
                            }
                        }
                    }
                }
            }

            // Recent routes list (newest first)
            if (routes.size > 1) {
                itemsIndexed(routes.asReversed()) { revIdx, route ->
                    val num = routes.size - revIdx
                    Row(
                        modifier = Modifier
                            .fillMaxWidth(0.94f)
                            .clip(RoundedCornerShape(10.dp))
                            .background(PetaoColors.Surface)
                            .clickable { onOpenRouteDetail(route.uid) }
                            .padding(horizontal = 10.dp, vertical = 6.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = "R$num · ${WorkoutDomainLogic.formatClimbingRouteTitle(route)}",
                            color = PetaoColors.TextPrimary,
                            fontSize = 10.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f)
                        )
                        Text(
                            text = "${route.attempts}p ${if (route.isCompleted) "✓" else "○"}",
                            color = if (route.isCompleted) PetaoColors.Emerald else PetaoColors.TextMuted,
                            fontSize = 10.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                }
            }

            item {
                Column(
                    modifier = Modifier.fillMaxWidth(0.9f),
                    verticalArrangement = Arrangement.spacedBy(5.dp),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(14.dp))
                            .background(if (routes.isNotEmpty()) PetaoColors.Amber else PetaoColors.SurfaceAlt)
                            .clickable(enabled = routes.isNotEmpty()) { onOpenFinish() }
                            .padding(vertical = 10.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = "✓ Guardar escalada",
                            color = if (routes.isNotEmpty()) PetaoColors.Black else PetaoColors.TextMuted,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Bold
                        )
                    }
                    Text(
                        text = "Descartar borrador",
                        color = PetaoColors.Rose,
                        fontSize = 11.sp,
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .clickable { onDiscard() }
                            .padding(horizontal = 8.dp, vertical = 4.dp)
                    )
                }
            }
        }
    }
}

@Composable
private fun ClimbingTimersRow(
    startedAt: Long,
    anchorCompletedAt: Long?,
    clockSec: StateFlow<Long>,
    restAlertSec: Int,
    dirtyPendingSync: Boolean,
    onCycleRestAlert: () -> Unit
) {
    val nowSec by clockSec.collectAsState()
    val elapsedSec = (nowSec - startedAt).coerceAtLeast(0L)
    val restSec = anchorCompletedAt?.let { (nowSec - it).coerceAtLeast(0L) }

    Row(horizontalArrangement = Arrangement.spacedBy(5.dp)) {
        Box(
            modifier = Modifier
                .clip(RoundedCornerShape(8.dp))
                .background(PetaoColors.AmberBg)
                .padding(horizontal = 6.dp, vertical = 2.dp)
        ) {
            Text(
                text = WorkoutDomainLogic.formatDuration(elapsedSec),
                color = PetaoColors.Amber,
                fontSize = 10.sp,
                fontFamily = FontFamily.Monospace,
                fontWeight = FontWeight.Bold
            )
        }
        Box(
            modifier = Modifier
                .clip(RoundedCornerShape(8.dp))
                .background(PetaoColors.SkyBg)
                .clickable { onCycleRestAlert() }
                .padding(horizontal = 6.dp, vertical = 2.dp)
        ) {
            val label = if (restSec != null && restSec <= 900L) {
                "⏳${WorkoutDomainLogic.formatDuration(restSec)}"
            } else {
                if (restAlertSec > 0) "Aviso ${restAlertSec}s" else "Sin aviso"
            }
            Text(
                text = "$label${if (dirtyPendingSync) " ⚡" else ""}",
                color = PetaoColors.Sky,
                fontSize = 10.sp,
                fontFamily = FontFamily.Monospace
            )
        }
    }
}
