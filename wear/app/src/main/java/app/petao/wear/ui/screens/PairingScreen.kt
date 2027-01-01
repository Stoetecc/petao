package app.petao.wear.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.material.Text
import app.petao.wear.R
import app.petao.wear.ui.theme.PetaoColors

@Composable
fun PairingScreen(
    serverUrl: String,
    isBusy: Boolean,
    errorMessage: String?,
    onPair: (serverUrl: String, code: String) -> Unit
) {
    var code by remember { mutableStateOf("") }
    var editableUrl by remember(serverUrl) { mutableStateOf(serverUrl) }
    var editingUrl by remember { mutableStateOf(serverUrl.isBlank()) }

    if (editingUrl) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .background(PetaoColors.Black)
                .padding(horizontal = 22.dp, vertical = 18.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center
        ) {
            Text(
                text = stringResource(R.string.pair_url_title),
                color = PetaoColors.Emerald,
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold
            )
            Spacer(Modifier.height(8.dp))
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .background(PetaoColors.Surface)
                    .border(1.dp, PetaoColors.Emerald.copy(alpha = 0.6f), RoundedCornerShape(10.dp))
                    .padding(horizontal = 10.dp, vertical = 8.dp)
            ) {
                if (editableUrl.isEmpty()) {
                    Text(
                        text = "https://petao.example.ts.net",
                        color = PetaoColors.TextMuted,
                        fontSize = 11.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                BasicTextField(
                    value = editableUrl,
                    onValueChange = { editableUrl = it },
                    singleLine = true,
                    textStyle = TextStyle(
                        color = PetaoColors.TextPrimary,
                        fontSize = 12.sp
                    ),
                    cursorBrush = SolidColor(PetaoColors.Emerald),
                    modifier = Modifier.fillMaxWidth()
                )
            }
            Spacer(Modifier.height(10.dp))
            Box(
                modifier = Modifier
                    .fillMaxWidth(0.7f)
                    .clip(RoundedCornerShape(12.dp))
                    .background(PetaoColors.Emerald)
                    .clickable { editingUrl = false }
                    .padding(vertical = 8.dp),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    text = stringResource(R.string.common_done),
                    color = PetaoColors.Black,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Bold
                )
            }
        }
        return
    }

    val displayHost = editableUrl
        .removePrefix("https://")
        .removePrefix("http://")
        .trimEnd('/')
        .ifBlank { stringResource(R.string.pair_configure_server) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(PetaoColors.Black)
            .padding(horizontal = 20.dp, vertical = 14.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        Text(
            text = stringResource(R.string.pair_pin_title),
            color = PetaoColors.Emerald,
            fontSize = 13.sp,
            fontWeight = FontWeight.Bold
        )
        Text(
            text = displayHost,
            color = PetaoColors.TextMuted,
            fontSize = 9.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.clickable { editingUrl = true }
        )
        Text(
            text = if (code.isEmpty()) "··· ···" else code.padEnd(6, '·').chunked(3).joinToString(" "),
            color = PetaoColors.TextPrimary,
            fontSize = 20.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 2.sp
        )

        if (!errorMessage.isNullOrBlank()) {
            Text(
                text = errorMessage,
                color = PetaoColors.Rose,
                fontSize = 10.sp,
                textAlign = TextAlign.Center,
                maxLines = 1
            )
        }

        Spacer(Modifier.height(4.dp))

        val rows = listOf(
            listOf("1", "2", "3"),
            listOf("4", "5", "6"),
            listOf("7", "8", "9"),
            listOf("⌫", "0", "OK")
        )
        rows.forEachIndexed { rIdx, row ->
            val widthFrac = when (rIdx) {
                0 -> 0.84f
                3 -> 0.72f
                else -> 0.88f
            }
            Row(
                modifier = Modifier
                    .fillMaxWidth(widthFrac)
                    .padding(vertical = 2.dp),
                horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                row.forEach { key ->
                    val isOk = key == "OK"
                    val isDel = key == "⌫"
                    val enabled = when {
                        isBusy -> false
                        isOk -> code.length == 6
                        isDel -> code.isNotEmpty()
                        else -> code.length < 6
                    }
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .height(30.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(
                                when {
                                    isOk && enabled -> PetaoColors.Emerald
                                    isOk -> PetaoColors.Surface
                                    else -> PetaoColors.SurfaceAlt
                                }
                            )
                            .border(1.dp, PetaoColors.Border.copy(alpha = 0.4f), RoundedCornerShape(10.dp))
                            .clickable(enabled = enabled) {
                                when {
                                    isDel -> code = code.dropLast(1)
                                    isOk -> onPair(editableUrl, code)
                                    else -> if (code.length < 6) code += key
                                }
                            },
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = if (isOk && isBusy) "…" else key,
                            color = if (isOk && enabled) PetaoColors.Black else PetaoColors.TextPrimary,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                }
            }
        }
    }
}
