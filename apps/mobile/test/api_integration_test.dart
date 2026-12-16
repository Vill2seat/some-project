import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mma_league/api/api_exception.dart';
import 'package:mma_league/api/auth/token_storage.dart';
import 'package:mma_league/api/fight_feed/fight_feed_data_source.dart';
import 'package:mma_league/api/fight_feed/wss_fight_feed.dart';
import 'package:mma_league/api/http/api_client.dart';
import 'package:mma_league/api/remote/remote_repositories.dart';
import 'package:mma_league/domain/fight.dart';
import 'package:mma_league/domain/tournament.dart';
import 'package:mma_league/domain/training.dart';

import 'fake_backend.dart';

void main() {
  late FakeMmaBackend backend;
  late InMemoryTokenStorage storage;
  late ApiClient client;

  setUp(() {
    backend = FakeMmaBackend();
    storage = InMemoryTokenStorage()
      ..accessToken = backend.accessToken
      ..refreshToken = backend.refreshToken;
    final dio = Dio(BaseOptions(baseUrl: 'http://fake.test'));
    dio.httpClientAdapter = backend.adapter;
    client = ApiClient(
      baseUrl: 'http://fake.test',
      tokenStorage: storage,
      dio: dio,
    );
    apiLocale = 'en';
  });

  ApiClient freshClient(InMemoryTokenStorage freshStorage) {
    final dio = Dio(BaseOptions(baseUrl: 'http://fake.test'));
    dio.httpClientAdapter = backend.adapter;
    return ApiClient(
      baseUrl: 'http://fake.test',
      tokenStorage: freshStorage,
      dio: dio,
    );
  }

  group('auth', () {
    test('login stores the token pair and sends it on later requests',
        () async {
      final freshStorage = InMemoryTokenStorage();
      final newClient = freshClient(freshStorage);
      await newClient.login(email: 'a@b.c', password: 'secret123');
      expect(await freshStorage.readAccessToken(), isNotNull);
      expect(await freshStorage.readRefreshToken(), isNotNull);

      await newClient.get('/v1/me');
      expect(
        backend
            .requestWhere((r) => r.path == '/v1/me')
            ?.header('authorization'),
        'Bearer ${backend.accessToken}',
      );
    });

    test('register returns 201 and stores tokens', () async {
      final freshStorage = InMemoryTokenStorage();
      await freshClient(freshStorage)
          .register(email: 'a@b.c', password: 'secret123');
      expect(await freshStorage.readAccessToken(), isNotNull);
      final register =
          backend.requestWhere((r) => r.path == '/v1/auth/register');
      expect(register!.body['device_id'], isNotNull);
    });

    test('401 → refresh → retry succeeds with the rotated token', () async {
      // The stored access token no longer matches what the backend expects:
      // every request gets a 401 until the refresh flow rotates the token.
      storage.accessToken = 'stale-token';

      final me = await client.get('/v1/me');
      expect(me['user_id'], 1);
      expect(backend.refreshCalls, 1);
      // The retried request carried the rotated token (the last /v1/me call).
      final meRequest = backend.requestLastWhere((r) => r.path == '/v1/me');
      expect(meRequest!.header('authorization'), 'Bearer rotated-1');
      expect(storage.accessToken, 'rotated-1');
    });

    test('failed refresh logs the session out', () async {
      backend.refreshShouldFail = true;
      var loggedOut = false;
      client.onLoggedOut = () => loggedOut = true;
      storage.accessToken = 'stale-token';

      await expectLater(
          client.get('/v1/me'),
          throwsA(isA<ApiException>()
              .having((e) => e.code, 'code', 'unauthorized')));
      expect(loggedOut, isTrue);
      expect(await storage.readAccessToken(), isNull);
    });
  });

  group('daily action errors', () {
    test('429 cooldown carries retry_after for the honest button timer',
        () async {
      backend.dailyActionScript = ['cooldown'];
      final repo = RemoteTrainingRepository(client);
      await expectLater(
        repo.submitTraining('server-1', TrainingPlace.home),
        throwsA(isA<ApiException>()
            .having((e) => e.code, 'code', 'cooldown')
            .having((e) => e.retryAfterSeconds, 'retryAfterSeconds', 60)),
      );
    });

    test('injured 409 carries days_left from details.injury', () async {
      backend.dailyActionScript = ['injured'];
      final repo = RemoteTrainingRepository(client);
      await expectLater(
        repo.submitTraining('server-1', TrainingPlace.home),
        throwsA(isA<ApiException>()
            .having((e) => e.code, 'code', 'injured')
            .having((e) => e.daysLeft, 'daysLeft', 3)),
      );
    });

    test('daily action POST requires and sends an Idempotency-Key', () async {
      backend.dailyActionScript = ['ok'];
      final repo = RemoteTrainingRepository(client);
      final result =
          await repo.submitTraining('server-1', TrainingPlace.gym);
      expect(result.coachNote, 'The hands looked sharper today.');
      expect(result.condition.name, 'tired');
      // The key is a uuid and travels with the request.
      final request =
          backend.requestWhere((r) => r.path == '/v1/daily-action');
      expect(request!.header('idempotency-key'), isNotNull);
    });
  });

  group('tournament', () {
    test('view maps season, window, registration and tactic', () async {
      backend.tournamentRegistered = true;
      final repo = RemoteTournamentRepository(client);
      // my_tactics is null until the player picks — the server sends no
      // pre-filled default anymore.
      final beforePick = await repo.getCurrent();
      expect(beforePick.myTactic, isNull);
      backend.myTactics = {
        'td_frequency': 0.45,
        'clinch_frequency': 0.35,
        'pressure': 0.4,
        'sub_hunt': 0.1,
        'defensive': 0.1,
      };
      final tournament = await repo.getCurrent();

      expect(tournament.title, 'Season 6/2025');
      expect(tournament.status, TournamentStatus.registrationOpen);
      expect(tournament.myRegistration, RegistrationState.registered);
      expect(tournament.myTactic, TournamentTactic.wrestling);
      expect(tournament.fightNight, DateTime.utc(2025, 6, 25));
      expect(
          tournament.registrationClosesAt,
          DateTime.utc(2025, 6, 20, 23, 59, 59));
    });

    test('register after the window → registration_closed', () async {
      backend.tournamentState = 'locked';
      final repo = RemoteTournamentRepository(client);
      await expectLater(
        repo.register(),
        throwsA(isA<ApiException>()
            .having((e) => e.code, 'code', 'registration_closed')),
      );
    });

    test('setTactic sends the numeric preset', () async {
      backend.tournamentRegistered = true;
      final repo = RemoteTournamentRepository(client);
      await repo.setTactic(TournamentTactic.defensive);
      final body = backend
          .requestWhere((r) => r.path == '/v1/tournament/tactics')!
          .body as Map<String, dynamic>;
      expect(body['tactics']['defensive'], closeTo(0.6, 0.001));
      // The choice is one-shot: a re-submission is rejected 409.
      await expectLater(
        repo.setTactic(TournamentTactic.balanced),
        throwsA(isA<ApiException>()
            .having((e) => e.code, 'code', 'tactics_already_set')),
      );
    });
  });

  group('fights', () {
    test('fight + log map to details with per-event and final vitals',
        () async {
      final repo = RemoteFightRepository(client);
      final details = await repo.getFight('101');

      expect(details.fighterA.name, 'Ivan Fadeev');
      expect(details.fighterB.name, 'Marco Rossi');
      expect(details.log, hasLength(3));
      expect(details.log.first.action, FightAction.strike);
      expect(details.log.first.outcome, FightOutcome.landed);
      expect(details.log[1].outcome, FightOutcome.blocked);
      // Per-event cumulative vitals (0..100 on the wire, 0..1 in the UI).
      expect(details.log.first.vitalsA!.hp, 0.96);
      expect(details.log.first.vitalsB!.stamina, 0.98);
      expect(details.log[2].vitalsA!.hp, 0.62);
      expect(details.log[2].vitalsB!.hp, 0.0);
      // fights.result carries the authoritative final picture.
      expect(details.finalVitalsA!.hp, 0.62);
      expect(details.finalVitalsB!.hp, 0.0);
      expect(details.finalVitalsB!.stamina, 0.12);
      expect(details.winner, 'a');
      expect(details.method, FightMethod.ko);
    });
  });

  group('notifications', () {
    test('list the functional types and mark read', () async {
      final repo = RemoteNotificationsRepository(client);
      final list = await repo.getNotifications();
      expect(list, hasLength(4));
      expect(list[0].type, 'fight_result');
      expect(list[0].read, isFalse);
      expect(list[0].payload['fight_id'], 101);
      expect(list[0].payload['opponent'], 'Marco Rossi');
      expect(list[0].payload['outcome'], 'win');
      expect(list[0].payload['method'], 'ko');
      expect(list[1].type, 'bracket_created');
      expect(list[1].payload['bracket_size'], 8);
      expect(list[1].payload['rounds'], 3);
      expect(list[2].type, 'tournament_finished');
      expect(list[2].payload['champion'], 'Artur Volkov');
      expect(list[2].payload['place'], 2);
      // Personal champion notification is its own type: {season, message}.
      expect(list[3].type, 'champion');
      expect(list[3].payload['season'], 24293);
      expect(list[3].payload['message'], isA<String>());
      await repo.markAllRead();
      expect(
        backend
            .requestWhere((r) => r.path == '/v1/notifications/read'),
        isNotNull,
      );
      // After the mark-read call the fake backend reports everything read.
      final after = await repo.getNotifications();
      expect(after.every((n) => n.read), isTrue);
    });
  });

  group('gym and sparring', () {
    test('sparring partners come from the gym members (player_id)',
        () async {
      backend.meGymRef = {'id': 2, 'name': 'Iron House'};
      final repo = RemoteSparringRepository(client);
      final partners = await repo.getPartners();

      // Myself (player 1) is not offered; the others are, by name.
      final gymPartners = partners.where((p) => p.fromGym).toList();
      expect(gymPartners.map((p) => p.name), containsAll(['Viktor', 'Sasha Kova']));
      expect(gymPartners.map((p) => p.name), isNot(contains('Ivan Fadeev')));
      // The system pick is always there.
      expect(partners.where((p) => !p.fromGym), hasLength(1));
    });

    test('submitSparring sends partner_player_id from the gym pick',
        () async {
      final repo = RemoteSparringRepository(client);
      await repo.submitSparring('gym-7');
      final sparring =
          backend.requestWhere((r) => r.path == '/v1/daily-action/sparring')!;
      expect(sparring.body['training_id'], 14);
      expect(sparring.body['partner_player_id'], 7);
    });

    test('joinByInvite resolves the code, then joins with the gym id',
        () async {
      final repo = RemoteGymRepository(client);
      final gym = await repo.joinByInvite('MMA-4242');

      final byCode =
          backend.requestWhere((r) => r.path.contains('/by-code/'))!;
      expect(byCode.path, '/v1/gyms/by-code/MMA-4242');
      final join = backend.requestWhere(
          (r) => RegExp(r'^/v1/gyms/\d+/join$').hasMatch(r.path))!;
      expect(join.body['invite_code'], 'MMA-4242');
      expect(gym.name, 'Iron House');
      // Members now carry player ids.
      final ids = gym.members.map((m) => m.id).toList();
      expect(ids, containsAll(['7', '1', '12']));
    });

    test('joinByInvite with an unknown code fails with 404', () async {
      final repo = RemoteGymRepository(client);
      await expectLater(
        repo.joinByInvite('NOPE'),
        throwsA(isA<ApiException>()),
      );
    });

    test('owner reads invite_code from the view without regenerating',
        () async {
      backend.meGymRef = {'id': 2, 'name': 'Iron House'};
      final repo = RemoteGymRepository(client);
      final gym = await repo.getMyGym();
      expect(gym!.inviteCode, 'MMA-4242');
      // No side-effect regeneration: invites endpoint untouched.
      expect(
        backend.requestWhere((r) => r.path.contains('/invites')),
        isNull,
      );
    });

    test('career from /v1/me fills the profile summary', () async {
      final repo = RemoteLeaderboardRepository(client);
      final summary = await repo.getProfileSummary();
      expect(summary.wins, 3);
      expect(summary.losses, 1);
      expect(summary.titles, 1);
      expect(summary.isChampion, isTrue);
      expect(summary.titleDefenses, 2);
    });

    test('hall of fame is built from the champions history archive', () async {
      backend.championName = 'Artur Volkov';
      final repo = RemoteLeaderboardRepository(client);
      final fame = await repo.getHallOfFame();
      // The archive lists every season, not only the current champion.
      expect(fame, hasLength(2));
      expect(fame[0].name, 'Marco Rossi');
      expect(fame[0].season, 'Season 6/2025');
      expect(fame[0].defenses, 1);
      expect(fame[1].name, 'Artur Volkov');
      expect(fame[1].season, 'Season 6/2024');
      expect(fame[1].defenses, 2);
    });
  });

  group('WSS feed', () {
    test('meta/event/end protocol delivers events and final vitals',
        () async {
      final channel = FakeWebSocketChannel();
      final feed = WssFightFeedDataSource(
        uri: Uri.parse('ws://fake.test/v1/fights/101/stream?token=jwt'),
        finalVitalsA: const FighterVitals(hp: 0.62, stamina: 0.41),
        finalVitalsB: const FighterVitals(hp: 0.0, stamina: 0.12),
        channelFactory: (_) => channel,
      );

      FightFeedState? lastState;
      final subscription = feed.stream.listen((state) => lastState = state);
      await feed.start();

      channel.serverToClient('{"type":"meta","fight_id":101,"events_total":3}');
      channel.serverToClient(
          '{"type":"event","index":0,"event":{"tick":10,"round":1,'
          '"timestamp_ms":2000,"actor":"A","action":"JAB","result":"landed",'
          '"damage":4,"position":"STANDUP",'
          '"hp_a":96,"hp_b":100,"st_a":99,"st_b":98}}');
      channel.serverToClient(
          '{"type":"event","index":1,"event":{"tick":22,"round":1,'
          '"timestamp_ms":4400,"actor":"B","action":"TD_ATTEMPT",'
          '"result":"td_defended","damage":0,"position":"STANDUP",'
          '"hp_a":96,"hp_b":100,"st_a":97,"st_b":94}}');
      await pumpEventQueue();
      // Cumulative vitals normalize 0..100 → 0..1 as the events arrive.
      expect(lastState!.vitalsA!.hp, 0.96);
      expect(lastState!.vitalsA!.stamina, 0.97);
      channel.serverToClient('{"type":"end"}');
      await channel.closeFromServer();
      await pumpEventQueue();

      expect(lastState, isNotNull);
      expect(lastState!.events, hasLength(2));
      expect(lastState!.finished, isTrue);
      // fights.result is the authoritative final picture at the end.
      expect(lastState!.vitalsA!.hp, 0.62);
      expect(lastState!.vitalsB!.stamina, 0.12);
      await subscription.cancel();
      await feed.dispose();
    });
  });
}
