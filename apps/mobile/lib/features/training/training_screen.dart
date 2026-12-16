import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../api/api_exception.dart';
import '../../app/app.dart';
import '../../design_system/components.dart';
import '../../design_system/mma_theme.dart';
import '../../domain/training.dart';
import 'package:flutter_gen/gen_l10n/app_localizations.dart';
import 'training_controller.dart';

extension TrainingL10n on TrainingProgram {
  /// Server-provided localized name wins; the client catalog wording is only
  /// a fallback for the mock repository.
  String name(AppLocalizations l10n) => serverName ?? switch (id) {
        'boxingBasics' => l10n.trainingBoxingBasics,
        'boxingCombos' => l10n.trainingBoxingCombos,
        'kickWork' => l10n.trainingKickWork,
        'clinchStriking' => l10n.trainingClinchStriking,
        'footwork' => l10n.trainingFootwork,
        'submissions' => l10n.trainingSubmissions,
        'groundDefense' => l10n.trainingGroundDefense,
        'topGame' => l10n.trainingTopGame,
        'takedownEntries' => l10n.trainingTakedownEntries,
        'takedownDefense' => l10n.trainingTakedownDefense,
        'cardioBase' => l10n.trainingCardioBase,
        'strengthWork' => l10n.trainingStrengthWork,
        'explosivePower' => l10n.trainingExplosivePower,
        'fightIq' => l10n.trainingFightIq,
        'sparringDrills' => l10n.trainingSparringDrills,
        _ => id,
      };

  String description(AppLocalizations l10n) => switch (id) {
        'boxingBasics' => l10n.trainingBoxingBasicsDesc,
        'boxingCombos' => l10n.trainingBoxingCombosDesc,
        'kickWork' => l10n.trainingKickWorkDesc,
        'clinchStriking' => l10n.trainingClinchStrikingDesc,
        'footwork' => l10n.trainingFootworkDesc,
        'submissions' => l10n.trainingSubmissionsDesc,
        'groundDefense' => l10n.trainingGroundDefenseDesc,
        'topGame' => l10n.trainingTopGameDesc,
        'takedownEntries' => l10n.trainingTakedownEntriesDesc,
        'takedownDefense' => l10n.trainingTakedownDefenseDesc,
        'cardioBase' => l10n.trainingCardioBaseDesc,
        'strengthWork' => l10n.trainingStrengthWorkDesc,
        'explosivePower' => l10n.trainingExplosivePowerDesc,
        'fightIq' => l10n.trainingFightIqDesc,
        'sparringDrills' => l10n.trainingSparringDrillsDesc,
        _ => '',
      };
}

String _categoryLabel(TrainingCategory category, AppLocalizations l10n) =>
    switch (category) {
      TrainingCategory.striking => l10n.categoryStriking,
      TrainingCategory.grappling => l10n.categoryGrappling,
      TrainingCategory.wrestling => l10n.categoryWrestling,
      TrainingCategory.physical => l10n.categoryPhysical,
      TrainingCategory.mental => l10n.categoryMental,
    };

/// Training screen (docs/roadmap.md, Этап 3):
/// home/gym choice, training tree (~15 programs), coach's word after a
/// session, technical cooldown state on the action button.
class TrainingScreen extends ConsumerWidget {
  const TrainingScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final stateAsync = ref.watch(trainingControllerProvider);

    return Scaffold(
      appBar: AppBar(title: Text(l10n.trainingTitle)),
      body: SafeArea(
        child: stateAsync.when(
          loading: () => const LoadingView(),
          error: (error, _) => ErrorView(
            message: l10n.commonError,
            retryLabel: l10n.commonRetry,
            onRetry: () => ref.invalidate(trainingControllerProvider),
          ),
          data: (state) => _TrainingBody(state: state),
        ),
      ),
    );
  }
}

class _TrainingBody extends ConsumerStatefulWidget {
  const _TrainingBody({required this.state});

  final TrainingUiState state;

  @override
  ConsumerState<_TrainingBody> createState() => _TrainingBodyState();
}

class _TrainingBodyState extends ConsumerState<_TrainingBody> {
  String? _selectedId;
  bool _submitting = false;
  String? _error;
  Timer? _ticker;

  @override
  void initState() {
    super.initState();
    // One-second rebuilds keep the cooldown label honest while it counts.
    _ticker = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted &&
          _cooldownSecondsLeft(widget.state.cooldownUntil) > 0) {
        setState(() {});
      }
    });
  }

  @override
  void dispose() {
    _ticker?.cancel();
    super.dispose();
  }

  Future<void> _submit() async {
    final id = _selectedId;
    if (id == null || _submitting) return;
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      await ref.read(trainingControllerProvider.notifier).submit(id);
    } on ApiException catch (error) {
      if (!mounted) return;
      if (error.code == 'cooldown') {
        // No banner for cooldown: the action button already carries the
        // honest server countdown (retry_after) — a second label would
        // duplicate it with a stale value.
        return;
      }
      final l10n = context.l10n;
      final String message;
      if (error.code == 'injured') {
        message = l10n.conditionInjured;
      } else {
        message = l10n.commonError;
      }
      setState(() => _error = message);
    } on Object {
      if (!mounted) return;
      setState(() => _error = context.l10n.commonError);
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final state = widget.state;
    final cooldownLeft = _cooldownSecondsLeft(state.cooldownUntil);

    final grouped = <TrainingCategory, List<TrainingProgram>>{};
    for (final program in state.programs) {
      grouped.putIfAbsent(program.category, () => []).add(program);
    }

    return RefreshIndicator(
      color: DsColors.accent,
      onRefresh: () async {
        ref.invalidate(trainingControllerProvider);
      },
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.all(DsSpacing.l),
        children: [
          // Place choice — every session (docs/vision.md §1.3).
          Row(
            children: [
              Expanded(
                child: _PlaceCard(
                  title: l10n.placeHome,
                  subtitle: l10n.placeHomeDesc,
                  icon: Icons.home_outlined,
                  selected: state.place == TrainingPlace.home,
                  onTap: () => ref
                      .read(trainingControllerProvider.notifier)
                      .setPlace(TrainingPlace.home),
                ),
              ),
              const SizedBox(width: DsSpacing.m),
              Expanded(
                child: _PlaceCard(
                  title: l10n.placeGym,
                  subtitle: l10n.placeGymDesc,
                  icon: Icons.location_city_outlined,
                  selected: state.place == TrainingPlace.gym,
                  onTap: () => ref
                      .read(trainingControllerProvider.notifier)
                      .setPlace(TrainingPlace.gym),
                ),
              ),
            ],
          ),
          const SizedBox(height: DsSpacing.xl),
          DsSectionHeader(title: l10n.trainingTreeTitle),
          for (final category in TrainingCategory.values) ...[
            Padding(
              padding: const EdgeInsets.only(top: DsSpacing.s, bottom: DsSpacing.s),
              child: Text(
                _categoryLabel(category, l10n).toUpperCase(),
                style: DsTypography.overline,
              ),
            ),
            for (final program in grouped[category] ?? const <TrainingProgram>[])
              _ProgramTile(
                program: program,
                atGym: state.place == TrainingPlace.gym,
                selected: _selectedId == program.id,
                onSelect: () => setState(() => _selectedId = program.id),
              ),
            const SizedBox(height: DsSpacing.s),
          ],
          if (state.coachNote != null) ...[
            const SizedBox(height: DsSpacing.l),
            CoachQuoteCard(title: l10n.coachSays, text: state.coachNote!),
          ],
          if (state.injuryNote != null) ...[
            const SizedBox(height: DsSpacing.m),
            DsCard(
              borderColor: DsColors.conditionInjured,
              child: Row(
                children: [
                  const Icon(Icons.healing, color: DsColors.conditionInjured),
                  const SizedBox(width: DsSpacing.m),
                  Expanded(
                    child: Text(
                      l10n.conditionInjuredDesc(state.injuryDays ?? 0),
                      style: DsTypography.bodySecondary,
                    ),
                  ),
                ],
              ),
            ),
          ],
          if (_error != null) ...[
            const SizedBox(height: DsSpacing.m),
            Text(_error!, style: DsTypography.caption.copyWith(color: DsColors.danger)),
          ],
          const SizedBox(height: DsSpacing.xl),
          DsPrimaryButton(
            label: cooldownLeft > 0
                ? l10n.cooldownWaiting(cooldownLeft)
                : state.coachNote != null
                    ? l10n.trainingDone
                    : l10n.actionTrain,
            enabled: _selectedId != null && cooldownLeft <= 0 && !_submitting,
            progress: _submitting,
            onPressed: _submit,
          ),
        ],
      ),
    );
  }

  int _cooldownSecondsLeft(DateTime? until) {
    if (until == null) return 0;
    final left = until.difference(DateTime.now()).inSeconds;
    return left > 0 ? left : 0;
  }
}

class _PlaceCard extends StatelessWidget {
  const _PlaceCard({
    required this.title,
    required this.subtitle,
    required this.icon,
    required this.selected,
    required this.onTap,
  });

  final String title;
  final String subtitle;
  final IconData icon;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: onTap,
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 150),
        padding: const EdgeInsets.all(DsSpacing.l),
        decoration: BoxDecoration(
          color: selected ? DsColors.surfaceHigh : DsColors.surface,
          borderRadius: BorderRadius.circular(DsRadius.card),
          border: Border.all(
            color: selected ? DsColors.accent : DsColors.stroke,
            width: selected ? 1.5 : 1,
          ),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(icon, color: selected ? DsColors.accent : DsColors.textSecondary),
            const SizedBox(height: DsSpacing.s),
            Text(title, style: DsTypography.title),
            const SizedBox(height: DsSpacing.xs),
            Text(subtitle, style: DsTypography.caption),
          ],
        ),
      ),
    );
  }
}

class _ProgramTile extends StatelessWidget {
  const _ProgramTile({
    required this.program,
    required this.atGym,
    required this.selected,
    required this.onSelect,
  });

  final TrainingProgram program;
  final bool atGym;
  final bool selected;
  final VoidCallback onSelect;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final disabled = program.gymOnly && !atGym;
    return Opacity(
      opacity: disabled ? 0.45 : 1,
      child: Padding(
        padding: const EdgeInsets.only(bottom: DsSpacing.s),
        child: GestureDetector(
          onTap: disabled ? null : onSelect,
          child: Container(
            padding: const EdgeInsets.all(DsSpacing.l),
            decoration: BoxDecoration(
              color: selected ? DsColors.surfaceHigh : DsColors.surface,
              borderRadius: BorderRadius.circular(DsRadius.button),
              border: Border.all(
                color: selected ? DsColors.accent : DsColors.stroke,
              ),
            ),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(program.name(l10n), style: DsTypography.title),
                      const SizedBox(height: DsSpacing.xs),
                      Text(
                        disabled
                            ? l10n.placeGym
                            : program.description(l10n),
                        style: DsTypography.caption,
                      ),
                    ],
                  ),
                ),
                if (program.gymOnly)
                  const Icon(Icons.location_city,
                      size: 18, color: DsColors.textMuted),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
