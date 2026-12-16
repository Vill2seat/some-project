import 'package:flutter_gen/gen_l10n/app_localizations.dart';

import '../domain/character_condition.dart';

/// Localized wording of the qualitative fighter condition.
/// The server sends the qualitative status; the client adds language only.
extension ConditionL10n on FighterCondition {
  String labelOf(AppLocalizations l10n) => switch (this) {
        FighterCondition.fresh => l10n.conditionFresh,
        FighterCondition.tired => l10n.conditionTired,
        FighterCondition.worn => l10n.conditionWorn,
        FighterCondition.exhausted => l10n.conditionExhausted,
        FighterCondition.injured => l10n.conditionInjured,
      };

  String descriptionOf(AppLocalizations l10n) => switch (this) {
        FighterCondition.fresh => l10n.conditionFreshDesc,
        FighterCondition.tired => l10n.conditionTiredDesc,
        FighterCondition.worn => l10n.conditionWornDesc,
        FighterCondition.exhausted => l10n.conditionExhaustedDesc,
        FighterCondition.injured => l10n.conditionInjuredDesc(0),
      };
}
