package app.petao.wear.tile

import android.content.Context
import androidx.wear.protolayout.ActionBuilders
import androidx.wear.protolayout.ColorBuilders.argb
import androidx.wear.protolayout.DimensionBuilders.expand
import androidx.wear.protolayout.LayoutElementBuilders
import androidx.wear.protolayout.ModifiersBuilders
import androidx.wear.protolayout.ResourceBuilders
import androidx.wear.protolayout.TimelineBuilders
import androidx.wear.protolayout.material.ChipColors
import androidx.wear.protolayout.material.CompactChip
import androidx.wear.protolayout.material.Text
import androidx.wear.protolayout.material.Typography
import androidx.wear.protolayout.material.layouts.PrimaryLayout
import androidx.wear.tiles.RequestBuilders
import androidx.wear.tiles.TileBuilders
import androidx.wear.tiles.TileService
import app.petao.wear.MainActivity
import app.petao.wear.R
import app.petao.wear.data.LocalWorkoutStore
import app.petao.wear.model.WorkoutDomainLogic
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture

/**
 * Tile rápida offline-first para Wear OS: muestra el entreno activo y progreso,
 * o la primera rutina cacheada con acceso en un toque a Petao.
 */
class PetaoQuickTileService : TileService() {

    override fun onTileRequest(
        requestParams: RequestBuilders.TileRequest
    ): ListenableFuture<TileBuilders.Tile> {
        val state = LocalWorkoutStore(applicationContext).load()
        val draft = state.localDraft
        val firstRoutine = state.cachedRoutines.firstOrNull()?.name
        val isEn = WorkoutDomainLogic.isEnglishLocale()
        val hasActive = draft != null
        val titleText = if (hasActive) {
            draft!!.name.ifBlank {
                if (draft.sessionKind == "indoor_climbing") getString(R.string.common_climbing)
                else getString(R.string.common_active_workout)
            }
        } else {
            getString(R.string.app_name)
        }
        val subtitleText = WorkoutDomainLogic.formatTileSubtitle(draft, firstRoutine, isEnglish = isEn)
        val chipLabel = if (hasActive) getString(R.string.tile_chip_resume) else getString(R.string.tile_chip_train)
        val accentColor = if (hasActive) 0xFF34D399.toInt() else 0xFFF59E0B.toInt()

        val launchClickable = ModifiersBuilders.Clickable.Builder()
            .setId("launch_petao")
            .setOnClick(
                ActionBuilders.LaunchAction.Builder()
                    .setAndroidActivity(
                        ActionBuilders.AndroidActivity.Builder()
                            .setPackageName(packageName)
                            .setClassName(MainActivity::class.java.name)
                            .build()
                    )
                    .build()
            )
            .build()

        val contentCol = LayoutElementBuilders.Column.Builder()
            .setWidth(expand())
            .setHorizontalAlignment(LayoutElementBuilders.HORIZONTAL_ALIGN_CENTER)
            .addContent(
                Text.Builder(this, titleText.take(22))
                    .setTypography(Typography.TYPOGRAPHY_TITLE3)
                    .setColor(argb(0xFFFFFFFF.toInt()))
                    .setMaxLines(1)
                    .build()
            )
            .addContent(
                Text.Builder(this, subtitleText.take(26))
                    .setTypography(Typography.TYPOGRAPHY_BODY2)
                    .setColor(argb(0xFFA1A1AA.toInt()))
                    .setMaxLines(1)
                    .build()
            )
            .build()

        val layout = PrimaryLayout.Builder(requestParams.deviceConfiguration)
            .setPrimaryLabelTextContent(
                Text.Builder(this, if (hasActive) getString(R.string.tile_status_active) else getString(R.string.tile_status_idle))
                    .setTypography(Typography.TYPOGRAPHY_CAPTION2)
                    .setColor(argb(accentColor))
                    .build()
            )
            .setContent(contentCol)
            .setPrimaryChipContent(
                CompactChip.Builder(this, chipLabel, launchClickable, requestParams.deviceConfiguration)
                    .setChipColors(ChipColors(argb(0xFF10B981.toInt()), argb(0xFF09090B.toInt())))
                    .build()
            )
            .build()

        val tile = TileBuilders.Tile.Builder()
            .setResourcesVersion(RESOURCES_VERSION)
            .setFreshnessIntervalMillis(5 * 60 * 1000L)
            .setTileTimeline(
                TimelineBuilders.Timeline.fromLayoutElement(layout)
            )
            .build()

        return Futures.immediateFuture(tile)
    }

    override fun onTileResourcesRequest(
        requestParams: RequestBuilders.ResourcesRequest
    ): ListenableFuture<ResourceBuilders.Resources> {
        return Futures.immediateFuture(
            ResourceBuilders.Resources.Builder()
                .setVersion(RESOURCES_VERSION)
                .build()
        )
    }

    companion object {
        private const val RESOURCES_VERSION = "1"

        fun requestUpdate(context: Context) {
            getUpdater(context).requestUpdate(PetaoQuickTileService::class.java)
        }
    }
}
