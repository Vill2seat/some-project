import 'dart:math';

import '../api_exception.dart';
import '../repositories.dart';
import 'mock_game_state.dart';
import '../../domain/character.dart';
import '../../domain/character_condition.dart';
import '../../domain/fight.dart';
import '../../domain/gym.dart';
import '../../domain/notification.dart';
import '../../domain/profile.dart';
import '../../domain/sparring.dart';
import '../../domain/tournament.dart';
import '../../domain/training.dart';
import '../fight_feed/fight_feed_data_source.dart';
import '../fight_feed/mock_fight_feed.dart';

/// Mock implementations of the repository contracts.
///
/// They stand in for the backend: same types, same qualitative payloads,
/// small artificial latency. No game logic lives in the client — everything
/// returned here is "what the server would have said".

/// Small artificial latency so loading states are exercised.
class MockLatency {
  MockLatency._();

  static const Duration short = Duration(milliseconds: 350);
  static const Duration medium = Duration(milliseconds: 600);

  static Future<void> pause([Duration? duration]) =>
      Future<void>.delayed(duration ?? short);
}

class MockCharacterRepository implements CharacterRepository {
  MockCharacterRepository(this._state);

  final MockGameState _state;

  @override
  Future<FighterProfile?> getMe() async {
    await MockLatency.pause();
    return _state.profile;
  }

  @override
  Future<FighterProfile> createFighter(CreateFighterRequest request) async {
    await MockLatency.pause(MockLatency.medium);
    final profile = FighterProfile(
      id: 'player-1',
      name: request.name,
      background: request.background,
      traits: request.traits,
      style: request.style,
      condition: FighterCondition.fresh,
      coachNote: MockServer.text(
        'Welcome to the league. Twenty years old and hungry — let us see what you have.',
        'Добро пожаловать в лигу. Двадцать лет и голодный — посмотрим, на что ты способен.',
      ),
      wins: 0,
      losses: 0,
      leagueRank: null,
    );
    _state.profile = profile;
    return profile;
  }
}

class MockTrainingRepository implements TrainingRepository {
  MockTrainingRepository(this._state);

  final MockGameState _state;
  final Random _random = Random();

  @override
  Future<List<TrainingProgram>> getTrainings() async {
    await MockLatency.pause();
    return _trainingTree;
  }

  @override
  Future<TrainingResult> submitTraining(
    String trainingId,
    TrainingPlace place,
  ) async {
    await MockLatency.pause(MockLatency.medium);
    final now = _state.now();
    final cooldown = _state.cooldownUntil;
    if (cooldown != null && cooldown.isAfter(now)) {
      throw const ApiException('cooldown');
    }
    _state.cooldownUntil = now.add(const Duration(seconds: 60));

    // The "server" rolls the new qualitative condition and possibly an injury.
    final current = _state.profile?.condition ?? FighterCondition.fresh;
    final injured = current == FighterCondition.injured;
    if (injured) {
      throw const ApiException('injured', 'Body is not ready');
    }
    final heavyDay = _random.nextDouble() < 0.3;
    final next = switch (current) {
      FighterCondition.fresh => heavyDay
          ? FighterCondition.tired
          : FighterCondition.fresh,
      FighterCondition.tired => heavyDay
          ? FighterCondition.exhausted
          : FighterCondition.tired,
      _ => FighterCondition.exhausted,
    };
    final injuryRoll = current == FighterCondition.exhausted
        ? _random.nextDouble() < 0.5
        : _random.nextDouble() < 0.05;

    final profile = _state.profile;
    if (profile != null) {
      _state.profile = profile.copyWith(
        condition: injuryRoll ? FighterCondition.injured : next,
        injuryDaysLeft: injuryRoll ? 2 + _random.nextInt(3) : null,
        coachNote: injuryRoll
            ? _state.coachNoteFor(next, injury: true)
            : _state.progressNote(),
      );
    }
    return TrainingResult(
      coachNote: _state.profile?.coachNote ?? _state.progressNote(),
      condition: injuryRoll ? FighterCondition.injured : next,
      cooldownSeconds: 60,
      injuryDays: injuryRoll ? 2 + _random.nextInt(3) : null,
      injuryNote: injuryRoll ? _state.coachNoteFor(next, injury: true) : null,
    );
  }
}

/// The training tree: ~15 programs, grouped, some gym-only.
/// Ids match the localization keys (trainingXxx).
final List<TrainingProgram> _trainingTree = [
  // Striking.
  const TrainingProgram(id: 'boxingBasics', category: TrainingCategory.striking, gymOnly: false),
  const TrainingProgram(
    id: 'boxingCombos',
    category: TrainingCategory.striking,
    gymOnly: true,
    requires: ['boxingBasics'],
  ),
  const TrainingProgram(id: 'kickWork', category: TrainingCategory.striking, gymOnly: false),
  const TrainingProgram(
    id: 'clinchStriking',
    category: TrainingCategory.striking,
    gymOnly: true,
    requires: ['kickWork'],
  ),
  const TrainingProgram(
    id: 'footwork',
    category: TrainingCategory.striking,
    gymOnly: false,
    requires: ['boxingBasics'],
  ),
  // Grappling.
  const TrainingProgram(id: 'submissions', category: TrainingCategory.grappling, gymOnly: true),
  const TrainingProgram(
    id: 'groundDefense',
    category: TrainingCategory.grappling,
    gymOnly: true,
    requires: ['submissions'],
  ),
  const TrainingProgram(id: 'topGame', category: TrainingCategory.grappling, gymOnly: true),
  // Wrestling.
  const TrainingProgram(id: 'takedownEntries', category: TrainingCategory.wrestling, gymOnly: true),
  const TrainingProgram(
    id: 'takedownDefense',
    category: TrainingCategory.wrestling,
    gymOnly: false,
    requires: ['takedownEntries'],
  ),
  // Physical.
  const TrainingProgram(id: 'cardioBase', category: TrainingCategory.physical, gymOnly: false),
  const TrainingProgram(id: 'strengthWork', category: TrainingCategory.physical, gymOnly: true),
  const TrainingProgram(
    id: 'explosivePower',
    category: TrainingCategory.physical,
    gymOnly: true,
    requires: ['strengthWork'],
  ),
  // Mental.
  const TrainingProgram(id: 'fightIq', category: TrainingCategory.mental, gymOnly: false),
  const TrainingProgram(
    id: 'sparringDrills',
    category: TrainingCategory.mental,
    gymOnly: true,
    requires: ['boxingBasics', 'takedownEntries'],
  ),
];

class MockSparringRepository implements SparringRepository {
  MockSparringRepository(this._state);

  final MockGameState _state;
  final Random _random = Random();

  @override
  Future<List<SparringPartner>> getPartners() async {
    await MockLatency.pause();
    final gymMembers = _state.gym?.members ?? const <GymMember>[];
    final partners = <SparringPartner>[
      for (final member in gymMembers.where((m) => !m.isCaptain))
        SparringPartner(
          id: 'gym-${member.id}',
          name: member.name,
          level: PartnerLevel.values[_random.nextInt(PartnerLevel.values.length)],
          fromGym: true,
          recordLine: member.recordLine,
        ),
      SparringPartner(
        id: 'system-1',
        name: MockServer.text('System pick', 'Подбор системы'),
        level: PartnerLevel.even,
        fromGym: false,
      ),
    ];
    return partners;
  }

  @override
  Future<SparringResult> submitSparring(String partnerId) async {
    await MockLatency.pause(MockLatency.medium);
    final now = _state.now();
    final cooldown = _state.cooldownUntil;
    if (cooldown != null && cooldown.isAfter(now)) {
      throw const ApiException('cooldown');
    }
    if (_state.profile?.condition == FighterCondition.injured) {
      throw const ApiException('injured', 'Body is not ready');
    }
    _state.cooldownUntil = now.add(const Duration(seconds: 60));

    final current = _state.profile?.condition ?? FighterCondition.fresh;
    final next = switch (current) {
      FighterCondition.fresh => FighterCondition.tired,
      FighterCondition.tired => FighterCondition.exhausted,
      _ => FighterCondition.exhausted,
    };
    // Sparring is riskier (docs/vision.md §1.3).
    final injuryRoll = _random.nextDouble() < 0.18;

    final profile = _state.profile;
    if (profile != null) {
      _state.profile = profile.copyWith(
        condition: injuryRoll ? FighterCondition.injured : next,
        injuryDaysLeft: injuryRoll ? 2 + _random.nextInt(3) : null,
        coachNote: injuryRoll
            ? _state.coachNoteFor(next, injury: true)
            : _state.progressNote(),
      );
    }
    return SparringResult(
      coachNote: _state.profile?.coachNote ?? _state.progressNote(),
      condition: injuryRoll ? FighterCondition.injured : next,
      cooldownSeconds: 60,
      injuryDays: injuryRoll ? 2 + _random.nextInt(3) : null,
      injuryNote: injuryRoll ? _state.coachNoteFor(next, injury: true) : null,
    );
  }
}

class MockGymRepository implements GymRepository {
  MockGymRepository(this._state);

  final MockGameState _state;
  final Random _random = Random();

  @override
  Future<Gym?> getMyGym() async {
    await MockLatency.pause();
    return _state.gym;
  }

  @override
  Future<Gym> createGym(String name, GymSpecialization spec) async {
    await MockLatency.pause(MockLatency.medium);
    final gym = Gym(
      id: 'gym-1',
      name: name,
      specialization: spec,
      members: [
        GymMember(
          id: 'me',
          name: _state.profile?.name ?? 'You',
          isCaptain: true,
          trainedToday: true,
          recordLine: '0–0',
        ),
      ],
      activity: GymActivity.low,
      bonusLevel: GymBonusLevel.none,
      inviteCode: 'MMA-${_random.nextInt(9000) + 1000}',
      amCaptain: true,
    );
    _state.setGym(gym);
    _state.profile = _state.profile?.copyWith(gymId: gym.id, gymName: gym.name);
    return gym;
  }

  @override
  Future<Gym> joinByInvite(String inviteCode) async {
    await MockLatency.pause(MockLatency.medium);
    final gym = Gym(
      id: 'gym-joined',
      name: 'Iron House',
      specialization: GymSpecialization.boxing,
      members: [
        const GymMember(
          id: 'captain',
          name: 'Viktor',
          isCaptain: true,
          trainedToday: true,
          recordLine: '4–1',
        ),
        GymMember(
          id: 'me',
          name: _state.profile?.name ?? 'You',
          isCaptain: false,
          trainedToday: true,
          recordLine: '0–0',
        ),
        const GymMember(
          id: 'm3',
          name: 'Anton',
          isCaptain: false,
          trainedToday: false,
          recordLine: '2–2',
        ),
      ],
      activity: GymActivity.medium,
      bonusLevel: GymBonusLevel.partial,
      inviteCode: inviteCode.toUpperCase(),
      amCaptain: false,
    );
    _state.setGym(gym);
    _state.profile = _state.profile?.copyWith(gymId: gym.id, gymName: gym.name);
    return gym;
  }

  @override
  Future<void> leaveGym() async {
    await MockLatency.pause();
    _state.setGym(null);
    _state.profile =
        _state.profile?.copyWith(gymId: null, gymName: null);
  }

  @override
  Future<List<GymLeaderboardEntry>> getLeaderboard() async {
    await MockLatency.pause();
    return [
      const GymLeaderboardEntry(
        position: 1,
        name: 'Iron House',
        specialization: GymSpecialization.boxing,
        memberCount: 14,
      ),
      const GymLeaderboardEntry(
        position: 2,
        name: 'Sambo Dome',
        specialization: GymSpecialization.wrestling,
        memberCount: 11,
      ),
      if (_state.gym != null)
        GymLeaderboardEntry(
          position: 3,
          name: _state.gym!.name,
          specialization: _state.gym!.specialization,
          memberCount: _state.gym!.members.length,
          isMine: true,
        ),
    ];
  }
}

class MockTournamentRepository implements TournamentRepository {
  MockTournamentRepository(this._state);

  final MockGameState _state;

  @override
  Future<Tournament> getCurrent() async {
    await MockLatency.pause();
    _state.refreshTournament();
    return _state.tournament;
  }

  @override
  Future<Tournament> register() async {
    await MockLatency.pause(MockLatency.medium);
    if (_state.tournament.status != TournamentStatus.registrationOpen) {
      throw const ApiException('registration_closed');
    }
    _state.register();
    return _state.tournament;
  }

  @override
  Future<Tournament> setTactic(TournamentTactic tactic) async {
    await MockLatency.pause(MockLatency.medium);
    if (!_state.registered) {
      throw const ApiException('not_registered');
    }
    _state.setTactic(tactic);
    return _state.tournament;
  }
}

class MockFightRepository implements FightRepository {
  MockFightRepository(this._state);

  final MockGameState _state;

  @override
  Future<FightDetails> getFight(String id) async {
    await MockLatency.pause();
    return _state.getOrGenerateFight(id, isMine: true);
  }

  @override
  FightFeedDataSource createFeed(FightDetails details) {
    // MVP: replay pacing is done locally from the same log; during a live
    // broadcast the WSS source replaces this (see WssFightFeedDataSource).
    return MockFightFeedDataSource(details);
  }
}

class MockLeaderboardRepository implements LeaderboardRepository {
  MockLeaderboardRepository(this._state);

  final MockGameState _state;

  @override
  Future<List<LeaderboardEntry>> getLeaderboard(LeaderboardType type) async {
    await MockLatency.pause();
    final names = List.of(MockGameState.gymMemberNames);
    final entries = <LeaderboardEntry>[];
    for (var i = 0; i < names.length; i++) {
      entries.add(
        LeaderboardEntry(
          position: i + 1,
          name: names[i],
          score: switch (type) {
            LeaderboardType.elo => 2200 - i * 60,
            LeaderboardType.wins => 30 - i * 2,
            LeaderboardType.champions => max(0, 4 - i),
          },
        ),
      );
    }
    final me = _state.profile;
    if (me != null && me.wins > 0) {
      entries.add(
        LeaderboardEntry(
          position: entries.length + 1,
          name: me.name,
          score: switch (type) {
            LeaderboardType.elo => 1500 + me.wins * 20,
            LeaderboardType.wins => me.wins,
            LeaderboardType.champions => me.isChampion ? 1 : 0,
          },
          isMe: true,
        ),
      );
      entries.sort((a, b) => b.score.compareTo(a.score));
      return [
        for (var i = 0; i < entries.length; i++)
          LeaderboardEntry(
            position: i + 1,
            name: entries[i].name,
            score: entries[i].score,
            isMe: entries[i].isMe,
          ),
      ];
    }
    return entries;
  }

  @override
  Future<List<HallOfFameEntry>> getHallOfFame() async {
    await MockLatency.pause();
    return [
      const HallOfFameEntry(name: 'Artur Volkov', season: 'Season 1', defenses: 0),
    ];
  }

  @override
  Future<ProfileSummary> getProfileSummary() async {
    await MockLatency.pause();
    final me = _state.profile;
    return ProfileSummary(
      name: me?.name ?? '',
      wins: me?.wins ?? 0,
      losses: me?.losses ?? 0,
      history: [
        if (_state.lastFightId.isNotEmpty)
          FightSummary(
            id: _state.lastFightId,
            opponent: 'Marco Rossi',
            won: true,
            method: FightMethod.decision,
            date: _state.now().subtract(const Duration(days: 1)),
            round: 3,
          ),
      ],
      isChampion: me?.isChampion ?? false,
      titleDefenses: me?.titleDefenses ?? 0,
      leagueRank: me?.leagueRank ?? 0,
    );
  }
}

/// Functional notifications only (§1.2): what the "server" sent, mark read.
class MockNotificationsRepository implements NotificationsRepository {
  MockNotificationsRepository(this._state);

  final MockGameState _state;
  bool _read = false;

  @override
  Future<List<PlayerNotification>> getNotifications() async {
    await MockLatency.pause();
    final fightId = _state.lastFightId;
    return [
      if (fightId.isNotEmpty)
        PlayerNotification(
          id: 'n-fight',
          type: 'fight_result',
          payload: {'fight_id': fightId},
          read: _read,
          createdAt: _state.now().subtract(const Duration(hours: 1)),
        ),
    ];
  }

  @override
  Future<void> markAllRead() async {
    await MockLatency.pause();
    _read = true;
  }
}
