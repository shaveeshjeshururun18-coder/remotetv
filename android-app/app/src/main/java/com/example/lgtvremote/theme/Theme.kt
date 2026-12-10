package com.example.lgtvremote.theme

import android.os.Build
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext

private val DarkColorScheme =
  darkColorScheme(
    primary = Color(0xFF818CF8),
    onPrimary = Color(0xFF0B0E17),
    primaryContainer = Color(0xFF272B5A),
    onPrimaryContainer = Color(0xFFE0E7FF),
    secondary = Color(0xFF60A5FA),
    secondaryContainer = LgDarkSurfaceVariant,
    onSecondaryContainer = LgDarkOnSurface,
    tertiary = Color(0xFFC084FC),
    background = LgDarkBackground,
    onBackground = LgDarkOnSurface,
    surface = LgDarkSurface,
    onSurface = LgDarkOnSurface,
    surfaceVariant = LgDarkSurfaceVariant,
    onSurfaceVariant = LgDarkOnSurfaceVariant,
    outlineVariant = LgDarkOutline,
  )

private val LightColorScheme =
  lightColorScheme(
    primary = LgAccentIndigo,
    onPrimary = Color.White,
    primaryContainer = LgLightSurfaceVariant,
    onPrimaryContainer = Color(0xFF1E1B4B),
    secondary = LgAccentSapphire,
    secondaryContainer = LgLightSurfaceVariant,
    onSecondaryContainer = LgAccentIndigo,
    tertiary = LgAccentViolet,
    background = LgLightBackground,
    onBackground = LgLightOnSurface,
    surface = LgLightSurface,
    onSurface = LgLightOnSurface,
    surfaceVariant = LgLightSurfaceVariant,
    onSurfaceVariant = LgLightOnSurfaceVariant,
    outlineVariant = LgLightOutline,
  )

@Composable
fun LGTVRemoteTheme(
  darkTheme: Boolean = isSystemInDarkTheme(),
  // Dynamic color is available on Android 12+
  dynamicColor: Boolean = true,
  content: @Composable () -> Unit,
) {
  val colorScheme =
    when {
      dynamicColor && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S -> {
        val context = LocalContext.current
        if (darkTheme) dynamicDarkColorScheme(context) else dynamicLightColorScheme(context)
      }
      darkTheme -> DarkColorScheme
      else -> LightColorScheme
    }

  MaterialTheme(colorScheme = colorScheme, typography = Typography, content = content)
}
