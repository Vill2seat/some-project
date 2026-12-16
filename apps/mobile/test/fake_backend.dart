import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:stream_channel/stream_channel.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

/// In-memory stand-in for the Fastify backend (apps/backend): a dio
/// [HttpClientAdapter] with routing, so widget and integration tests run
/// against the REAL dio stack (interceptors, token refresh, error mapping)
/// instead of mock repositories. JSON shapes follow apps/backend/src/routes.

class FakeRequest {
  FakeRequest({
    required this.method,
    required this.path,
    required this.query,
    required this.headers,
    required this.body,
  });

  final String method;
  final String path; // e.g. /v1/gyms/12/join
  final Map<String, String> query;
  final Map<String, String> headers;
  final dynamic body; // decoded JSON or null

  String? header(String name) => headers[name.toLowerCase()];
}

class FakeResponse {
  const FakeResponse(this.status, [this.json]);
  final int status;
  final Object? json;
}

typedef FakeHandler = FutureOr<FakeResponse> Function(FakeRequest request);

/// Adapter that routes requests through registered [FakeHandler]s and
/// records every call for assertions.
class FakeBackendAdapter implements HttpClientAdapter {
  FakeBackendAdapter();

  final List<({String method, Pattern path, FakeHandler handler})> _routes = [];
  final List<FakeRequest> requests = [];

  /// Bump to simulate a network failure for the next N requests.
  int failNextWithNetworkError = 0;

  void route(String method, Pattern path, FakeHandler handler) {
    _routes.add((method: method, path: path, handler: handler));
  }

  FakeRequest? requestWhere(bool Function(FakeRequest) test) {
    for (final request in requests) {
      if (test(request)) return request;
    }
    return null;
  }

  /// Last matching recorded request — use when a request is retried
  /// (e.g. after a 401 → refresh → retry cycle).
  FakeRequest? requestLastWhere(bool Function(FakeRequest) test) {
    for (final request in requests.reversed) {
      if (test(request)) return request;
    }
    return null;
  }

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    if (failNextWithNetworkError > 0) {
      failNextWithNetworkError--;
      throw DioException.connectionError(
        requestOptions: options,
        reason: 'fake network outage',
      );
    }
    final bodyBytes = await requestStream?.fold<List<int>>(
      <int>[],
      (acc, chunk) => acc..addAll(chunk),
    );
    dynamic body;
    if (bodyBytes != null && bodyBytes.isNotEmpty) {
      body = jsonDecode(utf8.decode(bodyBytes));
    }
    final request = FakeRequest(
      method: options.method,
      path: options.uri.path,
      query: options.uri.queryParameters,
      headers: options.headers.map(
        (key, value) => MapEntry(key.toLowerCase(), value.toString()),
      ),
      body: body,
    );
    requests.add(request);

    final handler = _lookup(request);
    if (handler == null) {
      return _json(404, {'error': 'not_found', 'message': request.path});
    }
    final response = await handler(request);
    return _json(response.status, response.json);
  }

  FakeHandler? _lookup(FakeRequest request) {
    // Exact string routes win over regex routes.
    for (final entry in _routes) {
      if (entry.method == request.method &&
          entry.path is String &&
          entry.path == request.path) {
        return entry.handler;
      }
    }
    for (final entry in _routes) {
      if (entry.method != request.method) continue;
      final pattern = entry.path;
      if (pattern is RegExp && pattern.hasMatch(request.path)) {
        return entry.handler;
      }
    }
    return null;
  }

  ResponseBody _json(int status, Object? json) {
    if (json == null && status == 204) {
      return ResponseBody.fromString('', 204);
    }
    return ResponseBody.fromString(
      jsonEncode(json),
      status,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

/// The full MVP backend with canned, mutable state — good defaults for the
/// widget tests; individual fields can be tuned per test.
class FakeMmaBackend {
  FakeMmaBackend() {
    _wire();
  }

  final adapter = FakeBackendAdapter();

  // --- mutable state ---------------------------------------------------------

  String accessToken = 'test-access-token';
  String refreshToken = 'test-refresh-token';
  int refreshCalls = 0;
  bool refreshShouldFail = false;
  bool sessionLost = false;
  VoidCallback? onSessionLost;

  String playerName = 'Ivan Fadeev';
  String conditionState = 'fresh';
  Map<String, dynamic>? conditionInjury;

  /// Null when the player has no gym yet; set to {'id': 2, ...} to emulate
  /// a joined gym (drives the sparring partners and gym view).
  Map<String, dynamic>? meGymRef;

  /// Consecutive daily-action results: 'ok' | 'cooldown' | 'injured'.
  List<String> dailyActionScript = ['ok'];
  int dailyActionCalls = 0;
  final List<String> idempotencyKeys = [];

  // June 10, 2025 — registration window open (closes June 20, hard).
  String tournamentState = 'registration';
  DateTime regClosesAt = DateTime.utc(2025, 6, 20, 23, 59, 59);
  bool tournamentRegistered = false;
  Map<String, dynamic>? myTactics;
  bool tacticsLocked = false;

  /// Non-null when a past/current season has a champion (hall of fame).
  String? championName;
  bool notificationsRead = false;

  final Map<String, Map<String, dynamic>> fights = {
    '101': _fightPayload,
  };
  final Map<String, List<dynamic>> fightLogs = {
    '101': _fightLog,
  };

  // --- helpers ---------------------------------------------------------------

  FakeRequest? requestWhere(bool Function(FakeRequest) test) =>
      adapter.requestWhere(test);

  FakeRequest? requestLastWhere(bool Function(FakeRequest) test) =>
      adapter.requestLastWhere(test);

  Map<String, dynamic> get tournamentPayload => {
        'tournamentId': 7,
        'season': 24305, // June 2025 in the season = year*12+month-1 scheme
        'state': tournamentState,
        'reg_opens_at': '2025-06-01T00:00:00.000Z',
        'reg_closes_at': regClosesAt.toIso8601String(),
        'tactics_deadline_at': '2025-06-24T23:59:59.000Z',
        'rounds_start_at': '2025-06-25T00:00:00.000Z',
        'participants': tournamentRegistered ? 4 : 3,
        'registered': tournamentRegistered,
        'bracket_size': tournamentRegistered ? 4 : null,
        'total_rounds': tournamentRegistered ? 2 : null,
        'tactics_locked': tacticsLocked,
        'my_tactics': myTactics,
        'champion': championName == null
            ? null
            : {'id': 2, 'name': championName, 'defenses': 1},
        // Hall of fame archive: one entry per season, current first.
        'champions_history': <dynamic>[
          {'season_id': 24305, 'player_id': 2, 'name': 'Marco Rossi', 'defenses': 1},
          {'season_id': 24293, 'player_id': 3, 'name': 'Artur Volkov', 'defenses': 2},
        ],
        'bracket': <dynamic>[],
      };

  Map<String, dynamic> get mePayload => {
        'user_id': 1,
        'player': {
          'id': 1,
          'name': playerName,
          'style': 'striker',
          'background': 'boxing',
          'traits': ['iron_chin'],
          'weight_class': 'lightweight',
          'mmr': 1000,
          'gym': meGymRef,
        },
        // Public career results (outcomes, not body characteristics).
        'career': {
          'wins': 3,
          'losses': 1,
          'titles': 1,
          'defenses': 2,
        },
        'condition': {
          'state': conditionState,
          'label': {'ru': 'Бодр', 'en': 'Fresh'},
          'coach': {
            'ru': 'Выглядит остро. Работаем.',
            'en': 'Looking sharp. Keep working.',
          },
          'injury': conditionInjury,
        },
        'wallet': {'coins': 0},
      };

  static const Map<String, dynamic> _fightPayload = {
    'id': 101,
    'fighter_a': {'id': 1, 'name': 'Ivan Fadeev'},
    'fighter_b': {'id': 2, 'name': 'Marco Rossi'},
    'result': {
      'winner': 'A',
      'method': 'KO',
      'decided_by': 'punch',
      'round': 2,
      'tick': 340,
      'timestamp_ms': 250000,
      'score_a': 30,
      'score_b': 18,
      'damage_a': 18,
      'damage_b': 34,
      // fights.result vitals are uniformly 0..100, same as log events.
      'hp_a': 62,
      'hp_b': 0,
      'stamina_a': 41,
      'stamina_b': 12,
    },
    'events_url': 'fights/101.json',
    'simulated_at': '2025-06-25T12:00:00.000Z',
  };

  static const List<dynamic> _fightLog = [
    {
      'tick': 10,
      'round': 1,
      'timestamp_ms': 2000,
      'actor': 'A',
      'action': 'JAB',
      'result': 'landed',
      'damage': 4,
      'position': 'STANDUP',
      // Cumulative vitals on the moment of the event (0..100).
      'hp_a': 96,
      'hp_b': 100,
      'st_a': 99,
      'st_b': 98,
    },
    {
      'tick': 22,
      'round': 1,
      'timestamp_ms': 4400,
      'actor': 'B',
      'action': 'TD_ATTEMPT',
      'result': 'td_defended',
      'damage': 0,
      'position': 'STANDUP',
      'hp_a': 96,
      'hp_b': 100,
      'st_a': 97,
      'st_b': 94,
    },
    {
      'tick': 340,
      'round': 2,
      'timestamp_ms': 250000,
      'actor': 'A',
      'action': 'HEAVY_STRIKE',
      'result': 'KO',
      'damage': 19,
      'position': 'STANDUP',
      'hp_a': 62,
      'hp_b': 0,
      'st_a': 41,
      'st_b': 12,
    },
  ];

  static const List<dynamic> trainingsPayload = [
    {
      'id': 1,
      'name': {'ru': 'Основы бокса', 'en': 'Boxing basics'},
      'intensity': 'light',
      'category': 'striking',
      'focus': [
        {'ru': 'Точность', 'en': 'Accuracy'},
      ],
    },
    {
      'id': 2,
      'name': {'ru': 'Комбинации', 'en': 'Punch combinations'},
      'intensity': 'medium',
      'category': 'striking',
      'focus': [
        {'ru': 'Сила удара', 'en': 'Punch power'},
      ],
    },
    {
      'id': 14,
      'name': {'ru': 'Лёгкая техника', 'en': 'Light technique'},
      'intensity': 'recovery',
      'category': 'striking',
      'focus': [
        {'ru': 'Точность', 'en': 'Accuracy'},
      ],
    },
    {
      'id': 15,
      'name': {'ru': 'Работа на мешке', 'en': 'Heavy bag work'},
      'intensity': 'heavy',
      'category': 'striking',
      'focus': [
        {'ru': 'Сила удара', 'en': 'Punch power'},
      ],
    },
    {
      'id': 16,
      'name': {'ru': 'Восстановление', 'en': 'Recovery routine'},
      'intensity': 'recovery',
      'category': 'physical',
      'focus': [
        {'ru': 'Выносливость', 'en': 'Endurance'},
      ],
    },
  ];

  static const String okCoachRu = 'Сегодня руки смотрелись острее.';
  static const String okCoachEn = 'The hands looked sharper today.';

  Map<String, dynamic> get okDailyAction => {
        'result': 'training',
        'coach': {'ru': okCoachRu, 'en': okCoachEn},
        'body_state': 'tired',
        'injury': null,
        'partner': null,
        'actions_today': dailyActionCalls,
      };

  // --- routes ----------------------------------------------------------------

  void _wire() {
    final r = adapter.route;

    // Auth. register/login/refresh rotate the access token so tests can
    // observe the 401 → refresh → retry cycle.
    r('POST', '/v1/auth/login', (request) async {
      if (request.body is! Map<String, dynamic> ||
          (request.body['email'] as String? ?? '').isEmpty ||
          (request.body['password'] as String? ?? '').length < 6) {
        return const FakeResponse(400,
            {'error': 'invalid_credentials', 'message': 'Bad input'});
      }
      return FakeResponse(200, _tokenPair());
    });
    r('POST', '/v1/auth/register', (request) async {
      if (request.body is! Map<String, dynamic> ||
          (request.body['email'] as String? ?? '').isEmpty) {
        return const FakeResponse(400,
            {'error': 'invalid_credentials', 'message': 'Bad input'});
      }
      return FakeResponse(201, _tokenPair());
    });
    r('POST', '/v1/auth/refresh', (request) async {
      refreshCalls++;
      if (refreshShouldFail ||
          request.body is! Map<String, dynamic> ||
          request.body['refresh_token'] != refreshToken) {
        return const FakeResponse(401,
            {'error': 'invalid_refresh_token', 'message': 'Bad token'});
      }
      accessToken = 'rotated-$refreshCalls';
      return FakeResponse(200, _tokenPair());
    });
    r('POST', '/v1/auth/logout', (request) async {
      sessionLost = true;
      onSessionLost?.call();
      return const FakeResponse(204, null);
    });

    // Authenticated surface: anything without the current bearer is 401.
    bool authorized(FakeRequest request) =>
        request.header('authorization') == 'Bearer $accessToken';

    r('GET', '/v1/me', (request) async {
      if (!authorized(request)) return _unauthorized();
      return FakeResponse(200, mePayload);
    });

    r('POST', '/v1/players', (request) async {
      if (!authorized(request)) return _unauthorized();
      final key = request.header('idempotency-key');
      if (key == null || key.isEmpty) {
        return const FakeResponse(400,
            {'error': 'idempotency_key_required', 'message': 'Missing key'});
      }
      idempotencyKeys.add(key);
      final body = request.body as Map<String, dynamic>;
      playerName = body['name'] as String? ?? playerName;
      return FakeResponse(201, {
        'player': {
          'id': 1,
          'name': playerName,
          'style': body['style'],
          'background': body['background'],
          'traits': body['traits'],
          'weight_class': 'lightweight',
          'mmr': 1000,
        },
      });
    });

    r('GET', '/v1/trainings', (request) async {
      if (!authorized(request)) return _unauthorized();
      return const FakeResponse(200, {'trainings': trainingsPayload});
    });

    r('POST', '/v1/daily-action', _dailyAction);
    r('POST', '/v1/daily-action/sparring', _dailyAction);

    r('GET', RegExp(r'^/v1/gyms/leaderboard$'), (request) async {
      if (!authorized(request)) return _unauthorized();
      return const FakeResponse(200, {
        'gyms': [
          {'id': 2, 'name': 'Iron House', 'members': 14, 'activity': 'high', 'spec': 'boxing', 'bonus': {'level': 'best'}},
          {'id': 3, 'name': 'Sambo Dome', 'members': 11, 'activity': 'medium', 'spec': 'wrestling', 'bonus': {'level': 'partial'}},
        ],
      });
    });

    r('GET', RegExp(r'^/v1/gyms/(\d+)$'), (request) async {
      if (!authorized(request)) return _unauthorized();
      return const FakeResponse(200, {
        'id': 2,
        'name': 'Iron House',
        'spec': 'boxing',
        'members': [
          {'player_id': 7, 'name': 'Viktor', 'role': 'owner'},
          {'player_id': 1, 'name': 'Ivan Fadeev', 'role': 'member'},
          {'player_id': 12, 'name': 'Sasha Kova', 'role': 'member'},
        ],
        'activity': 'high',
        'bonus': {'level': 'best'},
        'your_role': 'owner',
        // Owners read the code from the view — no side effect.
        'invite_code': 'MMA-4242',
      });
    });

    r('GET', RegExp(r'^/v1/gyms/by-code/([^/]+)$'), (request) async {
      if (!authorized(request)) return _unauthorized();
      final code = Uri.decodeComponent(request.path.split('/').last);
      if (code != 'MMA-4242') {
        return FakeResponse(
            404, {'error': 'invite_unknown', 'message': code});
      }
      return const FakeResponse(200, {'gym_id': 2, 'name': 'Iron House'});
    });

    r('POST', RegExp(r'^/v1/gyms/\d+/invites$'), (request) async {
      if (!authorized(request)) return _unauthorized();
      return const FakeResponse(201, {'code': 'MMA-4242'});
    });

    r('POST', RegExp(r'^/v1/gyms/\d+/join$'), (request) async {
      if (!authorized(request)) return _unauthorized();
      final body = request.body as Map<String, dynamic>;
      if (body['invite_code'] != 'MMA-4242') {
        return const FakeResponse(
            409, {'error': 'bad_invite', 'message': 'Wrong code'});
      }
      // The player is now a member — /v1/me carries the gym ref.
      meGymRef = {'id': 2, 'name': 'Iron House'};
      return const FakeResponse(200, {'joined': true});
    });

    r('POST', RegExp(r'^/v1/gyms/\d+/leave$'), (request) async {
      if (!authorized(request)) return _unauthorized();
      return const FakeResponse(200, {'left': true});
    });

    r('POST', '/v1/gyms', (request) async {
      if (!authorized(request)) return _unauthorized();
      final body = request.body as Map<String, dynamic>;
      return FakeResponse(201, {
        'gym': {'gymId': 9, 'name': body['name'], 'spec': body['spec']}
      });
    });

    r('GET', '/v1/tournament', (request) async {
      if (!authorized(request)) return _unauthorized();
      return FakeResponse(200, tournamentPayload);
    });
    r('POST', '/v1/tournament/register', (request) async {
      if (!authorized(request)) return _unauthorized();
      if (tournamentState != 'registration') {
        return const FakeResponse(409,
            {'error': 'registration_closed', 'message': 'Window is over'});
      }
      tournamentRegistered = true;
      return FakeResponse(200, {
        'registered': true,
        'closesAt': regClosesAt.toIso8601String(),
      });
    });
    r('PUT', '/v1/tournament/tactics', (request) async {
      if (!authorized(request)) return _unauthorized();
      // The choice is one-shot: a re-submission is rejected.
      if (myTactics != null) {
        return const FakeResponse(409,
            {'error': 'tactics_already_set', 'message': 'Already set'});
      }
      final body = request.body as Map<String, dynamic>;
      myTactics = body['tactics'] as Map<String, dynamic>;
      return const FakeResponse(200, {'ok': true});
    });

    r('GET', RegExp(r'^/v1/fights/(\d+)$'), (request) async {
      if (!authorized(request)) return _unauthorized();
      final id = request.path.split('/').last;
      final fight = fights[id];
      if (fight == null) {
        return FakeResponse(404, {'error': 'no_fight', 'message': id});
      }
      return FakeResponse(200, fight);
    });
    r('GET', RegExp(r'^/v1/fights/(\d+)/log$'), (request) async {
      if (!authorized(request)) return _unauthorized();
      final id = request.path.split('/')[3];
      final log = fightLogs[id];
      if (log == null) {
        return FakeResponse(404, {'error': 'no_log', 'message': id});
      }
      return FakeResponse(200, {'fight_id': id, 'events': log});
    });

    r('GET', '/v1/leaderboards', (request) async {
      if (!authorized(request)) return _unauthorized();
      return const FakeResponse(200, {
        'type': 'elo',
        'rows': [
          {'position': 1, 'name': 'Artur Volkov', 'score': 2200},
          {'position': 2, 'name': 'Marco Rossi', 'score': 2140},
          {'position': 3, 'name': 'Ivan Fadeev', 'score': 1500},
        ],
      });
    });

    r('GET', '/v1/notifications', (request) async {
      if (!authorized(request)) return _unauthorized();
      return FakeResponse(200, {
        'unread': notificationsRead ? 0 : 2,
        'notifications': [
          {
            'id': 5,
            'type': 'fight_result',
            'payload': {
              'fight_id': 101,
              'opponent': 'Marco Rossi',
              'outcome': 'win',
              'method': 'ko',
            },
            'read': notificationsRead,
            'created_at': '2025-06-25T12:05:00.000Z',
          },
          {
            'id': 6,
            'type': 'bracket_created',
            'payload': {'tournament_id': 7, 'bracket_size': 8, 'rounds': 3},
            'read': notificationsRead,
            'created_at': '2025-06-24T09:00:00.000Z',
          },
          {
            'id': 7,
            'type': 'tournament_finished',
            'payload': {'tournament_id': 6, 'champion': 'Artur Volkov', 'place': 2},
            'read': true,
            'created_at': '2025-05-30T21:00:00.000Z',
          },
          {
            'id': 8,
            'type': 'champion',
            'payload': {'season': 24293, 'message': 'Вы — чемпион'},
            'read': true,
            'created_at': '2025-04-28T21:00:00.000Z',
          },
        ],
      });
    });
    r('POST', '/v1/notifications/read', (request) async {
      if (!authorized(request)) return _unauthorized();
      notificationsRead = true;
      return const FakeResponse(204, null);
    });
  }

  Future<FakeResponse> _dailyAction(FakeRequest request) async {
    if (request.header('authorization') != 'Bearer $accessToken') {
      return _unauthorized();
    }
    final key = request.header('idempotency-key');
    if (key == null || key.isEmpty) {
      return const FakeResponse(400,
          {'error': 'idempotency_key_required', 'message': 'Missing key'});
    }
    idempotencyKeys.add(key);
    final body = request.body as Map<String, dynamic>;
    if (body['training_id'] is! int) {
      return const FakeResponse(400,
          {'error': 'invalid_training', 'message': 'training_id required'});
    }
    final step = dailyActionCalls < dailyActionScript.length
        ? dailyActionScript[dailyActionCalls]
        : dailyActionScript.last;
    dailyActionCalls++;
    return switch (step) {
      'cooldown' => const FakeResponse(429, {
          'error': 'cooldown',
          'message': 'Too soon',
          'details': {'retry_after': 60},
        }),
      'injured' => const FakeResponse(409, {
          'error': 'injured',
          'message': 'Body is not ready',
          'details': {
            'injury': {'kind': 'bruise', 'days_left': 3},
          },
        }),
      _ => FakeResponse(200, okDailyAction),
    };
  }

  Map<String, String> _tokenPair() => {
        'accessToken': accessToken,
        'refreshToken': refreshToken,
      };

  FakeResponse _unauthorized() => const FakeResponse(401, {
        'error': 'unauthorized',
        'message': 'Missing or expired token',
      });
}

typedef VoidCallback = void Function();

/// Scriptable in-memory WebSocket channel for the WSS feed tests.
/// [serverToClient] pushes a message as if the broadcast service sent it.
class FakeWebSocketChannel extends StreamChannelMixin<dynamic>
    implements WebSocketChannel {
  final StreamController<dynamic> _incoming =
      StreamController<dynamic>();

  @override
  Future<void> get ready => Future.value();

  @override
  Stream<dynamic> get stream => _incoming.stream;

  @override
  WebSocketSink get sink => _FakeWebSocketSink(_outgoing, _sent);

  final StreamController<dynamic> _outgoing = StreamController<dynamic>();
  final List<dynamic> _sent = [];

  /// Messages the "client" sent to the server (assertable).
  List<dynamic> get sent => _sent;

  void serverToClient(String message) => _incoming.add(message);

  Future<void> closeFromServer() => _incoming.close();

  @override
  int? get closeCode => null;

  @override
  String? get closeReason => null;

  @override
  String? get protocol => null;
}

class _FakeWebSocketSink implements WebSocketSink {
  _FakeWebSocketSink(this._controller, this.sent);

  final StreamController<dynamic> _controller;
  final List<dynamic> sent;

  @override
  void add(dynamic data) {
    sent.add(data);
    _controller.add(data);
  }

  @override
  void addError(Object error, [StackTrace? stackTrace]) =>
      _controller.addError(error, stackTrace);

  @override
  Future<void> addStream(Stream<dynamic> stream) =>
      _controller.addStream(stream);

  @override
  Future<void> close([int? closeCode, String? closeReason]) async {
    // Do not await the done-future of a never-listened controller — it
    // would never complete in tests.
    _controller.close();
    sent.clear();
  }

  @override
  Future<void> get done => Future.value();
}
