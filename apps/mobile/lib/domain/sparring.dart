import 'character_condition.dart';

/// Sparring partner offered by the server (gym member or system pick).
///
/// The partner is described qualitatively — level wording comes from the
/// server; no numeric preview of the opponent (docs/vision.md §1.2).
class SparringPartner {
  const SparringPartner({
    required this.id,
    required this.name,
    required this.level,
    required this.fromGym,
    this.recordLine,
  });

  final String id;
  final String name;

  /// Qualitative level: even / experienced / rookie.
  final PartnerLevel level;

  final bool fromGym;

  /// Public career line, e.g. "3–1" — results are public, stats are not.
  final String? recordLine;
}

enum PartnerLevel { even, experienced, rookie }

/// Response of POST /v1/daily-action/sparring.
class SparringResult {
  const SparringResult({
    required this.coachNote,
    required this.condition,
    this.cooldownSeconds = 0,
    this.injuryDays,
    this.injuryNote,
  });

  final String coachNote;
  final FighterCondition condition;
  final int cooldownSeconds;
  final int? injuryDays;
  final String? injuryNote;
}
