package com.signalgrid.assist

import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.ui.graphics.Color

/**
 * The SignalGrid brand colours as Material colour schemes, one light and one dark.
 *
 * Every value is copied from the tokens in
 * `native/ios/EnterpriseShell/Services/DesignSystem.swift`; none is chosen here. A
 * change starts there, or the same token becomes two colours on two platforms.
 *
 * The four `error` roles are left on Material's default on purpose. The brand's
 * allow, review and deny colours are for decisions only, and an error is not one.
 */
private object Light {
    val background = Color(0xFFF3F1EC)
    val card = Color(0xFFFFFFFF)
    val foreground = Color(0xFF15181B)
    val mutedFg = Color(0xFF55606B)
    val border = Color(0xFFDDD8D0)
    val primary = Color(0xFF3A6E6A)
    val accent = Color(0xFF2F5C58)

    /** Text on a teal fill. */
    val onTeal = Color(0xFFFFFFFF)
}

private object Dark {
    val background = Color(0xFF15181B)
    val card = Color(0xFF1D2226)
    val foreground = Color(0xFFF3F1EC)
    val mutedFg = Color(0xFFD8D4CC)
    val border = Color(0xFF2A3136)
    val primary = Color(0xFF4F8C87)
    val accent = Color(0xFF6FA7A1)

    /** Text on a teal fill. Off-white measures 3.42:1 on `primary`, below WCAG AA. */
    val onTeal = Color(0xFF15181B)
}

internal val BrandLightColors = lightColorScheme(
    primary = Light.primary,
    onPrimary = Light.onTeal,
    primaryContainer = Light.card,
    onPrimaryContainer = Light.foreground,
    inversePrimary = Dark.accent,
    secondary = Light.accent,
    onSecondary = Light.onTeal,
    secondaryContainer = Light.card,
    onSecondaryContainer = Light.foreground,
    tertiary = Light.accent,
    onTertiary = Light.onTeal,
    tertiaryContainer = Light.card,
    onTertiaryContainer = Light.foreground,
    background = Light.background,
    onBackground = Light.foreground,
    surface = Light.background,
    onSurface = Light.foreground,
    surfaceVariant = Light.card,
    onSurfaceVariant = Light.mutedFg,
    inverseSurface = Dark.background,
    inverseOnSurface = Dark.foreground,
    outline = Light.mutedFg,
    outlineVariant = Light.border,
    surfaceBright = Light.card,
    surfaceDim = Light.background,
    surfaceContainer = Light.card,
    surfaceContainerHigh = Light.card,
    surfaceContainerHighest = Light.card,
    surfaceContainerLow = Light.card,
    surfaceContainerLowest = Light.card,
)

internal val BrandDarkColors = darkColorScheme(
    primary = Dark.primary,
    onPrimary = Dark.onTeal,
    primaryContainer = Dark.card,
    onPrimaryContainer = Dark.foreground,
    inversePrimary = Light.accent,
    secondary = Dark.accent,
    onSecondary = Dark.onTeal,
    secondaryContainer = Dark.card,
    onSecondaryContainer = Dark.foreground,
    tertiary = Dark.accent,
    onTertiary = Dark.onTeal,
    tertiaryContainer = Dark.card,
    onTertiaryContainer = Dark.foreground,
    background = Dark.background,
    onBackground = Dark.foreground,
    surface = Dark.background,
    onSurface = Dark.foreground,
    surfaceVariant = Dark.card,
    onSurfaceVariant = Dark.mutedFg,
    inverseSurface = Light.background,
    inverseOnSurface = Light.foreground,
    outline = Dark.mutedFg,
    outlineVariant = Dark.border,
    surfaceBright = Dark.card,
    surfaceDim = Dark.background,
    surfaceContainer = Dark.card,
    surfaceContainerHigh = Dark.card,
    surfaceContainerHighest = Dark.card,
    surfaceContainerLow = Dark.card,
    surfaceContainerLowest = Dark.card,
)
