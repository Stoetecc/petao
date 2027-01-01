package app.petao.wear.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.items
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState
import androidx.wear.compose.material.PositionIndicator
import androidx.wear.compose.material.Scaffold
import androidx.wear.compose.material.Text
import androidx.wear.compose.material.TimeText
import app.petao.wear.R
import app.petao.wear.model.RoutineSummary
import app.petao.wear.ui.theme.PetaoColors
import kotlinx.coroutines.delay

@Composable
fun HomeLauncherScreen(
    routines: List<RoutineSummary>,
    pendingFinishCount: Int,
    isSyncing: Boolean,
    isBusy: Boolean = false,
    statusMessage: String?,
    errorMessage: String? = null,
    onStartClimbing: () -> Unit,
    onStartRoutine: (RoutineSummary) -> Unit,
    onRefresh: () -> Unit,
    onUnpair: () -> Unit
) {
    val listState = rememberScalingLazyListState()
    var confirmUnpair by remember { mutableStateOf(false) }
    LaunchedEffect(confirmUnpair) {
        if (confirmUnpair) {
            delay(3500L)
            confirmUnpair = false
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
                Text(
                    text = stringResource(R.string.app_name),
                    color = PetaoColors.Emerald,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Bold
                )
            }

            if (!errorMessage.isNullOrBlank()) {
                item {
                    Text(
                        text = errorMessage,
                        color = PetaoColors.Rose,
                        fontSize = 11.sp
                    )
                }
            } else if (pendingFinishCount > 0) {
                item {
                    Text(
                        text = if (pendingFinishCount == 1) {
                            stringResource(R.string.home_pending_sync_one)
                        } else {
                            stringResource(R.string.home_pending_sync_many, pendingFinishCount)
                        },
                        color = PetaoColors.Amber,
                        fontSize = 11.sp
                    )
                }
            } else if (!statusMessage.isNullOrBlank()) {
                item {
                    Text(
                        text = statusMessage,
                        color = PetaoColors.Emerald,
                        fontSize = 11.sp
                    )
                }
            }

            item {
                Row(
                    modifier = Modifier
                        .fillMaxWidth(0.92f)
                        .clip(RoundedCornerShape(14.dp))
                        .background(PetaoColors.AmberBg)
                        .border(1.dp, PetaoColors.Amber.copy(alpha = 0.6f), RoundedCornerShape(14.dp))
                        .clickable(enabled = !isBusy) { onStartClimbing() }
                        .padding(horizontal = 12.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.Center
                ) {
                    Text(
                        text = stringResource(R.string.common_indoor_climbing),
                        color = PetaoColors.Amber,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Bold
                    )
                }
            }

            if (routines.isEmpty()) {
                item {
                    Text(
                        text = stringResource(R.string.home_no_cached_routines),
                        color = PetaoColors.TextMuted,
                        fontSize = 11.sp,
                        modifier = Modifier.padding(vertical = 4.dp)
                    )
                }
            } else {
                items(routines, key = { it.id }) { routine ->
                    Column(
                        modifier = Modifier
                            .fillMaxWidth(0.92f)
                            .clip(RoundedCornerShape(14.dp))
                            .background(PetaoColors.Surface)
                            .border(1.dp, PetaoColors.Border.copy(alpha = 0.7f), RoundedCornerShape(14.dp))
                            .clickable(enabled = !isBusy) { onStartRoutine(routine) }
                            .padding(horizontal = 12.dp, vertical = 10.dp)
                    ) {
                        Text(
                            text = routine.name,
                            color = PetaoColors.TextPrimary,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = if (routine.items.size == 1) {
                                stringResource(R.string.home_exercises_count_one)
                            } else {
                                stringResource(R.string.home_exercises_count_many, routine.items.size)
                            },
                            color = PetaoColors.TextMuted,
                            fontSize = 10.sp
                        )
                    }
                }
            }

            item {
                Row(
                    modifier = Modifier.fillMaxWidth(0.9f),
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Column(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(12.dp))
                            .background(PetaoColors.SurfaceAlt)
                            .clickable { onRefresh() }
                            .padding(vertical = 8.dp),
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        Text(
                            text = if (isSyncing) stringResource(R.string.home_syncing) else stringResource(R.string.home_refresh),
                            color = PetaoColors.TextPrimary,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Medium
                        )
                    }
                    Column(
                        modifier = Modifier
                            .weight(if (confirmUnpair) 1.2f else 0.8f)
                            .clip(RoundedCornerShape(12.dp))
                            .background(if (confirmUnpair) PetaoColors.Rose else PetaoColors.Surface)
                            .clickable {
                                if (confirmUnpair) {
                                    confirmUnpair = false
                                    onUnpair()
                                } else {
                                    confirmUnpair = true
                                }
                            }
                            .padding(vertical = 8.dp, horizontal = 4.dp),
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        Text(
                            text = if (confirmUnpair) stringResource(R.string.home_unpair_confirm) else stringResource(R.string.home_unpair),
                            color = if (confirmUnpair) PetaoColors.Black else PetaoColors.TextMuted,
                            fontSize = if (confirmUnpair) 10.sp else 11.sp,
                            fontWeight = if (confirmUnpair) FontWeight.Bold else FontWeight.Normal,
                            textAlign = TextAlign.Center,
                            maxLines = 2
                        )
                    }
                }
            }
        }
    }
}
