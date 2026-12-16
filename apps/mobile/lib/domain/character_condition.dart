import 'package:flutter/material.dart';

import '../design_system/mma_theme.dart';

/// Qualitative fighter condition.
///
/// The server never sends numbers for fatigue or shape — only this
/// qualitative status (docs/vision.md §1.3). The client maps it to a
/// visual state; it never computes it.
///
/// Server states (backend feedback.ts): fresh | tired | worn | exhausted |
/// injured.
enum FighterCondition {
  fresh,
  tired,
  worn,
  exhausted,
  injured;

  static FighterCondition fromServer(String value) =>
      FighterCondition.values.firstWhere(
        (c) => c.name == value,
        orElse: () => FighterCondition.fresh,
      );

  Color get color => switch (this) {
        FighterCondition.fresh => DsColors.conditionFresh,
        FighterCondition.tired => DsColors.conditionTired,
        FighterCondition.worn => DsColors.conditionWorn,
        FighterCondition.exhausted => DsColors.conditionExhausted,
        FighterCondition.injured => DsColors.conditionInjured,
      };
}
