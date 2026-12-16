import '../../domain/character.dart';
import '../../domain/character_condition.dart';
import '../../domain/fight.dart';
import '../../domain/gym.dart';
import '../../domain/profile.dart';
import '../../domain/tournament.dart';
import '../../domain/training.dart';
import '../api_config.dart';

/// Backend JSON → domain mappers. Pure functions over server payloads:
/// the client only reshapes what the server said, it never derives stats,
/// condition or fight state itself (docs/vision.md §1.2).

// --- Keys (wire strings) -----------------------------------------------------

/// Wire keys of POST /v1/players (backend domain/stats.ts).
const _backgroundWireKeys = {
  BackgroundId.boxing: 'boxing',
  BackgroundId.wrestling: 'wrestling',
  BackgroundId.muayThai: 'muay_thai',
  BackgroundId.bjj: 'bjj',
  BackgroundId.sambo: 'sambo',
  BackgroundId.karate: 'karate',
  BackgroundId.street: 'street',
};

const _traitWireKeys = {
  TraitId.longArms: 'long_arms',
  TraitId.ironJaw: 'iron_chin',
  TraitId.heavyHands: 'heavy_hand',
  TraitId.engine: 'engine',
  TraitId.fastLegs: 'fast_legs',
  TraitId.wrestlingBase: 'wrestling_base',
  TraitId.flexibility: 'flexibility',
  TraitId.iceVeins: 'composure',
};

const _styleWireKeys = {
  FightStyleId.striker: 'striker',
  FightStyleId.wrestler: 'wrestler',
  FightStyleId.universal: 'balanced',
};

BackgroundId? backgroundFromWire(String key) {
  for (final entry in _backgroundWireKeys.entries) {
    if (entry.value == key) return entry.key;
  }
  return null;
}

TraitId? traitFromWire(String key) {
  for (final entry in _traitWireKeys.entries) {
    if (entry.value == key) return entry.key;
  }
  return null;
}

FightStyleId? styleFromWire(String key) {
  for (final entry in _styleWireKeys.entries) {
    if (entry.value == key) return entry.key;
  }
  return null;
}

/// Qualitative creation directions (UI) → wire allocation. The creation-time
/// point budget is split inside a direction across the stat keys the backend
/// expects (docs/balance.md 4.1: allocation over STAT_KEYS, sum = 10). This
/// is input encoding only — no game state is computed or shown.
const _directionStatKeys = <PointDirection, List<String>>{
  PointDirection.striking: ['punch_power', 'punch_acc', 'kicks'],
  PointDirection.grappling: ['sub', 'sub_def'],
  PointDirection.wrestling: ['clinch', 'td', 'td_def', 'wrestling', 'gnp'],
  PointDirection.physical: ['endurance', 'speed'],
  // No dedicated "mental" stat exists on the backend; composure maps to chin.
  PointDirection.mental: ['chin'],
};

Map<String, int> allocationFromDirections(Map<PointDirection, int> points) {
  final allocation = <String, int>{};
  points.forEach((direction, count) {
    if (count <= 0) return;
    final keys = _directionStatKeys[direction]!;
    var remaining = count;
    for (var i = 0; i < keys.length; i++) {
      final share = remaining ~/ (keys.length - i);
      final put = i == keys.length - 1 ? remaining : share;
      if (put > 0) allocation[keys[i]] = (allocation[keys[i]] ?? 0) + put;
      remaining -= put;
    }
  });
  return allocation;
}

// --- Condition / profile -----------------------------------------------------

FighterCondition conditionFromWire(String state) =>
    FighterCondition.fromServer(state);

String pickLocalized(dynamic localized) {
  if (localized is Map<String, dynamic>) {
    return (apiLocale == 'ru' ? localized['ru'] : localized['en']) as String? ??
        (localized['en'] as String?) ??
        '';
  }
  return localized?.toString() ?? '';
}

/// GET /v1/me → FighterProfile (null when the player has no character).
FighterProfile? profileFromMe(Map<String, dynamic> me) {
  final player = me['player'];
  if (player is! Map<String, dynamic>) return null;
  final condition = me['condition'];
  final conditionMap = condition is Map<String, dynamic> ? condition : null;
  final injury =
      conditionMap?['injury'] is Map<String, dynamic> ? conditionMap!['injury'] as Map<String, dynamic> : null;
  final profile = profileFromPlayer(player);
  // Public career results (wins/losses/titles/defenses) — outcomes of
  // fights, never body characteristics.
  final career = me['career'];
  final careerMap = career is Map<String, dynamic> ? career : null;
  return FighterProfile(
    id: profile.id,
    name: profile.name,
    background: profile.background,
    traits: profile.traits,
    style: profile.style,
    condition: conditionMap != null
        ? conditionFromWire(conditionMap['state'] as String? ?? 'fresh')
        : FighterCondition.fresh,
    injuryDaysLeft: (injury?['days_left'] as num?)?.toInt(),
    coachNote:
        conditionMap != null ? pickLocalized(conditionMap['coach']) : null,
    wins: (careerMap?['wins'] as num?)?.toInt() ?? 0,
    losses: (careerMap?['losses'] as num?)?.toInt() ?? 0,
    isChampion: ((careerMap?['titles'] as num?)?.toInt() ?? 0) > 0,
    titleDefenses: (careerMap?['defenses'] as num?)?.toInt() ?? 0,
    leagueRank: (player['mmr'] as num?)?.toInt(),
    gymId: profile.gymId,
    gymName: profile.gymName,
  );
}

/// player object (from /v1/me or POST /v1/players) → base profile.
/// Career numbers are not part of these payloads yet (backend stage 2+).
FighterProfile profileFromPlayer(Map<String, dynamic> player) {
  final gym = player['gym'];
  return FighterProfile(
    id: '${player['id']}',
    name: player['name'] as String? ?? '',
    background:
        backgroundFromWire(player['background'] as String? ?? '') ?? BackgroundId.street,
    traits: [
      for (final t in player['traits'] as List<dynamic>? ?? [])
        if (t is String && traitFromWire(t) != null) traitFromWire(t)!,
    ],
    style: styleFromWire(player['style'] as String? ?? '') ?? FightStyleId.universal,
    condition: FighterCondition.fresh,
    gymId: gym is Map<String, dynamic> ? '${gym['id']}' : null,
    gymName: gym is Map<String, dynamic> ? gym['name'] as String? : null,
  );
}

// --- Trainings ---------------------------------------------------------------

TrainingCategory trainingCategoryFromWire(String category) =>
    switch (category) {
      'striking' => TrainingCategory.striking,
      'grappling' => TrainingCategory.grappling,
      'wrestling' => TrainingCategory.wrestling,
      'mental' => TrainingCategory.mental,
      _ => TrainingCategory.physical,
    };

TrainingProgram trainingFromWire(Map<String, dynamic> json) {
  final name = json['name'];
  return TrainingProgram(
    id: 'server-${json['id']}',
    serverId: (json['id'] as num).toInt(),
    category: trainingCategoryFromWire(json['category'] as String? ?? 'physical'),
    serverNameRu: name is Map<String, dynamic> ? name['ru'] as String? : null,
    serverNameEn: name is Map<String, dynamic> ? name['en'] as String? : null,
    serverIntensity: json['intensity'] as String?,
  );
}

// --- Tournament --------------------------------------------------------------

TournamentStatus tournamentStatusFromWire(String state) => switch (state) {
      'registration' => TournamentStatus.registrationOpen,
      'running' => TournamentStatus.inProgress,
      'finished' => TournamentStatus.finished,
      // 'locked' and 'upcoming': registration is closed/not open.
      _ => TournamentStatus.locked,
    };

/// Human-readable season label from the backend season number
/// (season = year*12 + monthIndex, 0-based month).
String seasonTitle(int season) {
  final year = season ~/ 12;
  final month = season % 12 + 1;
  return apiLocale == 'ru' ? 'Сезон $month/$year' : 'Season $month/$year';
}

/// The numeric Tactics preset the player picked, back to the qualitative
/// choice for display. Unknown payload → balanced (the UI lets the player
/// re-pick while tactics are not locked).
TournamentTactic? tacticFromWire(Map<String, dynamic>? tactics) {
  if (tactics == null) return null;
  for (final tactic in TournamentTactic.values) {
    final preset = tacticsPreset(tactic);
    var matches = true;
    for (final entry in preset.entries) {
      if ((tactics[entry.key] as num?)?.toDouble() != entry.value) {
        matches = false;
        break;
      }
    }
    if (matches) return tactic;
  }
  return null;
}

BracketMatch bracketMatchFromWire(
  Map<String, dynamic> json, {
  String? myPlayerId,
}) {
  final a = json['a'] as Map<String, dynamic>?;
  final b = json['b'] as Map<String, dynamic>?;
  final winnerId = json['winner_id'] as num?;
  final aId = a?['id'] as num?;
  final bId = b?['id'] as num?;
  String? nameOf(Map<String, dynamic>? ref) =>
      ref == null ? null : (ref['name'] as String? ?? '—');
  final winner = winnerId == null
      ? null
      : winnerId == aId
          ? nameOf(a)
          : nameOf(b);
  return BracketMatch(
    fighterA: nameOf(a) ?? '—',
    fighterB: b == null ? null : nameOf(b),
    winner: winner,
    isMyFight: myPlayerId != null &&
        ('${aId ?? ''}' == myPlayerId || '${bId ?? ''}' == myPlayerId),
    isTitleFight: json['is_title_fight'] == true,
    fightId: json['fight_id'] == null ? null : '${json['fight_id']}',
    bye: json['is_bye'] == true,
  );
}

/// GET /v1/tournament → Tournament. Maps the full detail view (bracket,
/// tactics, champion). No ratings, stats or fatigue ever arrive here —
/// the client only reshapes what the server said.
Tournament tournamentFromWire(
  Map<String, dynamic> json, {
  String? myPlayerId,
}) {
  // Backend season number = year*12 + monthIndex (0-based month).
  final season = (json['season'] as num?)?.toInt() ?? 0;
  final closes = DateTime.tryParse(json['reg_closes_at'] as String? ?? '') ??
      DateTime.now();
  final roundsStart =
      DateTime.tryParse(json['rounds_start_at'] as String? ?? '');
  final registered = json['registered'] == true;
  final status = tournamentStatusFromWire(json['state'] as String? ?? 'upcoming');
  final bracket = (json['bracket'] as List<dynamic>? ?? [])
      .whereType<Map<String, dynamic>>()
      .map((round) => BracketRound(
            number: (round['round'] as num?)?.toInt() ?? 1,
            matches: [
              for (final match in (round['matches'] as List<dynamic>? ?? []))
                if (match is Map<String, dynamic>)
                  bracketMatchFromWire(match, myPlayerId: myPlayerId),
            ],
          ))
      .toList();
  return Tournament(
    id: 'season-$season',
    title: seasonTitle(season),
    // Fight night = first rounds day as stated by the server; fall back to
    // registration close + 5 days while the backend omits it.
    fightNight: roundsStart ?? closes.add(const Duration(days: 5)),
    registrationClosesAt: closes,
    status: status,
    myRegistration: registered
        ? RegistrationState.registered
        : RegistrationState.none,
    participantsCount: (json['participants'] as num?)?.toInt() ?? 0,
    rounds: bracket,
    champion: json['champion'] is Map<String, dynamic>
        ? (json['champion'] as Map<String, dynamic>)['name'] as String?
        : null,
    myTactic: tacticFromWire(json['my_tactics'] as Map<String, dynamic>?),
    tacticLocked: json['tactics_locked'] == true,
  );
}

/// Tournament tactic presets → wire Tactics (packages/engine types.ts).
/// The player picks a qualitative tactic; the preset numbers are the
/// encoding of that choice, never displayed.
Map<String, double> tacticsPreset(TournamentTactic tactic) => switch (tactic) {
      TournamentTactic.balanced => const {
          'td_frequency': 0.15,
          'clinch_frequency': 0.1,
          'pressure': 0.4,
          'sub_hunt': 0.1,
          'defensive': 0.2,
        },
      TournamentTactic.aggressive => const {
          'td_frequency': 0.1,
          'clinch_frequency': 0.1,
          'pressure': 0.75,
          'sub_hunt': 0.1,
          'defensive': 0.05,
        },
      TournamentTactic.defensive => const {
          'td_frequency': 0.1,
          'clinch_frequency': 0.1,
          'pressure': 0.15,
          'sub_hunt': 0.05,
          'defensive': 0.6,
        },
      TournamentTactic.wrestling => const {
          'td_frequency': 0.45,
          'clinch_frequency': 0.35,
          'pressure': 0.4,
          'sub_hunt': 0.1,
          'defensive': 0.1,
        },
    };

/// GET /v1/gyms/by-code/:code → ({gymId, name}).
({String gymId, String name}) gymRefFromCode(Map<String, dynamic> json) => (
      gymId: '${json['gym_id'] ?? ''}',
      name: json['name'] as String? ?? '',
    );

/// Tournament view → hall of fame archive. The backend carries
/// `champions_history` (one entry per season, oldest..newest order as sent);
/// the single `champion` payload is kept as a fallback for older responses.
List<HallOfFameEntry> hallOfFameFromTournament(Map<String, dynamic> json) {
  final history = json['champions_history'];
  if (history is List) {
    return [
      for (final entry in history)
        if (entry is Map<String, dynamic>)
          HallOfFameEntry(
            name: entry['name'] as String? ?? '',
            season: seasonTitle((entry['season_id'] as num?)?.toInt() ?? 0),
            defenses: (entry['defenses'] as num?)?.toInt() ?? 0,
          ),
    ];
  }
  final champion = json['champion'];
  if (champion is! Map<String, dynamic>) return const [];
  final season = (json['season'] as num?)?.toInt() ?? 0;
  return [
    HallOfFameEntry(
      name: champion['name'] as String? ?? '',
      season: seasonTitle(season),
      defenses: (champion['defenses'] as num?)?.toInt() ?? 0,
    ),
  ];
}

// --- Fight -------------------------------------------------------------------

FightAction fightActionFromWire(String action) => switch (action) {
      'JAB' || 'HEAVY_STRIKE' || 'jab' || 'heavy_strike' => FightAction.strike,
      'KNEE' || 'knee' || 'low_kick' => FightAction.kick,
      'TD_ATTEMPT' || 'TD_FROM_CLINCH' || 'td_attempt' || 'td_from_clinch' =>
        FightAction.takedown,
      'SUB_ATTEMPT' || 'SUB_BOTTOM' || 'sub_attempt' || 'sub_bottom' =>
        FightAction.submissionAttempt,
      'clinch_entry' => FightAction.clinch,
      'GNP' || 'gnp' => FightAction.groundAndPound,
      'finish' => FightAction.knockdown,
      _ => FightAction.strike,
    };

FightOutcome fightOutcomeFromWire(String result) => switch (result) {
      'landed' || 'td' || 'clinch' || 'dominance_up' => FightOutcome.landed,
      'td_defended' || 'clinch_denied' || 'blocked' => FightOutcome.blocked,
      'sub' || 'SUB' => FightOutcome.submitted,
      'KO' || 'TKO' => FightOutcome.knockdown,
      _ => FightOutcome.missed,
    };

String fightPositionFromWire(String position) => switch (position) {
      'CLINCH' => 'clinch',
      'GROUND' => 'ground',
      _ => 'standing',
    };

FightEvent fightEventFromWire(Map<String, dynamic> json) => FightEvent(
      tick: (json['tick'] as num?)?.toInt() ?? 0,
      round: (json['round'] as num?)?.toInt() ?? 0,
      actor: (json['actor'] as String?)?.toLowerCase() == 'a' ? 'a' : 'b',
      action: fightActionFromWire(json['action'] as String? ?? ''),
      outcome: fightOutcomeFromWire(json['result'] as String? ?? ''),
      damage: (json['damage'] as num?)?.toInt() ?? 0,
      position: fightPositionFromWire(json['position'] as String? ?? 'STANDUP'),
      // Per-event cumulative vitals (hp_a/hp_b/st_a/st_b at the moment of
      // the event). Unit conversion 0..100 → 0..1 lives in _vitalsFromWire.
      vitalsA: eventVitalsFromWire(json, 'a') ??
          (json['vitals'] is Map<String, dynamic>
              ? FighterVitals.fromJson(
                  (json['vitals'] as Map<String, dynamic>)['a'] as Map<String, dynamic>)
              : null),
      vitalsB: eventVitalsFromWire(json, 'b') ??
          (json['vitals'] is Map<String, dynamic>
              ? FighterVitals.fromJson(
                  (json['vitals'] as Map<String, dynamic>)['b'] as Map<String, dynamic>)
              : null),
    );

/// Wire vitals are uniformly 0..100 (both per-event hp_*/st_* and
/// fights.result hp_*/stamina_*). The bars use 0..1 — this is the single
/// unit-conversion point for the whole wire.
FighterVitals? _vitalsFromWire(Object? hp, Object? stamina) {
  if (hp is! num || stamina is! num) return null;
  return FighterVitals(
    hp: hp.toDouble() / 100,
    stamina: stamina.toDouble() / 100,
  );
}

/// Optional per-event cumulative {hp_a|hp_b, st_a|st_b} (0..100).
FighterVitals? eventVitalsFromWire(Map<String, dynamic> json, String side) =>
    _vitalsFromWire(json['hp_$side'], json['st_$side']);

FightMethod? fightMethodFromWire(String method) => switch (method) {
      'KO' || 'TKO' => FightMethod.ko,
      'SUB' => FightMethod.submission,
      'DEC' => FightMethod.decision,
      _ => null,
    };

FighterVitals? vitalsFromResult(Map<String, dynamic> result, String side) =>
    _vitalsFromWire(result['hp_$side'], result['stamina_$side']);

// --- Gym ---------------------------------------------------------------------

GymSpecialization gymSpecFromWire(String? spec) => switch (spec) {
      'boxing' => GymSpecialization.boxing,
      'wrestling' => GymSpecialization.wrestling,
      'grappling' => GymSpecialization.grappling,
      _ => GymSpecialization.conditioning, // 'ofp'
    };

GymActivity gymActivityFromWire(String activity) => switch (activity) {
      'high' => GymActivity.high,
      'low' => GymActivity.low,
      _ => GymActivity.medium,
    };

GymBonusLevel gymBonusFromWire(Map<String, dynamic> bonus) {
  final level = bonus['level'] ?? bonus['status'];
  return switch (level) {
    'best' => GymBonusLevel.best,
    'partial' => GymBonusLevel.partial,
    _ => GymBonusLevel.none,
  };
}

/// GET /v1/me → Gym members: [{player_id, name, role}] — player_id feeds
/// the sparring partner choice.
Gym gymFromWire(Map<String, dynamic> json, {required String inviteCode}) {
  final members = (json['members'] as List<dynamic>? ?? [])
      .whereType<Map<String, dynamic>>()
      .toList();
  return Gym(
    id: '${json['id']}',
    name: json['name'] as String? ?? '',
    specialization: gymSpecFromWire(json['spec'] as String?),
    members: [
      for (final member in members)
        GymMember(
          id: member['player_id'] == null
              ? 'member-${members.indexOf(member)}'
              : '${member['player_id']}',
          name: member['name'] as String? ?? '',
          isCaptain:
              member['role'] == 'owner' || member['role'] == 'coach',
          trainedToday: true, // Backend GymView has no per-member flag yet.
          recordLine: null,
        ),
    ],
    activity: gymActivityFromWire(json['activity'] as String? ?? 'medium'),
    bonusLevel: gymBonusFromWire(json['bonus'] as Map<String, dynamic>? ?? const {}),
    inviteCode: inviteCode,
    amCaptain: json['your_role'] == 'owner' || json['your_role'] == 'coach',
  );
}

