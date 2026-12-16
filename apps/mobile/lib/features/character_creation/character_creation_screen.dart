import 'package:flutter/material.dart';
import '../../api/providers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app.dart';
import '../../design_system/components.dart';
import '../../design_system/mma_theme.dart';
import '../../domain/character.dart';
import 'package:flutter_gen/gen_l10n/app_localizations.dart';

// --- Enum localization helpers (labels stay qualitative, no numbers). -------

extension BackgroundL10n on BackgroundId {
  String label(AppLocalizations l10n) => switch (this) {
        BackgroundId.boxing => l10n.backgroundBoxing,
        BackgroundId.wrestling => l10n.backgroundWrestling,
        BackgroundId.muayThai => l10n.backgroundMuayThai,
        BackgroundId.bjj => l10n.backgroundBjj,
        BackgroundId.sambo => l10n.backgroundSambo,
        BackgroundId.karate => l10n.backgroundKarate,
        BackgroundId.street => l10n.backgroundStreet,
      };

  String description(AppLocalizations l10n) => switch (this) {
        BackgroundId.boxing => l10n.backgroundBoxingDesc,
        BackgroundId.wrestling => l10n.backgroundWrestlingDesc,
        BackgroundId.muayThai => l10n.backgroundMuayThaiDesc,
        BackgroundId.bjj => l10n.backgroundBjjDesc,
        BackgroundId.sambo => l10n.backgroundSamboDesc,
        BackgroundId.karate => l10n.backgroundKarateDesc,
        BackgroundId.street => l10n.backgroundStreetDesc,
      };
}

extension TraitL10n on TraitId {
  String label(AppLocalizations l10n) => switch (this) {
        TraitId.longArms => l10n.traitLongArms,
        TraitId.ironJaw => l10n.traitIronJaw,
        TraitId.heavyHands => l10n.traitHeavyHands,
        TraitId.engine => l10n.traitEngine,
        TraitId.fastLegs => l10n.traitFastLegs,
        TraitId.wrestlingBase => l10n.traitWrestlingBase,
        TraitId.flexibility => l10n.traitFlexibility,
        TraitId.iceVeins => l10n.traitIceVeins,
      };

  String description(AppLocalizations l10n) => switch (this) {
        TraitId.longArms => l10n.traitLongArmsDesc,
        TraitId.ironJaw => l10n.traitIronJawDesc,
        TraitId.heavyHands => l10n.traitHeavyHandsDesc,
        TraitId.engine => l10n.traitEngineDesc,
        TraitId.fastLegs => l10n.traitFastLegsDesc,
        TraitId.wrestlingBase => l10n.traitWrestlingBaseDesc,
        TraitId.flexibility => l10n.traitFlexibilityDesc,
        TraitId.iceVeins => l10n.traitIceVeinsDesc,
      };
}

extension FightStyleL10n on FightStyleId {
  String label(AppLocalizations l10n) => switch (this) {
        FightStyleId.striker => l10n.styleStriker,
        FightStyleId.wrestler => l10n.styleWrestler,
        FightStyleId.universal => l10n.styleUniversal,
      };

  String description(AppLocalizations l10n) => switch (this) {
        FightStyleId.striker => l10n.styleStrikerDesc,
        FightStyleId.wrestler => l10n.styleWrestlerDesc,
        FightStyleId.universal => l10n.styleUniversalDesc,
      };
}

extension PointDirectionL10n on PointDirection {
  String label(AppLocalizations l10n) => switch (this) {
        PointDirection.striking => l10n.directionStriking,
        PointDirection.grappling => l10n.directionGrappling,
        PointDirection.wrestling => l10n.directionWrestling,
        PointDirection.physical => l10n.directionPhysical,
        PointDirection.mental => l10n.directionMental,
      };

  String description(AppLocalizations l10n) => switch (this) {
        PointDirection.striking => l10n.directionStrikingDesc,
        PointDirection.grappling => l10n.directionGrapplingDesc,
        PointDirection.wrestling => l10n.directionWrestlingDesc,
        PointDirection.physical => l10n.directionPhysicalDesc,
        PointDirection.mental => l10n.directionMentalDesc,
      };
}

// --- Draft state ------------------------------------------------------------

const int kTotalPoints = 10;
const int kMaxTraits = 2;

/// Creation wizard draft. The point budget is a creation-time allocation;
/// the resulting characteristics are never shown or sent back as numbers.
class CreationDraft {
  CreationDraft() : points = {for (final d in PointDirection.values) d: 0};

  String name = '';
  BackgroundId? background;
  final Set<TraitId> traits = {};
  final Map<PointDirection, int> points;
  FightStyleId? style;

  int get pointsLeft =>
      kTotalPoints - points.values.fold(0, (sum, p) => sum + p);

  bool get isValid =>
      name.trim().isNotEmpty &&
      background != null &&
      traits.isNotEmpty &&
      pointsLeft == 0 &&
      style != null;

  CreateFighterRequest toRequest() => CreateFighterRequest(
        name: name.trim(),
        background: background!,
        traits: List.of(traits),
        points: Map.of(points),
        style: style!,
      );
}

/// Character creation (docs/vision.md §1.1 step 2, §1.3):
/// always 20 years old; background; up to 2 traits; 10 points; style.
class CharacterCreationScreen extends ConsumerStatefulWidget {
  const CharacterCreationScreen({required this.onCompleted, super.key});

  final void Function(FighterProfile profile) onCompleted;

  @override
  ConsumerState<CharacterCreationScreen> createState() =>
      _CharacterCreationScreenState();
}

class _CharacterCreationScreenState
    extends ConsumerState<CharacterCreationScreen> {
  final CreationDraft _draft = CreationDraft();
  int _step = 0;
  bool _submitting = false;
  String? _error;

  static const int _stepCount = 5;

  void _refresh() => setState(() {});

  bool get _canProceed => switch (_step) {
        0 => _draft.name.trim().isNotEmpty,
        1 => _draft.background != null,
        2 => _draft.traits.isNotEmpty,
        3 => true, // points can be left for later steps of this step page
        4 => _draft.style != null,
        _ => false,
      };

  Future<void> _submit() async {
    if (!_draft.isValid || _submitting) return;
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      final profile = await ref
          .read(characterRepositoryProvider)
          .createFighter(_draft.toRequest());
      widget.onCompleted(profile);
    } on Object {
      setState(() {
        _submitting = false;
        _error = context.l10n.commonError;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final stepTitles = [
      l10n.createStepIdentity,
      l10n.createStepBackground,
      l10n.createStepTraits,
      l10n.createStepPoints,
      l10n.createStepStyle,
    ];

    return Scaffold(
      appBar: AppBar(title: Text(l10n.createTitle)),
      body: SafeArea(
        child: Column(
          children: [
            _StepIndicator(
              titles: stepTitles,
              current: _step,
            ),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: DsSpacing.l),
                child: AnimatedSwitcher(
                  duration: const Duration(milliseconds: 250),
                  child: KeyedSubtree(
                    key: ValueKey<int>(_step),
                    child: switch (_step) {
                      0 => _IdentityStep(draft: _draft, onChanged: _refresh),
                      1 => _BackgroundStep(draft: _draft, onChanged: _refresh),
                      2 => _TraitsStep(draft: _draft, onChanged: _refresh),
                      3 => _PointsStep(draft: _draft, onChanged: _refresh),
                      _ => _StyleStep(draft: _draft, onChanged: _refresh),
                    },
                  ),
                ),
              ),
            ),
            if (_error != null)
              Padding(
                padding: const EdgeInsets.only(bottom: DsSpacing.s),
                child: Text(_error!, style: DsTypography.caption),
              ),
            Padding(
              padding: const EdgeInsets.all(DsSpacing.l),
              child: Row(
                children: [
                  if (_step > 0)
                    SizedBox(
                      width: 110,
                      child: DsSecondaryButton(
                        label: l10n.commonBack,
                        onPressed: () => setState(() => _step--),
                      ),
                    ),
                  const Spacer(),
                  SizedBox(
                    width: 180,
                    child: DsPrimaryButton(
                      label: _step == _stepCount - 1
                          ? l10n.createFinish
                          : l10n.commonNext,
                      progress: _submitting,
                      enabled: _canProceed && (_step < _stepCount - 1 || _draft.isValid),
                      onPressed: () {
                        if (_step < _stepCount - 1) {
                          setState(() => _step++);
                        } else {
                          _submit();
                        }
                      },
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _StepIndicator extends StatelessWidget {
  const _StepIndicator({required this.titles, required this.current});

  final List<String> titles;
  final int current;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: DsSpacing.l),
      child: Row(
        children: [
          for (var i = 0; i < titles.length; i++) ...[
            if (i > 0)
              Expanded(
                child: Container(
                  height: 2,
                  color: i <= current ? DsColors.accent : DsColors.stroke,
                ),
              ),
            Container(
              width: 26,
              height: 26,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: i <= current ? DsColors.accent : DsColors.surfaceHigh,
              ),
              child: Text(
                '${i + 1}',
                style: DsTypography.caption.copyWith(
                  color: i <= current ? Colors.white : DsColors.textMuted,
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

// --- Step 0: identity --------------------------------------------------------

class _IdentityStep extends StatelessWidget {
  const _IdentityStep({required this.draft, required this.onChanged});

  final CreationDraft draft;
  final VoidCallback onChanged;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return ListView(
      key: const ValueKey<String>('identity'),
      padding: const EdgeInsets.symmetric(vertical: DsSpacing.l),
      children: [
        DsSectionHeader(title: l10n.createStepIdentity),
        DsCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              QualitativeChip(
                label: l10n.createAgeBadge,
                color: DsColors.gold,
              ),
              const SizedBox(height: DsSpacing.s),
              Text(l10n.createAgeNote, style: DsTypography.bodySecondary),
              const SizedBox(height: DsSpacing.l),
              Text(l10n.createNameLabel, style: DsTypography.caption),
              const SizedBox(height: DsSpacing.s),
              TextField(
                onChanged: (value) {
                  draft.name = value;
                  onChanged();
                },
                decoration: InputDecoration(
                  hintText: l10n.createNameHint,
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

// --- Step 1: background ------------------------------------------------------

class _BackgroundStep extends StatelessWidget {
  const _BackgroundStep({required this.draft, required this.onChanged});

  final CreationDraft draft;
  final VoidCallback onChanged;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return ListView(
      padding: const EdgeInsets.symmetric(vertical: DsSpacing.l),
      children: [
        DsSectionHeader(title: l10n.createStepBackground),
        for (final bg in BackgroundId.values)
          Padding(
            padding: const EdgeInsets.only(bottom: DsSpacing.m),
            child: _SelectableCard(
              selected: draft.background == bg,
              title: bg.label(l10n),
              subtitle: bg.description(l10n),
              onTap: () {
                draft.background = bg;
                onChanged();
              },
            ),
          ),
      ],
    );
  }
}

// --- Step 2: traits ----------------------------------------------------------

class _TraitsStep extends StatelessWidget {
  const _TraitsStep({required this.draft, required this.onChanged});

  final CreationDraft draft;
  final VoidCallback onChanged;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return ListView(
      padding: const EdgeInsets.symmetric(vertical: DsSpacing.l),
      children: [
        DsSectionHeader(title: l10n.traitsTitle, subtitle: l10n.traitsHint),
        Padding(
          padding: const EdgeInsets.only(bottom: DsSpacing.m),
          child: Text(
            l10n.traitsCountLabel(draft.traits.length),
            style: DsTypography.caption,
          ),
        ),
        for (final trait in TraitId.values)
          Padding(
            padding: const EdgeInsets.only(bottom: DsSpacing.m),
            child: _SelectableCard(
              selected: draft.traits.contains(trait),
              title: trait.label(l10n),
              subtitle: trait.description(l10n),
              onTap: () {
                if (draft.traits.contains(trait)) {
                  draft.traits.remove(trait);
                } else if (draft.traits.length < kMaxTraits) {
                  draft.traits.add(trait);
                }
                onChanged();
              },
            ),
          ),
      ],
    );
  }
}

// --- Step 3: point allocation (qualitative directions) -----------------------

class _PointsStep extends StatelessWidget {
  const _PointsStep({required this.draft, required this.onChanged});

  final CreationDraft draft;
  final VoidCallback onChanged;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return ListView(
      padding: const EdgeInsets.symmetric(vertical: DsSpacing.l),
      children: [
        DsSectionHeader(title: l10n.pointsTitle, subtitle: l10n.pointsHint),
        DsCard(
          padding: const EdgeInsets.symmetric(
            horizontal: DsSpacing.l,
            vertical: DsSpacing.m,
          ),
          child: Text(
            l10n.pointsRemaining(draft.pointsLeft),
            style: DsTypography.title.copyWith(color: DsColors.gold),
          ),
        ),
        const SizedBox(height: DsSpacing.m),
        for (final direction in PointDirection.values)
          Padding(
            padding: const EdgeInsets.only(bottom: DsSpacing.m),
            child: _PointDirectionRow(
              direction: direction,
              allocated: draft.points[direction] ?? 0,
              canAdd: draft.pointsLeft > 0,
              canRemove: (draft.points[direction] ?? 0) > 0,
              onAdd: () {
                draft.points[direction] =
                    (draft.points[direction] ?? 0) + 1;
                onChanged();
              },
              onRemove: () {
                draft.points[direction] =
                    (draft.points[direction] ?? 0) - 1;
                onChanged();
              },
            ),
          ),
      ],
    );
  }
}

class _PointDirectionRow extends StatelessWidget {
  const _PointDirectionRow({
    required this.direction,
    required this.allocated,
    required this.canAdd,
    required this.canRemove,
    required this.onAdd,
    required this.onRemove,
  });

  final PointDirection direction;
  final int allocated;
  final bool canAdd;
  final bool canRemove;
  final VoidCallback onAdd;
  final VoidCallback onRemove;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return DsCard(
      padding: const EdgeInsets.all(DsSpacing.l),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(direction.label(l10n), style: DsTypography.title),
              ),
              IconButton(
                onPressed: canRemove ? onRemove : null,
                icon: const Icon(Icons.remove),
                color: DsColors.textSecondary,
              ),
              Text(
                '$allocated',
                style: DsTypography.title,
              ),
              IconButton(
                onPressed: canAdd ? onAdd : null,
                icon: const Icon(Icons.add),
                color: DsColors.accent,
              ),
            ],
          ),
          Text(direction.description(l10n), style: DsTypography.bodySecondary),
        ],
      ),
    );
  }
}

// --- Step 4: style ------------------------------------------------------------

class _StyleStep extends StatelessWidget {
  const _StyleStep({required this.draft, required this.onChanged});

  final CreationDraft draft;
  final VoidCallback onChanged;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return ListView(
      padding: const EdgeInsets.symmetric(vertical: DsSpacing.l),
      children: [
        DsSectionHeader(title: l10n.styleTitle, subtitle: l10n.styleHint),
        for (final style in FightStyleId.values)
          Padding(
            padding: const EdgeInsets.only(bottom: DsSpacing.m),
            child: _SelectableCard(
              selected: draft.style == style,
              title: style.label(l10n),
              subtitle: style.description(l10n),
              onTap: () {
                draft.style = style;
                onChanged();
              },
            ),
          ),
      ],
    );
  }
}

// --- Shared selectable option card -------------------------------------------

class _SelectableCard extends StatelessWidget {
  const _SelectableCard({
    required this.selected,
    required this.title,
    required this.subtitle,
    required this.onTap,
  });

  final bool selected;
  final String title;
  final String subtitle;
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
            Row(
              children: [
                Expanded(
                  child: Text(title, style: DsTypography.title),
                ),
                if (selected)
                  const Icon(Icons.check_circle, color: DsColors.accent, size: 20),
              ],
            ),
            const SizedBox(height: DsSpacing.s),
            Text(subtitle, style: DsTypography.bodySecondary),
          ],
        ),
      ),
    );
  }
}
