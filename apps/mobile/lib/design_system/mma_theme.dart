import 'package:flutter/material.dart';

/// MMA League design system: palette, typography, spacing.
///
/// Dark, laconic "cage" aesthetics: near-black surfaces, blood-red accent,
/// gold reserved for the belt and champion statuses. No gamified colors —
/// the palette must never look like a casual F2P UI.
abstract final class DsColors {
  // Base surfaces.
  static const Color background = Color(0xFF0E0F12);
  static const Color surface = Color(0xFF171922);
  static const Color surfaceHigh = Color(0xFF1F2230);
  static const Color surfaceLow = Color(0xFF101218);

  // Accents.
  static const Color accent = Color(0xFFE23636);
  static const Color accentDim = Color(0xFF8F2626);
  static const Color gold = Color(0xFFD9A441);
  static const Color goldDim = Color(0xFF6B5324);

  // Text.
  static const Color textPrimary = Color(0xFFF2F3F5);
  static const Color textSecondary = Color(0xFFB7BCC8);
  static const Color textMuted = Color(0xFF82889A);
  static const Color textDisabled = Color(0xFF5A5F6E);

  // Fighter condition (qualitative, server-mapped).
  static const Color conditionFresh = Color(0xFF4CAF7D);
  static const Color conditionTired = Color(0xFFD9A441);
  static const Color conditionWorn = Color(0xFFCD8A3A);
  static const Color conditionExhausted = Color(0xFFE2762E);
  static const Color conditionInjured = Color(0xFFE23636);

  // Strokes and dividers.
  static const Color stroke = Color(0xFF2A2D3A);
  static const Color divider = Color(0xFF232634);

  // Fight bars (public fight numbers are allowed to be numeric).
  static const Color hpBar = Color(0xFFE23636);
  static const Color staminaBar = Color(0xFF4C8FCF);

  // Status.
  static const Color success = Color(0xFF4CAF7D);
  static const Color danger = Color(0xFFE23636);
  static const Color info = Color(0xFF4C8FCF);
}

/// Type scale. System font stack; weights and case carry the hierarchy.
abstract final class DsTypography {
  static const String? fontFamily = null; // platform default

  static const TextStyle display = TextStyle(
    fontFamily: fontFamily,
    fontSize: 28,
    fontWeight: FontWeight.w700,
    height: 1.2,
    letterSpacing: -0.5,
    color: DsColors.textPrimary,
  );

  static const TextStyle headline = TextStyle(
    fontFamily: fontFamily,
    fontSize: 22,
    fontWeight: FontWeight.w700,
    height: 1.25,
    color: DsColors.textPrimary,
  );

  static const TextStyle title = TextStyle(
    fontFamily: fontFamily,
    fontSize: 17,
    fontWeight: FontWeight.w600,
    height: 1.3,
    color: DsColors.textPrimary,
  );

  static const TextStyle body = TextStyle(
    fontFamily: fontFamily,
    fontSize: 15,
    fontWeight: FontWeight.w400,
    height: 1.45,
    color: DsColors.textPrimary,
  );

  static const TextStyle bodySecondary = TextStyle(
    fontFamily: fontFamily,
    fontSize: 15,
    fontWeight: FontWeight.w400,
    height: 1.45,
    color: DsColors.textSecondary,
  );

  static const TextStyle caption = TextStyle(
    fontFamily: fontFamily,
    fontSize: 13,
    fontWeight: FontWeight.w500,
    height: 1.35,
    color: DsColors.textSecondary,
  );

  static const TextStyle overline = TextStyle(
    fontFamily: fontFamily,
    fontSize: 11,
    fontWeight: FontWeight.w700,
    height: 1.2,
    letterSpacing: 1.2,
    color: DsColors.textMuted,
  );
}

/// Spacing scale (multiples of 4) and corner radii.
abstract final class DsSpacing {
  static const double xs = 4;
  static const double s = 8;
  static const double m = 12;
  static const double l = 16;
  static const double xl = 24;
  static const double xxl = 32;
  static const double screenH = 16; // horizontal screen padding
  static const double screenV = 24;
}

abstract final class DsRadius {
  static const double card = 16;
  static const double button = 12;
  static const double badge = 8;
  static const double sheet = 24;
}

/// Light-elevation shadows for the dark theme.
abstract final class DsShadows {
  static List<BoxShadow> card(BuildContext context) => [
        BoxShadow(
          color: Colors.black.withOpacity(0.35),
          blurRadius: 16,
          offset: const Offset(0, 4),
        ),
      ];
}

/// Builds the app [ThemeData] from the design tokens above.
ThemeData buildMmaTheme() {
  final base = ThemeData(
    useMaterial3: true,
    brightness: Brightness.dark,
    fontFamily: DsTypography.fontFamily,
    scaffoldBackgroundColor: DsColors.background,
    colorScheme: const ColorScheme.dark(
      primary: DsColors.accent,
      onPrimary: Colors.white,
      secondary: DsColors.gold,
      onSecondary: Colors.black,
      surface: DsColors.surface,
      onSurface: DsColors.textPrimary,
      surfaceContainerHighest: DsColors.surfaceHigh,
      error: DsColors.danger,
      outline: DsColors.stroke,
    ),
  );

  return base.copyWith(
    textTheme: const TextTheme(
      displayLarge: DsTypography.display,
      displayMedium: DsTypography.headline,
      headlineSmall: DsTypography.headline,
      titleMedium: DsTypography.title,
      bodyMedium: DsTypography.body,
      bodySmall: DsTypography.bodySecondary,
      labelSmall: DsTypography.caption,
    ),
    appBarTheme: const AppBarTheme(
      backgroundColor: DsColors.background,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: false,
      titleTextStyle: DsTypography.headline,
      foregroundColor: DsColors.textPrimary,
    ),
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: DsColors.surfaceLow,
      indicatorColor: DsColors.accentDim,
      labelTextStyle: WidgetStateProperty.resolveWith((states) {
        final selected = states.contains(WidgetState.selected);
        return DsTypography.caption.copyWith(
          color: selected ? DsColors.textPrimary : DsColors.textMuted,
        );
      }),
      iconTheme: WidgetStateProperty.resolveWith((states) {
        final selected = states.contains(WidgetState.selected);
        return IconThemeData(
          color: selected ? DsColors.accent : DsColors.textMuted,
        );
      }),
    ),
    dividerTheme: const DividerThemeData(color: DsColors.divider, thickness: 1),
    splashFactory: InkSparkle.splashFactory,
    snackBarTheme: const SnackBarThemeData(
      backgroundColor: DsColors.surfaceHigh,
      contentTextStyle: DsTypography.body,
      behavior: SnackBarBehavior.floating,
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: DsColors.surface,
      contentPadding: const EdgeInsets.symmetric(
        horizontal: DsSpacing.l,
        vertical: DsSpacing.m,
      ),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(DsRadius.button),
        borderSide: const BorderSide(color: DsColors.stroke),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(DsRadius.button),
        borderSide: const BorderSide(color: DsColors.stroke),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(DsRadius.button),
        borderSide: const BorderSide(color: DsColors.accent),
      ),
      hintStyle: DsTypography.bodySecondary
          .copyWith(color: DsColors.textMuted),
      labelStyle: DsTypography.caption,
    ),
  );
}
