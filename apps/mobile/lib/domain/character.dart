import 'character_condition.dart';

/// Fighter identity and career summary.
///
/// IMPORTANT: contains NO numeric characteristics. The server never sends
/// stats, potential, fatigue or shape numbers (docs/tech-stack.md §2.4) —
/// only the qualitative [condition] and public career results.
class FighterProfile {
  const FighterProfile({
    required this.id,
    required this.name,
    required this.background,
    required this.traits,
    required this.style,
    required this.condition,
    this.injuryDaysLeft,
    this.coachNote,
    this.wins = 0,
    this.losses = 0,
    this.isChampion = false,
    this.titleDefenses = 0,
    this.leagueRank,
    this.gymId,
    this.gymName,
  });

  final String id;
  final String name;

  /// Always 20 — every career starts from zero (docs/vision.md §1.3).
  static const int age = 20;

  final BackgroundId background;
  final List<TraitId> traits;
  final FightStyleId style;

  /// Server-provided qualitative condition, mapped to an animated state.
  final FighterCondition condition;

  /// Days remaining for an injury, when [FighterCondition.injured].
  final int? injuryDaysLeft;

  /// Latest coach's word — qualitative feedback from the server.
  final String? coachNote;

  // Public career numbers (results, not characteristics).
  final int wins;
  final int losses;
  final bool isChampion;
  final int titleDefenses;
  final int? leagueRank;

  final String? gymId;
  final String? gymName;

  FighterProfile copyWith({
    FighterCondition? condition,
    int? injuryDaysLeft,
    String? coachNote,
    bool clearInjury = false,
    String? gymId,
    String? gymName,
    int? wins,
    int? losses,
  }) =>
      FighterProfile(
        id: id,
        name: name,
        background: background,
        traits: traits,
        style: style,
        condition: condition ?? this.condition,
        injuryDaysLeft: clearInjury ? null : (injuryDaysLeft ?? this.injuryDaysLeft),
        coachNote: coachNote ?? this.coachNote,
        wins: wins ?? this.wins,
        losses: losses ?? this.losses,
        isChampion: isChampion,
        titleDefenses: titleDefenses,
        leagueRank: leagueRank,
        gymId: gymId ?? this.gymId,
        gymName: gymName ?? this.gymName,
      );
}

/// Pre-career background: how many years in which sport (docs/vision.md §1.3).
enum BackgroundId {
  boxing,
  wrestling,
  muayThai,
  bjj,
  sambo,
  karate,
  street;

  static BackgroundId fromServer(String value) =>
      BackgroundId.values.firstWhere((b) => b.name == value);
}

/// Body traits — up to 2, effects described in words.
enum TraitId {
  longArms,
  ironJaw,
  heavyHands,
  engine,
  fastLegs,
  wrestlingBase,
  flexibility,
  iceVeins;

  static TraitId fromServer(String value) =>
      TraitId.values.firstWhere((t) => t.name == value);
}

/// Preferred fighting style.
enum FightStyleId {
  striker,
  wrestler,
  universal;

  static FightStyleId fromServer(String value) =>
      FightStyleId.values.firstWhere((s) => s.name == value);
}

/// Direction for distributing the 10 starting points.
///
/// The distribution itself is a creation-time budget; the resulting
/// characteristics never come back from the server as numbers.
enum PointDirection {
  striking,
  grappling,
  wrestling,
  physical,
  mental;
}

/// Payload for POST /v1/players.
class CreateFighterRequest {
  const CreateFighterRequest({
    required this.name,
    required this.background,
    required this.traits,
    required this.points,
    required this.style,
  });

  final String name;
  final BackgroundId background;
  final List<TraitId> traits;

  /// Distribution of exactly 10 points across [PointDirection]s.
  final Map<PointDirection, int> points;
  final FightStyleId style;
}
