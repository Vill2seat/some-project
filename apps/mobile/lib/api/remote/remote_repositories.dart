import '../../domain/character.dart';
import '../../domain/character_condition.dart';
import '../../domain/fight.dart';
import '../../domain/gym.dart';
import '../../domain/notification.dart';
import '../../domain/profile.dart';
import '../../domain/sparring.dart';
import '../../domain/tournament.dart';
import '../../domain/training.dart';
import '../api_exception.dart';
import '../fight_feed/fight_feed_data_source.dart';
import '../fight_feed/mock_fight_feed.dart';
import '../http/api_client.dart';
import '../repositories.dart';
import 'mappers.dart';

/// Real dio-backed repository implementations. Every value shown in the UI
/// comes from the server payload; these classes only reshape wire JSON into
/// domain types (docs/tech-stack.md contracts).

/// Default training sent with POST /v1/daily-action/sparring: the backend
/// requires a training_id (not recovery). "Light technique" — see the
/// integration report, may become a player choice later.
const int kSparringDefaultTrainingId = 14;

class RemoteCharacterRepository implements CharacterRepository {
  RemoteCharacterRepository(this._client);

  final ApiClient _client;

  @override
  Future<FighterProfile?> getMe() async {
    final me = await _client.get('/v1/me');
    if (me is! Map<String, dynamic>) return null;
    return profileFromMe(me);
  }

  @override
  Future<FighterProfile> createFighter(CreateFighterRequest request) async {
    final response = await _client.postWithIdempotencyKey(
      '/v1/players',
      data: {
        'name': request.name,
        'background': _backgroundWireKeys[request.background],
        'traits': [for (final trait in request.traits) _traitWireKeys[trait]],
        // Creation budget encoded into the stat keys the engine expects.
        'allocation': allocationFromDirections(request.points),
        'style': _styleWireKeys[request.style],
      },
    );
    final player =
        response is Map<String, dynamic> ? response['player'] : null;
    if (player is! Map<String, dynamic>) {
      throw const ApiException('invalid_response', 'Player missing');
    }
    return profileFromPlayer(player);
  }
}

const _backgroundWireKeys = <BackgroundId, String>{
  BackgroundId.boxing: 'boxing',
  BackgroundId.wrestling: 'wrestling',
  BackgroundId.muayThai: 'muay_thai',
  BackgroundId.bjj: 'bjj',
  BackgroundId.sambo: 'sambo',
  BackgroundId.karate: 'karate',
  BackgroundId.street: 'street',
};

const _traitWireKeys = <TraitId, String>{
  TraitId.longArms: 'long_arms',
  TraitId.ironJaw: 'iron_chin',
  TraitId.heavyHands: 'heavy_hand',
  TraitId.engine: 'engine',
  TraitId.fastLegs: 'fast_legs',
  TraitId.wrestlingBase: 'wrestling_base',
  TraitId.flexibility: 'flexibility',
  TraitId.iceVeins: 'composure',
};

const _styleWireKeys = <FightStyleId, String>{
  FightStyleId.striker: 'striker',
  FightStyleId.wrestler: 'wrestler',
  FightStyleId.universal: 'balanced',
};

class RemoteTrainingRepository implements TrainingRepository {
  RemoteTrainingRepository(this._client);

  final ApiClient _client;

  @override
  Future<List<TrainingProgram>> getTrainings() async {
    final response = await _client.get('/v1/trainings');
    final list = response is Map<String, dynamic>
        ? response['trainings'] as List<dynamic>? ?? []
        : const <dynamic>[];
    return [
      for (final item in list)
        if (item is Map<String, dynamic>) trainingFromWire(item),
    ];
  }

  @override
  Future<TrainingResult> submitTraining(
    String trainingId,
    TrainingPlace place,
  ) async {
    final serverId = int.tryParse(trainingId.replaceFirst('server-', ''));
    if (serverId == null) {
      throw const ApiException('invalid_training', 'Unknown training');
    }
    final response = await _client.postWithIdempotencyKey(
      '/v1/daily-action',
      data: {'training_id': serverId, 'place': place.name},
    );
    final result = _dailyActionResult(response);
    return TrainingResult(
      coachNote: result.coachNote,
      condition: result.condition,
      injuryDays: result.injuryDays,
      injuryNote: result.injuryNote,
    );
  }
}

class RemoteSparringRepository implements SparringRepository {
  RemoteSparringRepository(this._client);

  final ApiClient _client;

  @override
  Future<List<SparringPartner>> getPartners() async {
    // Gym partners come from GET /v1/gyms/:id (members: [{player_id, name}]).
    // The view carries no skill data, so every partner is described
    // qualitatively as an even match — the body keeps the score (§1.2).
    final partners = <SparringPartner>[];
    try {
      final me = await _client.get('/v1/me');
      final player =
          me is Map<String, dynamic> ? me['player'] : null;
      final gymRef =
          player is Map<String, dynamic> ? player['gym'] : null;
      if (gymRef is Map<String, dynamic>) {
        final view = await _client.get('/v1/gyms/${gymRef['id']}');
        final List<dynamic> members = view is Map<String, dynamic>
            ? (view['members'] as List<dynamic>? ?? const <dynamic>[])
            : const <dynamic>[];
        final myId = player is Map<String, dynamic> ? '${player['id']}' : '';
        for (final member in members) {
          if (member is! Map<String, dynamic>) continue;
          final playerId = '${member['player_id'] ?? ''}';
          if (playerId.isEmpty || playerId == myId) continue;
          partners.add(SparringPartner(
            id: 'gym-$playerId',
            name: member['name'] as String? ?? '',
            level: PartnerLevel.even,
            fromGym: true,
          ));
        }
      }
    } on ApiException {
      // A failed gym lookup leaves the system pick available.
    }
    partners.add(const SparringPartner(
      id: 'system',
      name: 'System pick',
      level: PartnerLevel.even,
      fromGym: false,
    ));
    return partners;
  }

  @override
  Future<SparringResult> submitSparring(String partnerId) async {
    final isGymPartner = partnerId.startsWith('gym-');
    final response = await _client.postWithIdempotencyKey(
      '/v1/daily-action/sparring',
      data: {
        'training_id': kSparringDefaultTrainingId,
        if (isGymPartner)
          'partner_player_id': int.tryParse(partnerId.replaceFirst('gym-', '')),
      },
    );
    final result = _dailyActionResult(response);
    return SparringResult(
      coachNote: result.coachNote,
      condition: result.condition,
      injuryDays: result.injuryDays,
      injuryNote: result.injuryNote,
    );
  }
}

/// Shared shape of POST /v1/daily-action and .../sparring responses:
/// {result, coach, body_state, injury, partner, actions_today}. The real
/// backend communicates the cooldown as 429 + retry_after only — no
/// client-side cooldown is started from a success response.
({String coachNote, FighterCondition condition, int? injuryDays, String? injuryNote})
    _dailyActionResult(dynamic response) {
  if (response is! Map<String, dynamic>) {
    throw const ApiException('invalid_response', 'Unexpected action result');
  }
  final injury = response['injury'];
  final injuryMap = injury is Map<String, dynamic> ? injury : null;
  return (
    coachNote: pickLocalized(response['coach']),
    condition: conditionFromWire(response['body_state'] as String? ?? 'fresh'),
    injuryDays: (injuryMap?['days_left'] as num?)?.toInt(),
    injuryNote:
        injuryMap == null ? null : pickLocalized(injuryMap['description']),
  );
}

class RemoteGymRepository implements GymRepository {
  RemoteGymRepository(this._client);

  final ApiClient _client;

  @override
  Future<Gym?> getMyGym() async {
    final me = await _client.get('/v1/me');
    final player =
        me is Map<String, dynamic> ? me['player'] as Map<String, dynamic>? : null;
    final gymRef = player?['gym'];
    if (gymRef is! Map<String, dynamic>) return null;
    return _fetchGym('${gymRef['id']}');
  }

  Future<Gym> _fetchGym(String id) async {
    final view = await _client.get('/v1/gyms/$id');
    if (view is! Map<String, dynamic>) {
      throw const ApiException('invalid_response', 'Gym view missing');
    }
    // Owners read their invite code straight from the view (no side
    // effect). POST /v1/gyms/:id/invites is an explicit regeneration and
    // only used while the backend does not embed invite_code yet.
    var inviteCode = view['invite_code'] as String? ?? '';
    if (inviteCode.isEmpty) {
      final role = view['your_role'];
      if (role == 'owner' || role == 'coach') {
        try {
          final invite = await _client.post('/v1/gyms/$id/invites');
          if (invite is Map<String, dynamic>) {
            inviteCode = invite['code'] as String? ?? '';
          }
        } on ApiException {
          // Invite generation is best-effort; the screen hides an empty code.
        }
      }
    }
    return gymFromWire(view, inviteCode: inviteCode);
  }

  @override
  Future<Gym> createGym(String name, GymSpecialization spec) async {
    final response = await _client.post(
      '/v1/gyms',
      data: {
        'name': name,
        'spec': switch (spec) {
          GymSpecialization.boxing => 'boxing',
          GymSpecialization.wrestling => 'wrestling',
          GymSpecialization.grappling => 'grappling',
          GymSpecialization.conditioning => 'ofp',
        },
      },
    );
    final gym = response is Map<String, dynamic> ? response['gym'] : null;
    if (gym is! Map<String, dynamic>) {
      throw const ApiException('invalid_response', 'Gym missing');
    }
    return _fetchGym('${gym['gymId'] ?? gym['id']}');
  }

  @override
  Future<Gym> joinByInvite(String inviteCode) async {
    // The join endpoint is keyed by gym id; the invite code is resolved
    // first (GET /v1/gyms/by-code/:code → {gym_id, name}) and then sent in
    // the body of POST /v1/gyms/:id/join {invite_code}.
    final resolved = await _client.get('/v1/gyms/by-code/$inviteCode');
    if (resolved is! Map<String, dynamic>) {
      throw const ApiException('invite_gym_unknown', 'Unknown invite code');
    }
    final gymRef = gymRefFromCode(resolved);
    if (gymRef.gymId.isEmpty) {
      throw const ApiException('invite_gym_unknown', 'Unknown invite code');
    }
    await _client.post('/v1/gyms/${gymRef.gymId}/join', data: {
      'invite_code': inviteCode,
    });
    return _fetchGym(gymRef.gymId);
  }

  @override
  Future<void> leaveGym() async {
    final me = await _client.get('/v1/me');
    final player =
        me is Map<String, dynamic> ? me['player'] as Map<String, dynamic>? : null;
    final gymRef = player?['gym'];
    if (gymRef is! Map<String, dynamic>) return;
    await _client.post('/v1/gyms/${gymRef['id']}/leave');
  }

  @override
  Future<List<GymLeaderboardEntry>> getLeaderboard() async {
    final response = await _client.get('/v1/gyms/leaderboard');
    final list = response is Map<String, dynamic>
        ? response['gyms'] as List<dynamic>? ?? []
        : const <dynamic>[];
    return [
      for (var i = 0; i < list.length; i++)
        if (list[i] is Map<String, dynamic>)
          GymLeaderboardEntry(
            position: i + 1,
            name: list[i]['name'] as String? ?? '',
            specialization:
                gymSpecFromWire(list[i]['spec'] as String?),
            memberCount: (list[i]['members'] as num?)?.toInt() ?? 0,
          ),
    ];
  }
}

class RemoteTournamentRepository implements TournamentRepository {
  RemoteTournamentRepository(this._client);

  final ApiClient _client;

  @override
  Future<Tournament> getCurrent() async {
    final results = await Future.wait<dynamic>([
      _client.get('/v1/tournament'),
      _client.get('/v1/me'),
    ]);
    final view = results[0];
    final me = results[1];
    final playerId = me is Map<String, dynamic> && me['player'] is Map<String, dynamic>
        ? '${(me['player'] as Map<String, dynamic>)['id']}'
        : null;
    if (view is! Map<String, dynamic>) {
      throw const ApiException('invalid_response', 'Tournament view missing');
    }
    return tournamentFromWire(view, myPlayerId: playerId);
  }

  @override
  Future<Tournament> register() async {
    await _client.post('/v1/tournament/register');
    return getCurrent();
  }

  @override
  Future<Tournament> setTactic(TournamentTactic tactic) async {
    await _client.put(
      '/v1/tournament/tactics',
      data: {'tactics': tacticsPreset(tactic)},
    );
    return getCurrent();
  }
}

class RemoteFightRepository implements FightRepository {
  RemoteFightRepository(this._client);

  final ApiClient _client;

  @override
  Future<FightDetails> getFight(String id) async {
    final results = await Future.wait<dynamic>([
      _client.get('/v1/fights/$id'),
      _client.get('/v1/fights/$id/log'),
    ]);
    final fight = results[0];
    if (fight is! Map<String, dynamic>) {
      throw const ApiException('no_fight', 'Fight not found');
    }
    final result =
        fight['result'] is Map<String, dynamic> ? fight['result'] as Map<String, dynamic> : null;
    final log = results[1];
    final events = log is Map<String, dynamic>
        ? log['events'] as List<dynamic>? ?? []
        : const <dynamic>[];

    return FightDetails(
      id: '${fight['id']}',
      fighterA: _fighterRef(fight['fighter_a'], side: 'a'),
      fighterB: _fighterRef(fight['fighter_b'], side: 'b'),
      // The engine MVP plans 3 rounds; the fight payload does not carry it.
      roundsPlanned: 3,
      log: [
        for (final event in events)
          if (event is Map<String, dynamic>) fightEventFromWire(event),
      ],
      // Public fight numbers aggregated from the server log for display.
      stats: _statsFromLog(events),
      finalVitalsA: result == null ? null : vitalsFromResult(result, 'a'),
      finalVitalsB: result == null ? null : vitalsFromResult(result, 'b'),
      winner: _winnerFromResult(result),
      method: result == null ? null : fightMethodFromWire(result['method'] as String? ?? ''),
      broadcastStartedAt: DateTime.tryParse(fight['simulated_at'] as String? ?? ''),
    );
  }

  FightFighterRef _fighterRef(dynamic ref, {required String side}) {
    final map = ref is Map<String, dynamic> ? ref : const <String, dynamic>{};
    return FightFighterRef(
      side: side,
      name: map['name'] as String? ?? '—',
    );
  }

  String? _winnerFromResult(Map<String, dynamic>? result) {
    if (result == null) return null;
    return switch (result['winner']) {
      'A' => 'a',
      'B' => 'b',
      _ => null, // 'DRAW' and anything else
    };
  }

  /// Presentation-level tally of the public event log (strikes landed,
  /// takedowns, knockdowns). No hidden characteristics involved.
  FightStats _statsFromLog(List<dynamic> events) {
    var strikesA = 0, strikesB = 0;
    var takedownsA = 0, takedownsB = 0;
    var knockdownsA = 0, knockdownsB = 0;
    for (final event in events) {
      if (event is! Map<String, dynamic>) continue;
      final actorA = (event['actor'] as String?)?.toLowerCase() == 'a';
      final outcome = event['result'] as String? ?? '';
      final landed = outcome == 'landed';
      if (landed && (event['action'] == 'JAB' || event['action'] == 'HEAVY_STRIKE' || event['action'] == 'KNEE')) {
        actorA ? strikesA++ : strikesB++;
      }
      if (outcome == 'td') actorA ? takedownsA++ : takedownsB++;
      if (outcome == 'KO' || outcome == 'TKO' || outcome == 'stayed_down') {
        actorA ? knockdownsA++ : knockdownsB++;
      }
    }
    return FightStats(
      strikesA: strikesA,
      strikesB: strikesB,
      takedownsA: takedownsA,
      takedownsB: takedownsB,
      knockdownsA: knockdownsA,
      knockdownsB: knockdownsB,
      // Control time is not part of the engine log yet.
      controlSecondsA: 0,
      controlSecondsB: 0,
    );
  }

  @override
  FightFeedDataSource createFeed(FightDetails details) {
    // The live source is created by the fight screen (it needs the auth
    // token); replay pacing stays local over the same log.
    return MockFightFeedDataSource(details);
  }
}

class RemoteLeaderboardRepository implements LeaderboardRepository {
  RemoteLeaderboardRepository(this._client);

  final ApiClient _client;

  @override
  Future<List<LeaderboardEntry>> getLeaderboard(LeaderboardType type) async {
    // Only the ELO board exists on the backend today (stage 2 adds wins).
    final response = await _client.get('/v1/leaderboards', query: {'type': 'elo'});
    final rows = response is Map<String, dynamic>
        ? response['rows'] as List<dynamic>? ?? []
        : const <dynamic>[];
    return [
      for (var i = 0; i < rows.length; i++)
        if (rows[i] is Map<String, dynamic>)
          LeaderboardEntry(
            position: (rows[i]['position'] as num?)?.toInt() ?? i + 1,
            name: rows[i]['name'] as String? ?? '',
            score: (rows[i]['score'] as num?)?.toInt() ?? 0,
          ),
    ];
  }

  @override
  Future<List<HallOfFameEntry>> getHallOfFame() async {
    // The hall of fame is built from the tournament view's champions
    // history — server-stated results, not client guesses.
    final view = await _client.get('/v1/tournament');
    if (view is! Map<String, dynamic>) return const [];
    return hallOfFameFromTournament(view);
  }

  @override
  Future<ProfileSummary> getProfileSummary() async {
    final me = await _client.get('/v1/me');
    final player =
        me is Map<String, dynamic> ? me['player'] as Map<String, dynamic>? : null;
    // Public career results from GET /v1/me {career: {wins, losses, titles,
    // defenses}} — outcomes of fights, not body characteristics.
    final career = me is Map<String, dynamic> ? me['career'] : null;
    final careerMap = career is Map<String, dynamic> ? career : null;
    final titles = (careerMap?['titles'] as num?)?.toInt() ?? 0;
    return ProfileSummary(
      name: player?['name'] as String? ?? '',
      wins: (careerMap?['wins'] as num?)?.toInt() ?? 0,
      losses: (careerMap?['losses'] as num?)?.toInt() ?? 0,
      titles: titles,
      history: const [],
      isChampion: titles > 0,
      titleDefenses: (careerMap?['defenses'] as num?)?.toInt() ?? 0,
      leagueRank: (player?['mmr'] as num?)?.toInt() ?? 0,
    );
  }
}

class RemoteNotificationsRepository implements NotificationsRepository {
  RemoteNotificationsRepository(this._client);

  final ApiClient _client;

  @override
  Future<List<PlayerNotification>> getNotifications() async {
    final response = await _client.get('/v1/notifications');
    final list = response is Map<String, dynamic>
        ? response['notifications'] as List<dynamic>? ?? []
        : const <dynamic>[];
    return [
      for (final item in list)
        if (item is Map<String, dynamic>)
          PlayerNotification(
            id: '${item['id']}',
            type: item['type'] as String? ?? '',
            payload: item['payload'] is Map<String, dynamic>
                ? item['payload'] as Map<String, dynamic>
                : const {},
            read: item['read'] == true,
            createdAt:
                DateTime.tryParse(item['created_at'] as String? ?? '') ??
                    DateTime.now(),
          ),
    ];
  }

  @override
  Future<void> markAllRead() => _client.post('/v1/notifications/read');
}
