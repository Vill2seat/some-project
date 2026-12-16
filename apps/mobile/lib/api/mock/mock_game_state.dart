import 'dart:math';

import '../../domain/character.dart';
import '../../domain/character_condition.dart';
import '../../domain/fight.dart';
import '../../domain/gym.dart';
import '../../domain/tournament.dart';

/// Bilingual resolver for mock "server" wording. The real server maps its
/// numbers into the player's language; the mock does the same through this
/// resolver, set once at startup from the app locale.
typedef MockTextResolver = String Function(String en, String ru);

/// Static holder for the mock server's locale-aware wording.
class MockServer {
  MockServer._();

  static MockTextResolver text = (en, ru) => en;
}

/// In-memory state shared by all mock repositories, standing in for the
/// backend. Holds plausible, philosophy-compliant payloads only.
class MockGameState {
  MockGameState({DateTime Function()? now}) : _now = now ?? DateTime.now {
    _tournament = _buildTournament(_now());
  }

  final DateTime Function() _now;
  final Random _random = Random();

  FighterProfile? profile;
  DateTime? cooldownUntil;
  Gym? gym;
  late Tournament _tournament;
  final Map<String, FightDetails> _fights = {};
  String _lastFightId = '';

  Tournament get tournament => _tournament;
  String get lastFightId => _lastFightId;
  DateTime now() => _now();

  void setGym(Gym? value) => gym = value;

  // ---------------------------------------------------------------------------
  // Tournament lifecycle, mirroring docs/vision.md §1.3 (one round per day).
  // ---------------------------------------------------------------------------

  Tournament _buildTournament(DateTime now) {
    final month = DateTime(now.year, now.month);
    final fightNight = DateTime(now.year, now.month, 25, 19);
    final closes = DateTime(now.year, now.month, 20, 23, 59);
    final day = now.day;

    final TournamentStatus status;
    if (day <= 20) {
      status = TournamentStatus.registrationOpen;
    } else if (day <= 24) {
      status = TournamentStatus.bracketGenerated;
    } else if (day <= 28) {
      status = TournamentStatus.inProgress;
    } else {
      status = TournamentStatus.finished;
    }

    final roundsDone = status == TournamentStatus.inProgress
        ? min(day - 24, 4)
        : status == TournamentStatus.finished
            ? 4
            : 0;

    final myRegistration = day > 20 && !_registered
        ? RegistrationState.missedWindow
        : _registered
            ? RegistrationState.registered
            : RegistrationState.none;

    return Tournament(
      id: 't-${month.month}-${month.year}',
      title: MockServer.text('MMA League ${month.month}/${month.year}',
          'ММА Лига ${month.month}/${month.year}'),
      fightNight: fightNight,
      registrationClosesAt: closes,
      status: status,
      myRegistration: myRegistration,
      participantsCount: status == TournamentStatus.registrationOpen
          ? 90 + month.month % 20
          : 128,
      rounds: _buildBracket(roundsDone),
      champion: status == TournamentStatus.finished ? _botNames.first : null,
      myTactic: _myTactic,
      tacticLocked: _myTactic != null,
      isTitleFight: false,
    );
  }

  bool _registered = false;
  TournamentTactic? _myTactic;

  void register() {
    _registered = true;
    _tournament = _buildTournament(_now());
  }

  void setTactic(TournamentTactic tactic) {
    _myTactic = tactic;
  }

  TournamentTactic? get myTactic => _myTactic;

  bool get registered => _registered;

  /// Round-robin pairings of bot names into a 16-slot bracket.
  List<BracketRound> _buildBracket(int roundsDone) {
    final names = List.of(_botNames)..shuffle(_random);
    if (profile != null) {
      names[0] = profile!.name;
    }
    var fighters = names.take(16).toList();

    final rounds = <BracketRound>[];
    for (var round = 1; round <= 4; round++) {
      final matches = <BracketMatch>[];
      for (var i = 0; i < fighters.length; i += 2) {
        final a = fighters[i];
        final b = i + 1 < fighters.length ? fighters[i + 1] : null;
        final isMine = profile != null && (a == profile!.name || b == profile!.name);
        final decided = round <= roundsDone;
        String? winner;
        if (decided && b != null) {
          winner = _random.nextBool() ? a : b;
        } else if (decided && b == null) {
          winner = a;
        }
        matches.add(BracketMatch(
          fighterA: a,
          fighterB: b,
          winner: winner,
          isMyFight: isMine,
          fightId: decided && b != null ? 'fight-r$round-i$i' : null,
          bye: b == null,
        ));
      }
      rounds.add(BracketRound(number: round, matches: matches, done: round <= roundsDone));
      fighters = matches
          .map((m) => m.winner ?? m.fighterA)
          .toList();
    }
    return rounds;
  }

  void refreshTournament() {
    _tournament = _buildTournament(_now());
  }

  // ---------------------------------------------------------------------------
  // Fight log generation — mock-server payload for GET /v1/fights/:id.
  // In production this comes from the Fight Engine; here it is just
  // plausible-shaped data for UI work.
  // ---------------------------------------------------------------------------

  FightDetails getOrGenerateFight(String id, {bool isMine = false}) {
    final existing = _fights[id];
    if (existing != null) return existing;

    final myName = profile?.name ?? MockServer.text('You', 'Ты');
    final opponent = _botNames[_random.nextInt(_botNames.length)];
    final iAmA = isMine || _random.nextBool();
    final fighterA = iAmA ? myName : opponent;
    final fighterB = iAmA ? opponent : myName;
    final iWin = isMine ? _random.nextDouble() < 0.6 : _random.nextBool();

    final events = <FightEvent>[];
    var hpA = 1.0;
    var hpB = 1.0;
    var stA = 1.0;
    var stB = 1.0;
    var tick = 0;
    for (var round = 1; round <= 3; round++) {
      for (var i = 0; i < 22; i++) {
        tick++;
        final actorIsA = _random.nextBool();
        final action = FightAction
            .values[_random.nextInt(FightAction.values.length - 1)];
        final outcome = FightOutcome.values[_random.nextInt(5)];
        final damage = switch (outcome) {
          FightOutcome.landed => 3 + _random.nextInt(8),
          FightOutcome.partial => 1 + _random.nextInt(3),
          FightOutcome.knockdown => 10 + _random.nextInt(8),
          _ => 0,
        };
        if (actorIsA) {
          hpB = max(0, hpB - damage / 100);
          stA = max(0.15, stA - 0.008);
          stB = max(0.15, stB - 0.004);
        } else {
          hpA = max(0, hpA - damage / 100);
          stB = max(0.15, stB - 0.008);
          stA = max(0.15, stA - 0.004);
        }
        events.add(FightEvent(
          tick: tick,
          round: round,
          actor: actorIsA ? 'a' : 'b',
          action: action,
          outcome: outcome,
          damage: damage,
          position: _random.nextDouble() < 0.7 ? 'standing' : 'ground',
          vitalsA: FighterVitals(hp: hpA, stamina: stA),
          vitalsB: FighterVitals(hp: hpB, stamina: stB),
        ));
        // Early stop on a finish.
        if ((hpA <= 0.05 || hpB <= 0.05) && _random.nextBool()) break;
      }
      // Between-rounds recovery.
      stA = min(1, stA + 0.12);
      stB = min(1, stB + 0.12);
    }

    final winner = iWin ? (iAmA ? 'a' : 'b') : (iAmA ? 'b' : 'a');
    final method = FightMethod.values[_random.nextInt(FightMethod.values.length)];
    final details = FightDetails(
      id: id,
      fighterA: FightFighterRef(side: 'a', name: fighterA),
      fighterB: FightFighterRef(side: 'b', name: fighterB),
      roundsPlanned: 3,
      log: events,
      stats: _statsFrom(events),
      isTitleFight: false,
      winner: winner,
      method: method,
      broadcastStartedAt: _now(),
    );
    _fights[id] = details;
    return details;
  }

  FightStats _statsFrom(List<FightEvent> events) {
    var strikesA = 0, strikesB = 0, tdA = 0, tdB = 0, kdA = 0, kdB = 0;
    var controlA = 0, controlB = 0;
    for (final e in events) {
      final landed = e.outcome == FightOutcome.landed ||
          e.outcome == FightOutcome.partial ||
          e.outcome == FightOutcome.knockdown;
      if (e.actor == 'a') {
        if (e.action == FightAction.takedown) tdA += landed ? 1 : 0;
        if (e.action == FightAction.knockdown) kdA++;
        if (e.action == FightAction.strike ||
            e.action == FightAction.kick ||
            e.action == FightAction.groundAndPound) {
          strikesA += landed ? 1 : 0;
        }
        if (e.position == 'ground') controlA += 4;
      } else {
        if (e.action == FightAction.takedown) tdB += landed ? 1 : 0;
        if (e.action == FightAction.knockdown) kdB++;
        if (e.action == FightAction.strike ||
            e.action == FightAction.kick ||
            e.action == FightAction.groundAndPound) {
          strikesB += landed ? 1 : 0;
        }
        if (e.position == 'ground') controlB += 4;
      }
    }
    return FightStats(
      strikesA: strikesA,
      strikesB: strikesB,
      takedownsA: tdA,
      takedownsB: tdB,
      knockdownsA: kdA,
      knockdownsB: kdB,
      controlSecondsA: controlA,
      controlSecondsB: controlB,
    );
  }

  void recordMyFight(String fightId, bool won) {
    _lastFightId = fightId;
    if (profile == null) return;
    profile = profile!.copyWith(
      wins: won ? profile!.wins + 1 : profile!.wins,
      losses: won ? profile!.losses : profile!.losses + 1,
    );
  }

  // ---------------------------------------------------------------------------
  // Static plausible datasets.
  // ---------------------------------------------------------------------------

  static const _botNames = [
    'Artur Volkov', 'Dmitry Sokolov', 'Ivan Petrov', 'Kenta Sato',
    'Marco Rossi', 'Hassan Karim', 'Viktor Melnik', 'Egor Belyaev',
    'Pavel Orlov', 'Sergey Zhukov', 'Andrei Popa', 'Tariq Aziz',
    'Oleg Danilov', 'Yusuf Demir', 'Nikita Gusev', 'Ruslan Bek',
  ];

  static const gymMemberNames = [
    'Anton', 'Lev', 'Maxim', 'Denis', 'Kirill', 'Bogdan', 'Ilya', 'Timur',
  ];

  static final List<String> coachNotesFresh = [
    MockServer.text(
      'Good, clean work. You look sharp — keep the pace reasonable.',
      'Хорошая, чистая работа. Выглядишь свежим — держи темп разумным.',
    ),
    MockServer.text(
      'Nice session. The body feels light, use it while it lasts.',
      'Хорошее занятие. Тело лёгкое — пользуйся, пока так.',
    ),
  ];

  static final List<String> coachNotesTired = [
    MockServer.text(
      'Worked, but the legs are getting heavy. Think about a lighter day.',
      'Поработали, но ноги тяжелеют. Подумай про лёгкий день.',
    ),
    MockServer.text(
      'You pushed through — I can see it. Rest is part of the plan too.',
      'Ты продавил занятие — я вижу. Отдых тоже часть плана.',
    ),
  ];

  static final List<String> coachNotesExhausted = [
    MockServer.text(
      'Stop. The body is done for today — more will only hurt.',
      'Хватит. На сегодня тело своё отработало — дальше будет только хуже.',
    ),
    MockServer.text(
      'You are worn out, not stronger. Let it recover before the next hard one.',
      'Ты измотан, а не стал сильнее. Дай восстановиться до следующей тяжёлой.',
    ),
  ];

  static final List<String> coachNotesInjury = [
    MockServer.text(
      'Bad news — the body gave out. No training until it heals.',
      'Плохие новости — тело не выдержало. Без тренировок, пока не заживёт.',
    ),
  ];

  /// Condition-aware coach wording, as the server would produce.
  String coachNoteFor(FighterCondition condition, {bool injury = false}) {
    if (injury) {
      return coachNotesInjury[_random.nextInt(coachNotesInjury.length)];
    }
    final pool = switch (condition) {
      FighterCondition.fresh => coachNotesFresh,
      FighterCondition.tired => coachNotesTired,
      FighterCondition.worn => coachNotesTired,
      FighterCondition.exhausted => coachNotesExhausted,
      FighterCondition.injured => coachNotesInjury,
    };
    return pool[_random.nextInt(pool.length)];
  }

  /// Skill-progress wording (qualitative, server-side).
  String progressNote() {
    final pool = [
      MockServer.text(
        'The hands looked a touch faster today.',
        'Руки сегодня выглядели немного быстрее.',
      ),
      MockServer.text(
        'Better on the mat — you found positions quicker.',
        'На земле стало лучше — быстрее находишь позиции.',
      ),
      MockServer.text(
        'Footwork improved, you stopped standing in front of the shots.',
        'Работа ног прибавилась, перестал стоять под ударами.',
      ),
      MockServer.text(
        'Honest work, small steps. That is how it goes.',
        'Честная работа, маленькие шаги. Так это и устроено.',
      ),
    ];
    return pool[_random.nextInt(pool.length)];
  }
}
