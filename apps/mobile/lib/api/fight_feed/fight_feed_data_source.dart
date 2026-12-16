import '../../domain/fight.dart';

/// State streamed to the fight screen while a feed plays.
class FightFeedState {
  const FightFeedState({
    this.events = const [],
    this.vitalsA,
    this.vitalsB,
    this.started = false,
    this.finished = false,
  });

  /// Events delivered so far.
  final List<FightEvent> events;

  /// Latest server-provided vitals snapshot (null until the server sends
  /// one — the real backend only provides final vitals at the end).
  final FighterVitals? vitalsA;
  final FighterVitals? vitalsB;

  final bool started;
  final bool finished;

  FightFeedState copyWith({
    List<FightEvent>? events,
    FighterVitals? vitalsA,
    FighterVitals? vitalsB,
    bool? started,
    bool? finished,
  }) =>
      FightFeedState(
        events: events ?? this.events,
        vitalsA: vitalsA ?? this.vitalsA,
        vitalsB: vitalsB ?? this.vitalsB,
        started: started ?? this.started,
        finished: finished ?? this.finished,
      );
}

/// Abstract source of fight events.
///
/// Two implementations ship with the MVP:
///  * [MockFightFeedDataSource] — replays the log from [FightDetails]
///    at a local pace (used in replay mode and in tests);
///  * [WssFightFeedDataSource] — subscribes to GET /v1/fights/:id/stream
///    and receives the same log paced by the broadcast service (§2.3).
///
/// The screen consumes only this interface and never computes fight state.
abstract class FightFeedDataSource {
  /// Stream of cumulative feed states.
  Stream<FightFeedState> get stream;

  /// Starts delivering events. Safe to call once; subsequent calls are no-ops.
  Future<void> start();

  /// Stops the source and releases connections/timers.
  Future<void> dispose();
}

/// Error thrown by feeds when the transport fails.
class FightFeedException implements Exception {
  const FightFeedException(this.message);
  final String message;

  @override
  String toString() => 'FightFeedException: $message';
}
