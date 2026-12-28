package app.petao.wear.ui.theme

import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.wear.compose.material.Colors
import androidx.wear.compose.material.MaterialTheme

object PetaoColors {
    val Black = Color(0xFF000000)
    val Surface = Color(0xFF18181B)      // zinc-900
    val SurfaceAlt = Color(0xFF27272A)   // zinc-800
    val Border = Color(0xFF3F3F46)       // zinc-700
    val TextPrimary = Color(0xFFF4F4F5)  // zinc-100
    val TextMuted = Color(0xFFA1A1AA)    // zinc-400
    val TextDim = Color(0xFF71717A)      // zinc-500

    val Emerald = Color(0xFF10B981)      // Fuerza
    val EmeraldBg = Color(0xFF064E3B)
    val Amber = Color(0xFFF59E0B)        // Escalada
    val AmberBg = Color(0xFF451A03)
    val Sky = Color(0xFF38BDF8)          // Descanso
    val SkyBg = Color(0xFF082F49)
    val Rose = Color(0xFFFB7185)         // Borrar / alerta
}

private val PetaoWearColorPalette = Colors(
    primary = PetaoColors.Emerald,
    primaryVariant = Color(0xFF059669),
    secondary = PetaoColors.Amber,
    secondaryVariant = Color(0xFFD97706),
    background = PetaoColors.Black,
    surface = PetaoColors.Surface,
    error = PetaoColors.Rose,
    onPrimary = Color(0xFF09090B),
    onSecondary = Color(0xFF09090B),
    onBackground = PetaoColors.TextPrimary,
    onSurface = PetaoColors.TextPrimary,
    onError = Color(0xFF09090B)
)

@Composable
fun PetaoWearTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colors = PetaoWearColorPalette,
        content = content
    )
}
