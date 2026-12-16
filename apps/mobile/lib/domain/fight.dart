import 'package:flutter/material.dart';

/// Fight details — GET /v1/fights/:id (docs/tech-stack.md §2.4).
///
/// Fight numbers (damage, landed strikes, takedowns) are public results
/// and ARE allowed here. What is never present: hidden characteristics of
/// either fighter.
class FightDetails {
  const FightDetails({
    required this.id,
    required this.fighterA,
    required this.fighterB,
    required this.roundsPlanned,
    required this.log,
    required this.stats,
    this.finalVitalsA,
    this.finalVitalsB,
    this.isTitleFight = false,
    this.winner,
    this.method,
    this.broadcastStartedAt,
  });

  final String id;
  final FightFighterRef fighterA;
  final FightFighterRef fighterB;
  final int roundsPlanned;

  /// Full event log. The same log powers broadcast and replay (§2.3):
  /// the server only paces it out over WSS during a live broadcast.
  final List<FightEvent> log;
  final FightStats stats;

  /// Final vitals as stated by the server in fights.result
  /// (hp_a/hp_b/stamina_a/stamina_b). Null when the fight has no result yet.
  final FighterVitals? finalVitalsA;
  final FighterVitals? finalVitalsB;

  final bool isTitleFight;

  /// Non-null once the fight has finished.
  final String? winner; // 'a' | 'b'
  final FightMethod? method;

  /// When the broadcast is scheduled/started (server clock).
  final DateTime? broadcastStartedAt;
}

class FightFighterRef {
  const FightFighterRef({
    required this.side,
    required this.name,
    this.recordLine,
  });

  final String side; // 'a' | 'b'
  final String name;
  final String? recordLine; // public career record
}

/// One tick of the simulated fight, exactly as the engine emitted it.
class FightEvent {
  const FightEvent({
    required this.tick,
    required this.round,
    required this.actor,
    required this.action,
    required this.outcome,
    required this.damage,
    required this.position,
    required this.vitalsA,
    required this.vitalsB,
  });

  final int tick;
  final int round;

  /// 'a' or 'b' — which fighter performed the action.
  final String actor;

  final FightAction action;
  final FightOutcome outcome;

  /// Public fight number.
  final int damage;

  /// 'standing' | 'clinch' | 'ground'.
  final String position;

  /// Server-provided state snapshot AFTER this event. The client renders
  /// these values, it never computes them. Null when the backend does not
  /// include per-event vitals (the real engine log carries only damage).
  final FighterVitals? vitalsA;
  final FighterVitals? vitalsB;

  static FightEvent fromJson(Map<String, dynamic> json) => FightEvent(
        tick: json['tick'] as int,
        round: json['round'] as int,
        actor: json['actor'] as String,
        action: FightAction.fromJsonServer(json['action'] as String),
        outcome: FightOutcome.fromJsonServer(json['result'] as String),
        damage: json['damage'] as int,
        position: json['position'] as String,
        vitalsA: FighterVitals.fromJson(json['vitals']['a'] as Map<String, dynamic>),
        vitalsB: FighterVitals.fromJson(json['vitals']['b'] as Map<String, dynamic>),
      );
}

enum FightAction { strike, kick, takedown, submissionAttempt, clinch, groundAndPound, knockdown;

  static FightAction fromJsonServer(String value) =>
      FightAction.values.firstWhere(
        (a) => a.name == value,
        orElse: () => FightAction.strike,
      );
}

extension FightActionX on FightAction {
  IconData get icon => switch (this) {
        FightAction.strike => Icons.sports_mma,
        FightAction.kick => Icons.directions_run,
        FightAction.takedown => Icons.arrow_downward,
        FightAction.submissionAttempt => Icons.lock,
        FightAction.clinch => Icons.link,
        FightAction.groundAndPound => Icons.sports_mma,
        FightAction.knockdown => Icons.warning_amber,
      };
}

enum FightOutcome { landed, partial, blocked, missed, knockdown, submitted;

  static FightOutcome fromJsonServer(String value) =>
      FightOutcome.values.firstWhere(
        (o) => o.name == value,
        orElse: () => FightOutcome.missed,
      );
}

extension FightOutcomeX on FightOutcome {
  Color get color => switch (this) {
        FightOutcome.landed => const Color(0xFFE23636),
        FightOutcome.partial => const Color(0xFFE2762E),
        FightOutcome.blocked || FightOutcome.missed => const Color(0xFF82889A),
        FightOutcome.knockdown || FightOutcome.submitted => const Color(0xFFD9A441),
      };
}

/// Body state of a fighter at a point of the fight — public fight numbers.
class FighterVitals {
  const FighterVitals({required this.hp, required this.stamina});

  /// 0..1 as provided by the server.
  final double hp;
  final double stamina;

  static FighterVitals fromJson(Map<String, dynamic> json) => FighterVitals(
        hp: (json['hp'] as num).toDouble(),
        stamina: (json['stamina'] as num).toDouble(),
      );
}

/// Public fight statistics (both fighters).
class FightStats {
  const FightStats({
    required this.strikesA,
    required this.strikesB,
    required this.takedownsA,
    required this.takedownsB,
    required this.knockdownsA,
    required this.knockdownsB,
    required this.controlSecondsA,
    required this.controlSecondsB,
  });

  final int knockdownsA;

  final int strikesA;
  final int strikesB;
  final int takedownsA;
  final int takedownsB;
  final int knockdownsB;
  final int controlSecondsA;
  final int controlSecondsB;
}

enum FightMethod { ko, submission, decision }

extension FightMethodX on FightMethod {
  static FightMethod fromJson(String value) => FightMethod.values
      .firstWhere((m) => m.name == value, orElse: () => FightMethod.decision);
}

/// Short fight record for history lists.
class FightSummary {
  const FightSummary({
    required this.id,
    required this.opponent,
    required this.won,
    required this.method,
    required this.date,
    required this.round,
    this.isTitleFight = false,
  });

  final String id;
  final String opponent;
  final bool won;
  final FightMethod method;
  final DateTime date;
  final int round;
  final bool isTitleFight;
}
