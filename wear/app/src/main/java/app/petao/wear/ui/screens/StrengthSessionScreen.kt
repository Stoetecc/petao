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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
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
import app.petao.wear.R
import app.petao.wear.model.ActiveWorkoutDraft
import app.petao.wear.model.EquipmentLabels
import app.petao.wear.model.LiveExerciseLite
import app.petao.wear.model.WorkoutDomainLogic
import app.petao.wear.ui.theme.PetaoColors
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.StateFlow

@Composable
fun StrengthSessionScreen(
    draft: ActiveWorkoutDraft,
    exercises: List<LiveExerciseLite>,
    clockSec: StateFlow<Long>,
    restAlertSec: Int,
    dirtyPendingSync: Boolean,
    onCycleRestAlert: () -> Unit,
    onOpenBlock: (blockIndex: Int, setIndex: Int) -> Unit,
    onOpenEquipmentPicker: (blockIndex: Int) -> Unit,
    onOpenFinish: () -> Unit,
    onDiscard: () -> Unit
) {
    val isEn = WorkoutDomainLogic.isEnglishLocale()
    val exerciseMap = remember(exercises) { exercises.associateBy { it.id } }
    val firstPendingBlock = remember(draft.blocks) {
        draft.blocks.indexOfFirst { b -> b.sets.any { !it.isCompleted } }.coerceAtLeast(0)
    }
    val listState = rememberScalingLazyListState(initialCenterItemIndex = (firstPendingBlock + 1).coerceAtMost(draft.blocks.size))

    val doneSets = remember(draft.blocks) { draft.blocks.sumOf { b -> b.sets.count { it.isCompleted } } }
    val totalSets = remember(draft.blocks) { draft.blocks.sumOf { it.sets.size } }
    val anchor = remember(draft.blocks, draft.recordItemTimestamps) {
        WorkoutDomainLogic.findAnchorCompletedAt(draft)
    }
    var confirmDiscard by remember { mutableStateOf(false) }
    LaunchedEffect(confirmDiscard) {
        if (confirmDiscard) {
            delay(3500L)
            confirmDiscard = false
        }
    }

    Scaffold(
        timeText = { TimeText() },
        positionIndicator = { PositionIndicator(scalingLazyListState = listState) }
    ) {
        ScalingLazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .background(PetaoColors.Black),
            state = listState,
            verticalArrangement = Arrangement.spacedBy(6.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            item {
                Column(
                    modifier = Modifier.fillMaxWidth(0.92f),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Text(
                        text = draft.name.ifBlank { stringResource(R.string.common_workout) },
                        color = PetaoColors.TextPrimary,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    if (draft.isDeload == true) {
                        Text(
                            text = stringResource(R.string.common_deload),
                            color = Color(0xFF67E8F9),
                            fontSize = 9.sp,
                            fontWeight = FontWeight.Bold
                        )
                    }
                    StrengthTimersRow(
                        startedAt = draft.startedAt,
                        anchorCompletedAt = anchor,
                        clockSec = clockSec,
                        restAlertSec = restAlertSec,
                        doneSets = doneSets,
                        totalSets = totalSets,
                        dirtyPendingSync = dirtyPendingSync,
                        onCycleRestAlert = onCycleRestAlert
                    )
                }
            }

            itemsIndexed(draft.blocks) { bIdx, block ->
                val ex = exerciseMap[block.exerciseId]
                val needsEquip = ex != null && ex.equipment == null && block.equipment == null
                val blockDone = block.sets.count { it.isCompleted }
                val blockTotal = block.sets.size
                val isCurrent = bIdx == firstPendingBlock && blockDone < blockTotal
                val nextSetIdx = block.sets.indexOfFirst { !it.isCompleted }.takeIf { it >= 0 } ?: 0

                Column(
                    modifier = Modifier
                        .fillMaxWidth(0.94f)
                        .clip(RoundedCornerShape(14.dp))
                        .background(PetaoColors.Surface)
                        .border(
                            width = if (isCurrent) 1.5.dp else 1.dp,
                            color = if (isCurrent) PetaoColors.Emerald else PetaoColors.Border.copy(alpha = 0.6f),
                            shape = RoundedCornerShape(14.dp)
                        )
                        .clickable {
                            if (needsEquip) onOpenEquipmentPicker(bIdx)
                            else onOpenBlock(bIdx, nextSetIdx)
                        }
                        .padding(horizontal = 11.dp, vertical = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(3.dp)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = ex?.name ?: stringResource(R.string.common_exercise_num_fmt, block.exerciseId),
                            color = PetaoColors.TextPrimary,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f)
                        )
                        Text(
                            text = "$blockDone/$blockTotal",
                            color = if (blockDone == blockTotal && blockTotal > 0) PetaoColors.Emerald else PetaoColors.TextMuted,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Bold
                        )
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        val equipLabel = if (needsEquip) {
                            stringResource(R.string.strength_choose_equipment)
                        } else {
                            EquipmentLabels.labelFor(block.equipment ?: ex?.equipment, isEnglish = isEn)
                        }
                        Text(
                            text = equipLabel.ifBlank { block.targetHint.orEmpty() },
                            color = if (needsEquip) PetaoColors.Amber else PetaoColors.TextMuted,
                            fontSize = 10.sp,
                            maxLines = 1
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                            block.sets.take(6).forEachIndexed { sIdx, set ->
                                Box(
                                    modifier = Modifier
                                        .size(8.dp)
                                        .clip(CircleShape)
                                        .background(
                                            when {
                                                set.isCompleted -> PetaoColors.Emerald
                                                isCurrent && sIdx == nextSetIdx -> PetaoColors.Sky
                                                else -> PetaoColors.Border
                                            }
                                        )
                                )
                            }
                        }
                    }
                }
            }

            item {
                Column(
                    modifier = Modifier.fillMaxWidth(0.9f),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(14.dp))
                            .background(PetaoColors.Emerald)
                            .clickable { onOpenFinish() }
                            .padding(vertical = 10.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = stringResource(R.string.strength_save_workout),
                            color = PetaoColors.Black,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Bold
                        )
                    }
                    Text(
                        text = if (confirmDiscard) stringResource(R.string.common_discard_confirm) else stringResource(R.string.common_discard_draft),
                        color = if (confirmDiscard) PetaoColors.Black else PetaoColors.Rose,
                        fontSize = 11.sp,
                        fontWeight = if (confirmDiscard) FontWeight.Bold else FontWeight.Normal,
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .background(if (confirmDiscard) PetaoColors.Rose else Color.Transparent)
                            .clickable {
                                if (confirmDiscard) {
                                    confirmDiscard = false
                                    onDiscard()
                                } else {
                                    confirmDiscard = true
                                }
                            }
                            .padding(horizontal = 8.dp, vertical = 4.dp)
                    )
                }
            }
        }
    }
}

@Composable
private fun StrengthTimersRow(
    startedAt: Long,
    anchorCompletedAt: Long?,
    clockSec: StateFlow<Long>,
    restAlertSec: Int,
    doneSets: Int,
    totalSets: Int,
    dirtyPendingSync: Boolean,
    onCycleRestAlert: () -> Unit
) {
    val nowSec by clockSec.collectAsState()
    val elapsedSec = (nowSec - startedAt).coerceAtLeast(0L)
    val restSec = anchorCompletedAt?.let { (nowSec - it).coerceAtLeast(0L) }

    Row(
        horizontalArrangement = Arrangement.spacedBy(5.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(
            modifier = Modifier
                .clip(RoundedCornerShape(8.dp))
                .background(PetaoColors.EmeraldBg)
                .padding(horizontal = 6.dp, vertical = 2.dp)
        ) {
            Text(
                text = WorkoutDomainLogic.formatDuration(elapsedSec),
                color = PetaoColors.Emerald,
                fontSize = 11.sp,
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
                if (restAlertSec > 0) stringResource(R.string.common_alert_sec_fmt, restAlertSec) else stringResource(R.string.common_no_alert)
            }
            Text(
                text = label,
                color = PetaoColors.Sky,
                fontSize = 10.sp,
                fontFamily = FontFamily.Monospace
            )
        }
        Text(
            text = "$doneSets/$totalSets${if (dirtyPendingSync) " ⚡" else ""}",
            color = PetaoColors.TextMuted,
            fontSize = 10.sp
        )
    }
}
