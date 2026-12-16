import 'dart:async';

import 'fight_feed_data_source.dart';
import '../../domain/fight.dart';

/// Replays a fight log locally at a fixed pace.
///
/// Used for the replay mode and as the fallback when the WSS broadcast
/// is unavailable. Contains no game logic — only pacing of a finished log.
class MockFightFeedDataSource implements FightFeedDataSource {
  MockFightFeedDataSource(
    FightDetails details, {
    this.eventInterval = const Duration(milliseconds: 220),
  })  : _log = List<FightEvent>.unmodifiable(details.log),
        _details = details {
    // No vitals until the first event carries them — the pending caption
    // shows instead of invented starting bars.
    _state = FightFeedState(
      finished: details.winner != null && details.log.isEmpty,
    );
  }

  final List<FightEvent> _log;
  final FightDetails _details;
  final Duration eventInterval;

  final StreamController<FightFeedState> _controller =
      StreamController<FightFeedState>.broadcast();
  Timer? _timer;
  int _cursor = 0;
  late FightFeedState _state;

  @override
  Stream<FightFeedState> get stream => _controller.stream;

  @override
  Future<void> start() async {
    if (_timer != null || _controller.isClosed) return;
    _state = _state.copyWith(started: true);
    _controller.add(_state);
    _emitNext();
  }

  void _emitNext() {
    if (_controller.isClosed) return;
    if (_cursor >= _log.length) {
      // Replay parity with the broadcast: when the log carries no per-event
      // vitals, the final values from fights.result appear at the end.
      _state = _state.copyWith(
        vitalsA: _details.finalVitalsA,
        vitalsB: _details.finalVitalsB,
        finished: true,
      );
      _controller.add(_state);
      return;
    }
    final event = _log[_cursor++];
    _state = _state.copyWith(
      events: [..._state.events, event],
      vitalsA: event.vitalsA,
      vitalsB: event.vitalsB,
    );
    _controller.add(_state);
    _timer = Timer(eventInterval, _emitNext);
  }

  @override
  Future<void> dispose() async {
    _timer?.cancel();
    _timer = null;
    await _controller.close();
  }
}
