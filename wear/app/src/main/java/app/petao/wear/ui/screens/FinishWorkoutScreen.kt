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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.material.Text
import app.petao.wear.model.ActiveWorkoutDraft
import app.petao.wear.model.PerceivedDifficultyOptions
import app.petao.wear.model.WorkoutDomainLogic
import app.petao.wear.ui.theme.PetaoColors

@Composable
fun FinishWorkoutScreen(
    draft: ActiveWorkoutDraft,
    isBusy: Boolean,
    onBack: () -> Unit,
    onConfirmFinish: (perceivedDifficulty: String?, includeDirtyUnchecked: Boolean) -> Unit
) {
    val isClimbing = draft.sessionKind == "indoor_climbing"
    val dirtyUnchecked = if (!isClimbing) WorkoutDomainLogic.countDirtyUncheckedSets(draft) else 0
    var selectedDifficulty by remember { mutableStateOf(draft.perceivedDifficulty) }
    var includeDirty by remember { mutableStateOf(dirtyUnchecked > 0) }

    val accent = if (isClimbing) PetaoColors.Amber else PetaoColors.Emerald
    val summary = if (isClimbing) {
        "${draft.climbingRoutes.count { it.isCompleted }}/${draft.climbingRoutes.size} vías encadenadas"
    } else {
        val done = draft.blocks.sumOf { b -> b.sets.count { it.isCompleted } }
        val total = draft.blocks.sumOf { it.sets.size }
        "$done/$total series marcadas"
    }

    ScalingLazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(PetaoColors.Black),
        verticalArrangement = Arrangement.spacedBy(5.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        item {
            Text(
                text = "‹ Guardar sesión",
                color = accent,
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.clickable { onBack() }
            )
        }

        item {
            Text(
                text = summary,
                color = PetaoColors.TextMuted,
                fontSize = 11.sp
            )
        }

        if (dirtyUnchecked > 0) {
            item {
                Box(
                    modifier = Modifier
                        .fillMaxWidth(0.9f)
                        .clip(RoundedCornerShape(10.dp))
                        .background(if (includeDirty) PetaoColors.AmberBg else PetaoColors.Surface)
                        .border(1.dp, PetaoColors.Amber.copy(alpha = 0.6f), RoundedCornerShape(10.dp))
                        .clickable { includeDirty = !includeDirty }
                        .padding(horizontal = 8.dp, vertical = 6.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = if (includeDirty) "✓ Incluir $dirtyUnchecked editadas" else "Omitir $dirtyUnchecked sin marcar",
                        color = PetaoColors.Amber,
                        fontSize = 10.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }
        }

        item {
            Text(
                text = "¿Cómo la sentiste?",
                color = PetaoColors.TextPrimary,
                fontSize = 11.sp,
                fontWeight = FontWeight.Medium
            )
        }

        item {
            Column(
                modifier = Modifier.fillMaxWidth(0.92f),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                PerceivedDifficultyOptions.ORDER.chunked(2).forEach { pair ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        pair.forEach { (id, label) ->
                            val active = selectedDifficulty == id
                            Box(
                                modifier = Modifier
                                    .weight(1f)
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(if (active) accent.copy(alpha = 0.22f) else PetaoColors.Surface)
                                    .border(
                                        1.dp,
                                        if (active) accent else PetaoColors.Border,
                                        RoundedCornerShape(10.dp)
                                    )
                                    .clickable {
                                        selectedDifficulty = if (active) null else id
                                    }
                                    .padding(vertical = 7.dp),
                                contentAlignment = Alignment.Center
                            ) {
                                Text(
                                    text = label,
                                    color = if (active) accent else PetaoColors.TextPrimary,
                                    fontSize = 10.sp,
                                    fontWeight = FontWeight.SemiBold
                                )
                            }
                        }
                    }
                }
            }
        }

        item {
            Box(
                modifier = Modifier
                    .fillMaxWidth(0.9f)
                    .clip(RoundedCornerShape(14.dp))
                    .background(accent)
                    .clickable(enabled = !isBusy) {
                        onConfirmFinish(selectedDifficulty, includeDirty)
                    }
                    .padding(vertical = 10.dp),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    text = if (isBusy) "Guardando…" else "✓ Confirmar y guardar",
                    color = PetaoColors.Black,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Bold
                )
            }
        }
    }
}
