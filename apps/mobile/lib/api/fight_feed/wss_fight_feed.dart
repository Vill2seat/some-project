import 'dart:async';
import 'dart:convert';

import 'package:web_socket_channel/web_socket_channel.dart';

import '../../domain/fight.dart';
import '../remote/mappers.dart';
import 'fight_feed_data_source.dart';

/// Live broadcast source: GET /v1/fights/:id/stream (WSS, JWT in ?token=).
///
/// The server (broadcast.ts) paces the finished log out to all subscribers
/// in a single tempo and then closes with code 1000. Real protocol:
///
///   {"type":"meta",  "fight_id": ..., "events_total": N}
///   {"type":"event", "index": i, "event": {tick, round, actor, action,
///                                           result, damage, position,
///                                           hp_a, hp_b, st_a, st_b}}
///   {"type":"end"}
///
/// Each event carries cumulative vitals (0..100) on the moment of the
/// event; the data source forwards them and the bars animate between
/// server values. The client parses and forwards; it computes nothing.
typedef WsChannelFactory = WebSocketChannel Function(Uri uri);

WebSocketChannel _defaultChannelFactory(Uri uri) => WebSocketChannel.connect(uri);

class WssFightFeedDataSource implements FightFeedDataSource {
  WssFightFeedDataSource({
    required Uri uri,
    this.finalVitalsA,
    this.finalVitalsB,
    WebSocketChannel Function(Uri uri)? channelFactory,
  })  : _uri = uri,
        _channelFactory = channelFactory ?? _defaultChannelFactory;

  final Uri _uri;
  final WsChannelFactory _channelFactory;

  /// Server-stated final vitals (fights.result) shown at the end.
  final FighterVitals? finalVitalsA;
  final FighterVitals? finalVitalsB;

  WebSocketChannel? _channel;
  StreamSubscription<dynamic>? _subscription;
  FightFeedState _state = const FightFeedState();

  final StreamController<FightFeedState> _controller =
      StreamController<FightFeedState>.broadcast();

  @override
  Stream<FightFeedState> get stream => _controller.stream;

  @override
  Future<void> start() async {
    if (_channel != null || _controller.isClosed) return;
    try {
      final channel = _channelFactory(_uri);
      _channel = channel;
      await channel.ready;
      _state = _state.copyWith(started: true);
      _emit();
      _subscription = channel.stream.listen(
        _onMessage,
        onError: (Object error) =>
            _controller.addError(FightFeedException(error.toString())),
        onDone: () {
          // Normal close (1000) after "end" — the stream is finished.
          _finish();
        },
      );
    } catch (error) {
      _controller.addError(FightFeedException(error.toString()));
    }
  }

  void _onMessage(dynamic data) {
    if (data is! String) return;
    final Map<String, dynamic> message;
    try {
      message = jsonDecode(data) as Map<String, dynamic>;
    } on FormatException {
      return;
    }
    switch (message['type']) {
      case 'meta':
        // events_total is informational; the log itself arrives as events.
        _state = _state.copyWith(started: true);
        break;
      case 'event':
        final payload = message['event'];
        if (payload is! Map<String, dynamic>) return;
        final event = fightEventFromWire(payload);
        // The log carries cumulative hp_a/hp_b/st_a/st_b per event — the
        // bars follow the server values as the broadcast progresses.
        _state = _state.copyWith(
          events: [..._state.events, event],
          vitalsA: event.vitalsA,
          vitalsB: event.vitalsB,
        );
        break;
      case 'end':
        _finish();
        return;
      default:
        return;
    }
    _emit();
  }

  void _finish() {
    if (_state.finished) return;
    // fights.result is the authoritative final picture; per-event cumulative
    // vitals fill the bars until it arrives.
    _state = FightFeedState(
      events: _state.events,
      vitalsA: finalVitalsA ?? _state.vitalsA,
      vitalsB: finalVitalsB ?? _state.vitalsB,
      started: _state.started,
      finished: true,
    );
    _emit();
  }

  void _emit() {
    if (!_controller.isClosed) _controller.add(_state);
  }

  @override
  Future<void> dispose() async {
    await _subscription?.cancel();
    await _channel?.sink.close();
    _channel = null;
    await _controller.close();
  }
}
