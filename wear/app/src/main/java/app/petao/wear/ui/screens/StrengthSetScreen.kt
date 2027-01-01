package app.petao.wear.ui.screens

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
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
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.rotary.onRotaryScrollEvent
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.items
import androidx.wear.compose.material.Text
import app.petao.wear.R
import app.petao.wear.model.DraftExerciseBlock
import app.petao.wear.model.DraftSetRow
import app.petao.wear.model.EquipmentLabels
import app.petao.wear.model.LiveExerciseLite
import app.petao.wear.model.WorkoutDomainLogic
import app.petao.wear.ui.theme.PetaoColors
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.StateFlow

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun StrengthSetScreen(
    block: DraftExerciseBlock,
    exercise: LiveExerciseLite?,
    setIndex: Int,
    anchorCompletedAt: Long?,
    clockSec: StateFlow<Long>,
    restAlertSec: Int,
    onBack: () -> Unit,
    onSelectSet: (Int) -> Unit,
    onAddSet: () -> Unit,
    onUpdateSet: ((DraftSetRow) -> DraftSetRow) -> Unit,
    onCompleteSet: () -> Unit,
    onCycleRestAlert: () -> Unit
) {
    val isEn = WorkoutDomainLogic.isEnglishLocale()
    val safeIdx = setIndex.coerceIn(0, (block.sets.size - 1).coerceAtLeast(0))
    val row = block.sets.getOrNull(safeIdx) ?: return
    val loadMode = exercise?.loadMode ?: "weight"
    val loadUnit = exercise?.loadUnit
    val loadOptions = exercise?.loadOptions ?: emptyList()
    val activeEquip = block.equipment ?: exercise?.equipment
    val prevSession = activeEquip?.let { eq ->
        exercise?.byEquipment?.firstOrNull { it.equipment == eq }?.previousSession
    } ?: exercise?.previousSession
    val prevSet = prevSession?.sets?.getOrNull(safeIdx)
    val copyable = if (loadMode in listOf("weight", "assisted", "custom_number")) {
        WorkoutDomainLogic.copyableWeightForSet(block.sets, safeIdx, prevSet)
    } else null

    val hintText = block.blockNote?.takeIf { it.isNotBlank() }
        ?: block.routineItemNotes?.takeIf { it.isNotBlank() }
        ?: exercise?.notes?.takeIf { it.isNotBlank() }
        ?: prevSession?.lastBlockNote?.takeIf { it.isNotBlank() }

    val rotaryFocus = remember { FocusRequester() }
    LaunchedEffect(Unit) {
        rotaryFocus.requestFocus()
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(PetaoColors.Black)
            .focusRequester(rotaryFocus)
            .focusable()
            .onRotaryScrollEvent { event ->
                if (loadMode == "weight" || loadMode == "assisted") {
                    val delta = if (event.verticalScrollPixels > 0f) 2.5 else -2.5
                    onUpdateSet {
                        val baseW = WorkoutDomainLogic.effectiveStepperWeight(it, prevSet)
                        it.copy(weightInput = WorkoutDomainLogic.stepWeightInput(baseW, delta))
                    }
                    true
                } else if (loadMode == "custom_number") {
                    val delta = if (event.verticalScrollPixels > 0f) 1.0 else -1.0
                    onUpdateSet {
                        val baseW = WorkoutDomainLogic.effectiveStepperWeight(it, prevSet)
                        it.copy(weightInput = WorkoutDomainLogic.stepWeightInput(baseW, delta))
                    }
                    true
                } else {
                    false
                }
            }
            .padding(top = 18.dp, bottom = 14.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically)
    ) {
        // Header row: back + exercise title + rest chip (narrowed for top circular arc)
        Row(
            modifier = Modifier.fillMaxWidth(0.66f),
            horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterHorizontally),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = stringResource(R.string.common_back_fmt, exercise?.name ?: stringResource(R.string.common_exercise)),
                color = PetaoColors.TextPrimary,
                fontSize = 11.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier
                    .weight(1f, fill = false)
                    .clickable { onBack() }
            )
            if (anchorCompletedAt != null) {
                RestTimerChip(
                    anchorCompletedAt = anchorCompletedAt,
                    clockSec = clockSec,
                    restAlertSec = restAlertSec,
                    onCycleRestAlert = onCycleRestAlert
                )
            }
        }

        // Set strip: S1 S2 [S3] + (centered and sized for upper circular arc)
        Row(
            modifier = Modifier
                .fillMaxWidth(0.78f)
                .horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterHorizontally),
            verticalAlignment = Alignment.CenterVertically
        ) {
            block.sets.forEachIndexed { idx, s ->
                val active = idx == safeIdx
                val short = WorkoutDomainLogic.setTypeShort(s.setType, isEnglish = isEn)
                val badge = if (short.isNotEmpty()) "${idx + 1}$short" else "S${idx + 1}"
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .background(
                            when {
                                active && s.isCompleted -> PetaoColors.Emerald
                                active -> PetaoColors.SurfaceAlt
                                s.isCompleted -> PetaoColors.EmeraldBg
                                else -> PetaoColors.Surface
                            }
                        )
                        .border(
                            1.dp,
                            if (active) PetaoColors.Emerald else PetaoColors.Border.copy(alpha = 0.5f),
                            RoundedCornerShape(8.dp)
                        )
                        .clickable {
                            if (active) {
                                onUpdateSet { it.copy(setType = WorkoutDomainLogic.nextSetType(it.setType)) }
                            } else {
                                onSelectSet(idx)
                            }
                        }
                        .padding(horizontal = 7.dp, vertical = 3.dp)
                ) {
                    Text(
                        text = if (s.isCompleted && !active) "$badge✓" else badge,
                        color = if (active && s.isCompleted) PetaoColors.Black else PetaoColors.TextPrimary,
                        fontSize = 10.sp,
                        fontWeight = if (active) FontWeight.Bold else FontWeight.Medium
                    )
                }
            }
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .background(PetaoColors.Surface)
                    .border(1.dp, PetaoColors.Border, RoundedCornerShape(8.dp))
                    .clickable { onAddSet() }
                    .padding(horizontal = 8.dp, vertical = 3.dp)
            ) {
                Text(text = "+", color = PetaoColors.TextPrimary, fontSize = 11.sp, fontWeight = FontWeight.Bold)
            }
        }

        // Previous mark or quick-copy or setup note
        if (copyable != null) {
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .background(PetaoColors.AmberBg)
                    .border(1.dp, PetaoColors.Amber.copy(alpha = 0.6f), RoundedCornerShape(8.dp))
                    .clickable {
                        onUpdateSet { it.copy(weightInput = WorkoutDomainLogic.formatKg(copyable)) }
                    }
                    .padding(horizontal = 8.dp, vertical = 2.dp)
            ) {
                Text(
                    text = stringResource(R.string.strength_copy_kg_fmt, WorkoutDomainLogic.formatKg(copyable)),
                    color = PetaoColors.Amber,
                    fontSize = 10.sp,
                    fontWeight = FontWeight.SemiBold
                )
            }
        } else if (prevSet != null) {
            val prevLabel = WorkoutDomainLogic.formatSetShortSummary(
                DraftSetRow(
                    uid = "p",
                    weightInput = WorkoutDomainLogic.formatKg(prevSet.weightKg),
                    loadLabel = prevSet.loadLabel,
                    repsInput = WorkoutDomainLogic.formatReps(prevSet.reps)
                ),
                loadMode,
                loadUnit
            )
            Text(
                text = "${stringResource(R.string.strength_prev_fmt, prevLabel)}${if (!hintText.isNullOrBlank()) " · $hintText" else ""}",
                color = PetaoColors.TextMuted,
                fontSize = 10.sp,
                textAlign = TextAlign.Center,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.fillMaxWidth(0.86f)
            )
        } else if (!hintText.isNullOrBlank()) {
            Text(
                text = hintText,
                color = PetaoColors.Sky,
                fontSize = 10.sp,
                textAlign = TextAlign.Center,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.fillMaxWidth(0.86f)
            )
        }

        // Load row (adapted to 5 loadModes, placed near the circular equator)
        when (loadMode) {
            "bodyweight" -> {
                Text(
                    text = stringResource(R.string.strength_bodyweight),
                    color = PetaoColors.TextMuted,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium,
                    modifier = Modifier.padding(vertical = 4.dp)
                )
            }
            "options" -> {
                val curLabel = row.loadLabel ?: loadOptions.firstOrNull() ?: "—"
                val curIdx = loadOptions.indexOf(curLabel).coerceAtLeast(0)
                Row(
                    modifier = Modifier.fillMaxWidth(0.90f),
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    StepButton("◀", Modifier.weight(0.9f)) {
                        if (loadOptions.isNotEmpty()) {
                            val nextIdx = (curIdx - 1 + loadOptions.size) % loadOptions.size
                            onUpdateSet { it.copy(loadLabel = loadOptions[nextIdx]) }
                        }
                    }
                    ValueBox(curLabel, "", Modifier.weight(1.7f))
                    StepButton("▶", Modifier.weight(0.9f), accent = true) {
                        if (loadOptions.isNotEmpty()) {
                            val nextIdx = (curIdx + 1) % loadOptions.size
                            onUpdateSet { it.copy(loadLabel = loadOptions[nextIdx]) }
                        }
                    }
                }
            }
            else -> {
                val step = if (loadMode == "custom_number") 1.0 else 2.5
                val longStep = if (loadMode == "custom_number") 5.0 else 10.0
                val unit = when (loadMode) {
                    "custom_number" -> loadUnit.orEmpty()
                    "assisted" -> stringResource(R.string.strength_assisted_unit)
                    else -> "kg"
                }
                val displayVal = row.weightInput.ifBlank {
                    prevSet?.let { WorkoutDomainLogic.formatKg(it.weightKg) } ?: "0"
                }
                Row(
                    modifier = Modifier.fillMaxWidth(0.90f),
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .height(35.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(PetaoColors.SurfaceAlt)
                            .border(1.dp, PetaoColors.Border, RoundedCornerShape(10.dp))
                            .combinedClickable(
                                onClick = {
                                    onUpdateSet {
                                        val baseW = WorkoutDomainLogic.effectiveStepperWeight(it, prevSet)
                                        it.copy(weightInput = WorkoutDomainLogic.stepWeightInput(baseW, -step))
                                    }
                                },
                                onLongClick = {
                                    onUpdateSet {
                                        val baseW = WorkoutDomainLogic.effectiveStepperWeight(it, prevSet)
                                        it.copy(weightInput = WorkoutDomainLogic.stepWeightInput(baseW, -longStep))
                                    }
                                }
                            ),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(text = if (step == 2.5) stringResource(R.string.strength_step_neg_2_5) else "-1", color = PetaoColors.TextPrimary, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    }
                    ValueBox(displayVal, unit, Modifier.weight(1.3f))
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .height(35.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(PetaoColors.EmeraldBg)
                            .border(1.dp, PetaoColors.Emerald.copy(alpha = 0.6f), RoundedCornerShape(10.dp))
                            .combinedClickable(
                                onClick = {
                                    onUpdateSet {
                                        val baseW = WorkoutDomainLogic.effectiveStepperWeight(it, prevSet)
                                        it.copy(weightInput = WorkoutDomainLogic.stepWeightInput(baseW, step))
                                    }
                                },
                                onLongClick = {
                                    onUpdateSet {
                                        val baseW = WorkoutDomainLogic.effectiveStepperWeight(it, prevSet)
                                        it.copy(weightInput = WorkoutDomainLogic.stepWeightInput(baseW, longStep))
                                    }
                                }
                            ),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(text = if (step == 2.5) stringResource(R.string.strength_step_pos_2_5) else "+1", color = PetaoColors.Emerald, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }

        // Reps row: -1 | reps (tap toggles +1/2) | +1
        val displayReps = WorkoutDomainLogic.effectiveStepperReps(row, prevSet, block.defaultReps)
        Row(
            modifier = Modifier.fillMaxWidth(0.90f),
            horizontalArrangement = Arrangement.spacedBy(5.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            StepButton("-1", Modifier.weight(1f)) {
                onUpdateSet {
                    val baseR = WorkoutDomainLogic.effectiveStepperReps(it, prevSet, block.defaultReps)
                    it.copy(repsInput = WorkoutDomainLogic.stepRepsInput(baseR, -1.0))
                }
            }
            Box(
                modifier = Modifier
                    .weight(1.3f)
                    .height(35.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(PetaoColors.Surface)
                    .border(
                        1.dp,
                        if (WorkoutDomainLogic.hasHalfRep(displayReps)) PetaoColors.Amber else PetaoColors.Border,
                        RoundedCornerShape(10.dp)
                    )
                    .clickable {
                        onUpdateSet {
                            val baseR = WorkoutDomainLogic.effectiveStepperReps(it, prevSet, block.defaultReps)
                            it.copy(repsInput = WorkoutDomainLogic.toggleHalfRepInput(baseR))
                        }
                    },
                contentAlignment = Alignment.Center
            ) {
                Text(
                    text = "$displayReps r",
                    color = PetaoColors.TextPrimary,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Bold
                )
            }
            StepButton("+1", Modifier.weight(1f), accent = true) {
                onUpdateSet {
                    val baseR = WorkoutDomainLogic.effectiveStepperReps(it, prevSet, block.defaultReps)
                    it.copy(repsInput = WorkoutDomainLogic.stepRepsInput(baseR, 1.0))
                }
            }
        }

        // Bottom row: RIR chip + Complete button (tucked cleanly inside bottom circular arc)
        Row(
            modifier = Modifier.fillMaxWidth(0.74f),
            horizontalArrangement = Arrangement.spacedBy(5.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier
                    .height(34.dp)
                    .clip(RoundedCornerShape(11.dp))
                    .background(PetaoColors.SurfaceAlt)
                    .border(1.dp, PetaoColors.Border, RoundedCornerShape(11.dp))
                    .clickable {
                        onUpdateSet { it.copy(rirInput = WorkoutDomainLogic.nextRir(it.rirInput)) }
                    }
                    .padding(horizontal = 8.dp),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    text = "RIR ${row.rirInput.ifBlank { "—" }}",
                    color = PetaoColors.TextPrimary,
                    fontSize = 10.sp,
                    fontWeight = FontWeight.SemiBold
                )
            }

            Box(
                modifier = Modifier
                    .weight(1f)
                    .height(34.dp)
                    .clip(RoundedCornerShape(11.dp))
                    .background(if (row.isCompleted) PetaoColors.EmeraldBg else PetaoColors.Emerald)
                    .border(
                        1.dp,
                        PetaoColors.Emerald,
                        RoundedCornerShape(11.dp)
                    )
                    .clickable { onCompleteSet() },
                contentAlignment = Alignment.Center
            ) {
                Text(
                    text = if (row.isCompleted) stringResource(R.string.strength_set_done) else stringResource(R.string.strength_set_ok_fmt, safeIdx + 1),
                    color = if (row.isCompleted) PetaoColors.Emerald else PetaoColors.Black,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Bold
                )
            }
        }
    }
}

@Composable
private fun RestTimerChip(
    anchorCompletedAt: Long,
    clockSec: StateFlow<Long>,
    restAlertSec: Int,
    onCycleRestAlert: () -> Unit
) {
    val nowSec by clockSec.collectAsState()
    val restSec = (nowSec - anchorCompletedAt).coerceAtLeast(0L)
    if (restSec > 900L) return

    var showPreset by remember { mutableStateOf(false) }
    var firstRender by remember { mutableStateOf(true) }
    LaunchedEffect(restAlertSec) {
        if (firstRender) {
            firstRender = false
            return@LaunchedEffect
        }
        showPreset = true
        delay(1500L)
        showPreset = false
    }

    val isEn = WorkoutDomainLogic.isEnglishLocale()
    val display = WorkoutDomainLogic.formatRestTimerDisplay(restSec, restAlertSec)
    val label = if (showPreset) WorkoutDomainLogic.formatRestAlertPreset(restAlertSec, isEnglish = isEn) else display.text
    val isOverdueHighlighted = !showPreset && display.isOverdue

    Text(
        text = label,
        color = if (isOverdueHighlighted) PetaoColors.Amber else PetaoColors.Sky,
        fontSize = 10.sp,
        fontFamily = if (showPreset) FontFamily.Default else FontFamily.Monospace,
        fontWeight = if (isOverdueHighlighted) FontWeight.Bold else FontWeight.Normal,
        modifier = Modifier
            .clip(RoundedCornerShape(6.dp))
            .background(if (isOverdueHighlighted) PetaoColors.AmberBg else PetaoColors.SkyBg)
            .clickable { onCycleRestAlert() }
            .padding(horizontal = 5.dp, vertical = 1.dp)
    )
}

@Composable
private fun StepButton(
    label: String,
    modifier: Modifier = Modifier,
    accent: Boolean = false,
    onClick: () -> Unit
) {
    Box(
        modifier = modifier
            .height(35.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(if (accent) PetaoColors.EmeraldBg else PetaoColors.SurfaceAlt)
            .border(
                1.dp,
                if (accent) PetaoColors.Emerald.copy(alpha = 0.6f) else PetaoColors.Border,
                RoundedCornerShape(10.dp)
            )
            .clickable { onClick() },
        contentAlignment = Alignment.Center
    ) {
        Text(
            text = label,
            color = if (accent) PetaoColors.Emerald else PetaoColors.TextPrimary,
            fontSize = 13.sp,
            fontWeight = FontWeight.Bold
        )
    }
}

@Composable
private fun ValueBox(value: String, unit: String, modifier: Modifier = Modifier) {
    Box(
        modifier = modifier
            .height(35.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(PetaoColors.Surface)
            .border(1.dp, PetaoColors.Border, RoundedCornerShape(10.dp)),
        contentAlignment = Alignment.Center
    ) {
        Text(
            text = if (unit.isNotBlank()) "$value $unit" else value,
            color = PetaoColors.TextPrimary,
            fontSize = 14.sp,
            fontWeight = FontWeight.Bold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

@Composable
fun EquipmentPickerScreen(
    exerciseName: String,
    onSelect: (String) -> Unit,
    onBack: () -> Unit
) {
    val isEn = WorkoutDomainLogic.isEnglishLocale()
    ScalingLazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(PetaoColors.Black),
        verticalArrangement = Arrangement.spacedBy(5.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        item {
            Text(
                text = stringResource(R.string.common_back_fmt, exerciseName),
                color = PetaoColors.Amber,
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.clickable { onBack() }
            )
        }
        items(EquipmentLabels.order(isEn)) { (key, label) ->
            Box(
                modifier = Modifier
                    .fillMaxWidth(0.86f)
                    .clip(RoundedCornerShape(12.dp))
                    .background(PetaoColors.Surface)
                    .border(1.dp, PetaoColors.Border, RoundedCornerShape(12.dp))
                    .clickable { onSelect(key) }
                    .padding(vertical = 9.dp),
                contentAlignment = Alignment.Center
            ) {
                Text(text = label, color = PetaoColors.TextPrimary, fontSize = 13.sp, fontWeight = FontWeight.Medium)
            }
        }
    }
}
