import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../api/api_exception.dart';
import '../../api/providers.dart';
import '../../app/app.dart';
import '../../domain/character_condition.dart';
import '../../domain/training.dart';

/// UI state of the training screen. Everything shown here comes from the
/// server (tree, coach's word, cooldown duration); the client adds only
/// the local selection.
class TrainingUiState {
  const TrainingUiState({
    required this.programs,
    this.place = TrainingPlace.home,
    this.coachNote,
    this.condition,
    this.cooldownUntil,
    this.injuryNote,
    this.injuryDays,
  });

  final List<TrainingProgram> programs;
  final TrainingPlace place;

  /// Latest coach's word (qualitative feedback, never numbers).
  final String? coachNote;
  final FighterCondition? condition;

  /// End of the technical 60-second cooldown (anti-scripting guard).
  final DateTime? cooldownUntil;
  final String? injuryNote;
  final int? injuryDays;

  TrainingUiState copyWith({
    TrainingPlace? place,
    String? coachNote,
    FighterCondition? condition,
    DateTime? cooldownUntil,
    String? injuryNote,
    int? injuryDays,
  }) =>
      TrainingUiState(
        programs: programs,
        place: place ?? this.place,
        coachNote: coachNote ?? this.coachNote,
        condition: condition ?? this.condition,
        cooldownUntil: cooldownUntil ?? this.cooldownUntil,
        injuryNote: injuryNote ?? this.injuryNote,
        injuryDays: injuryDays ?? this.injuryDays,
      );
}

class TrainingController extends AsyncNotifier<TrainingUiState> {
  @override
  Future<TrainingUiState> build() async {
    final programs = await ref.read(trainingRepositoryProvider).getTrainings();
    return TrainingUiState(programs: programs);
  }

  void setPlace(TrainingPlace place) {
    state = state.whenData((data) => data.copyWith(place: place));
  }

  /// POST /v1/daily-action. The technical cooldown arrives only as
  /// 429 + retry_after from the server — the button timer is honest and
  /// never invented locally. Throws [ApiException] when the server reports
  /// an injured fighter or another error.
  Future<void> submit(String trainingId) async {
    final current = state.value;
    if (current == null) return;
    TrainingResult result;
    try {
      result = await ref
          .read(trainingRepositoryProvider)
          .submitTraining(trainingId, current.place);
    } on ApiException catch (error) {
      if (error.code == 'cooldown') {
        final seconds = error.retryAfterSeconds ?? 60;
        state = AsyncData(current.copyWith(
          cooldownUntil: DateTime.now().add(Duration(seconds: seconds)),
        ));
      }
      rethrow;
    }
    state = AsyncData(current.copyWith(
      coachNote: result.coachNote,
      condition: result.condition,
      injuryNote: result.injuryNote,
      injuryDays: result.injuryDays,
    ));
    // The home screen shows the same qualitative state.
    await ref.read(sessionControllerProvider.notifier).refresh();
  }
}

final trainingControllerProvider =
    AsyncNotifierProvider<TrainingController, TrainingUiState>(
  TrainingController.new,
);
