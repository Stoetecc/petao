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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.items
import androidx.wear.compose.material.Text
import app.petao.wear.R
import app.petao.wear.model.DraftClimbingRoute
import app.petao.wear.model.NaturalClimbLevels
import app.petao.wear.model.WorkoutDomainLogic
import app.petao.wear.ui.theme.PetaoColors

@Composable
fun ClimbingRouteDetailScreen(
    route: DraftClimbingRoute,
    recommendedMaxAttempts: Int?,
    onBack: () -> Unit,
    onUpdate: ((DraftClimbingRoute) -> DraftClimbingRoute) -> Unit,
    onDuplicate: () -> Unit,
    onDelete: () -> Unit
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
                text = stringResource(R.string.common_back_fmt, WorkoutDomainLogic.formatClimbingRouteTitle(route, isEnglish = isEn)),
                color = PetaoColors.Amber,
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.clickable { onBack() }
            )
        }

        // Attempts -1 / count / +1
        item {
            Column(
                modifier = Modifier.fillMaxWidth(0.9f),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(2.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(10.dp))
                            .background(PetaoColors.SurfaceAlt)
                            .clickable { onUpdate { it.copy(attempts = (it.attempts - 1).coerceAtLeast(1)) } }
                            .padding(vertical = 8.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(text = "-1", color = PetaoColors.TextPrimary, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                    }
                    Box(
                        modifier = Modifier
                            .weight(1.4f)
                            .clip(RoundedCornerShape(10.dp))
                            .background(PetaoColors.Surface)
                            .padding(vertical = 8.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = if (route.attempts == 1) {
                                stringResource(R.string.climb_attempt_one, route.attempts)
                            } else {
                                stringResource(R.string.climb_attempt_many, route.attempts)
                            },
                            color = PetaoColors.TextPrimary,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Bold
                        )
                    }
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(10.dp))
                            .background(PetaoColors.AmberBg)
                            .clickable { onUpdate { it.copy(attempts = (it.attempts + 1).coerceAtMost(100)) } }
                            .padding(vertical = 8.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(text = "+1", color = PetaoColors.Amber, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                    }
                }
                if (recommendedMaxAttempts != null && route.attempts > recommendedMaxAttempts) {
                    Text(
                        text = stringResource(R.string.climb_over_max_attempts_fmt, recommendedMaxAttempts),
                        color = PetaoColors.Amber,
                        fontSize = 9.sp
                    )
                }
            }
        }

        // Top / Project toggle
        item {
            Box(
                modifier = Modifier
                    .fillMaxWidth(0.9f)
                    .clip(RoundedCornerShape(12.dp))
                    .background(if (route.isCompleted) PetaoColors.EmeraldBg else PetaoColors.Surface)
                    .border(
                        1.dp,
                        if (route.isCompleted) PetaoColors.Emerald else PetaoColors.Border,
                        RoundedCornerShape(12.dp)
                    )
                    .clickable {
                        val now = System.currentTimeMillis() / 1000L
                        onUpdate {
                            val nextDone = !it.isCompleted
                            it.copy(isCompleted = nextDone, completedAt = if (nextDone) now else null)
                        }
                    }
                    .padding(vertical = 9.dp),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    text = if (route.isCompleted) stringResource(R.string.climb_sent_top) else stringResource(R.string.climb_project_attempt),
                    color = if (route.isCompleted) PetaoColors.Emerald else PetaoColors.TextPrimary,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Bold
                )
            }
        }

        // Multi-color selector (up to 3)
        items(NaturalClimbLevels.ALL.chunked(2)) { pair ->
            Row(
                modifier = Modifier.fillMaxWidth(0.92f),
                horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                pair.forEach { lvl ->
                    val selected = route.colors.contains(lvl.id)
                    Row(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(10.dp))
                            .background(if (selected) PetaoColors.SurfaceAlt else PetaoColors.Surface)
                            .border(
                                1.dp,
                                if (selected) Color(lvl.hex) else PetaoColors.Border.copy(alpha = 0.5f),
                                RoundedCornerShape(10.dp)
                            )
                            .clickable {
                                onUpdate { r ->
                                    val next = if (r.colors.contains(lvl.id)) {
                                        r.colors.filterNot { it == lvl.id }
                                    } else {
                                        (r.colors + lvl.id).take(3)
                                    }
                                    r.copy(colors = next)
                                }
                            }
                            .padding(horizontal = 8.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(5.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .size(9.dp)
                                .clip(CircleShape)
                                .background(Color(lvl.hex))
                        )
                        Text(
                            text = lvl.colorName(isEn),
                            color = PetaoColors.TextPrimary,
                            fontSize = 10.sp
                        )
                    }
                }
            }
        }

        item {
            Row(
                modifier = Modifier.fillMaxWidth(0.9f),
                horizontalArrangement = Arrangement.spacedBy(5.dp)
            ) {
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(10.dp))
                        .background(PetaoColors.SurfaceAlt)
                        .clickable { onDuplicate() }
                        .padding(vertical = 8.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(text = stringResource(R.string.climb_duplicate), color = PetaoColors.TextPrimary, fontSize = 11.sp)
                }
                Box(
                    modifier = Modifier
                        .weight(0.8f)
                        .clip(RoundedCornerShape(10.dp))
                        .background(PetaoColors.Surface)
                        .border(1.dp, PetaoColors.Rose.copy(alpha = 0.5f), RoundedCornerShape(10.dp))
                        .clickable { onDelete() }
                        .padding(vertical = 8.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(text = stringResource(R.string.climb_delete), color = PetaoColors.Rose, fontSize = 11.sp)
                }
            }
        }
    }
}

@Composable
fun ManualGradePickerScreen(
    onPickGrade: (String) -> Unit,
    onBack: () -> Unit
) {
    ScalingLazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(PetaoColors.Black),
        verticalArrangement = Arrangement.spacedBy(4.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        item {
            Text(
                text = stringResource(R.string.climb_pick_grade),
                color = PetaoColors.Amber,
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.clickable { onBack() }
            )
        }
        items(NaturalClimbLevels.MANUAL_GRADES.chunked(3)) { row ->
            Row(
                modifier = Modifier.fillMaxWidth(0.92f),
                horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                row.forEach { grade ->
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(10.dp))
                            .background(PetaoColors.Surface)
                            .border(1.dp, PetaoColors.Border, RoundedCornerShape(10.dp))
                            .clickable { onPickGrade(grade) }
                            .padding(vertical = 8.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = grade,
                            color = PetaoColors.TextPrimary,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                }
            }
        }
    }
}
