import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../api/api_exception.dart';
import '../../api/providers.dart';
import '../../app/app.dart';
import '../../design_system/components.dart';
import '../../design_system/mma_theme.dart';
import '../../domain/gym.dart';
import 'package:flutter_gen/gen_l10n/app_localizations.dart';

/// Gym tab (docs/vision.md §1.4, MVP base): create/join, roster, today's
/// activity (qualitative), specialization, invites, gym leaderboard.
/// No percentages — the server maps activity_ratio to wording.
class GymTab extends ConsumerStatefulWidget {
  const GymTab({super.key});

  @override
  ConsumerState<GymTab> createState() => _GymTabState();
}

class _GymTabState extends ConsumerState<GymTab> {
  Gym? _gym;
  bool _loading = true;
  Object? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final gym = await ref.read(gymRepositoryProvider).getMyGym();
      if (!mounted) return;
      setState(() => _gym = gym);
    } on Object {
      if (!mounted) return;
      setState(() => _error = const ApiException('unknown'));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _leave() async {
    await ref.read(gymRepositoryProvider).leaveGym();
    await _load();
    await ref.read(sessionControllerProvider.notifier).refresh();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    if (_loading) return const LoadingView();
    if (_error != null) {
      return ErrorView(
        message: l10n.commonError,
        retryLabel: l10n.commonRetry,
        onRetry: _load,
      );
    }
    final gym = _gym;
    if (gym == null) return _NoGymView(onChanged: _load);
    final myId =
        ref.watch(sessionControllerProvider).value?.id;
    return _GymView(gym: gym, myPlayerId: myId, onLeave: _leave, onChanged: _load);
  }
}

extension GymSpecializationL10n on GymSpecialization {
  String label(AppLocalizations l10n) => switch (this) {
        GymSpecialization.boxing => l10n.specBoxing,
        GymSpecialization.wrestling => l10n.specWrestling,
        GymSpecialization.grappling => l10n.specGrappling,
        GymSpecialization.conditioning => l10n.specConditioning,
      };
}

// --- No gym: create or join ---------------------------------------------------

class _NoGymView extends ConsumerStatefulWidget {
  const _NoGymView({required this.onChanged});

  final VoidCallback onChanged;

  @override
  ConsumerState<_NoGymView> createState() => _NoGymViewState();
}

class _NoGymViewState extends ConsumerState<_NoGymView> {
  final TextEditingController _nameController = TextEditingController();
  final TextEditingController _codeController = TextEditingController();
  GymSpecialization _spec = GymSpecialization.boxing;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _nameController.dispose();
    _codeController.dispose();
    super.dispose();
  }

  Future<void> _create() async {
    if (_busy || _nameController.text.trim().isEmpty) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref
          .read(gymRepositoryProvider)
          .createGym(_nameController.text.trim(), _spec);
      widget.onChanged();
    } on Object {
      setState(() => _error = context.l10n.commonError);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _join() async {
    if (_busy || _codeController.text.trim().isEmpty) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref
          .read(gymRepositoryProvider)
          .joinByInvite(_codeController.text.trim());
      widget.onChanged();
    } on ApiException {
      setState(() => _error = context.l10n.commonError);
    } on Object {
      setState(() => _error = context.l10n.commonError);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return ListView(
      padding: const EdgeInsets.all(DsSpacing.l),
      children: [
        DsSectionHeader(title: l10n.gymNoGymTitle, subtitle: l10n.gymNoGymBody),
        DsCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(l10n.gymCreate, style: DsTypography.title),
              const SizedBox(height: DsSpacing.l),
              TextField(
                controller: _nameController,
                decoration: InputDecoration(
                  labelText: l10n.gymNameLabel,
                ),
              ),
              const SizedBox(height: DsSpacing.l),
              Text(l10n.gymSpecLabel, style: DsTypography.caption),
              const SizedBox(height: DsSpacing.s),
              Wrap(
                spacing: DsSpacing.s,
                runSpacing: DsSpacing.s,
                children: [
                  for (final spec in GymSpecialization.values)
                    ChoiceChip(
                      label: Text(spec.label(l10n)),
                      selected: _spec == spec,
                      onSelected: (_) => setState(() => _spec = spec),
                      selectedColor: DsColors.accentDim,
                      labelStyle: DsTypography.caption.copyWith(
                        color: _spec == spec ? Colors.white : DsColors.textSecondary,
                      ),
                      side: BorderSide(
                        color: _spec == spec ? DsColors.accent : DsColors.stroke,
                      ),
                    ),
                ],
              ),
              const SizedBox(height: DsSpacing.l),
              DsPrimaryButton(
                label: l10n.gymCreate,
                progress: _busy,
                onPressed: _create,
              ),
            ],
          ),
        ),
        const SizedBox(height: DsSpacing.l),
        DsCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(l10n.gymJoin, style: DsTypography.title),
              const SizedBox(height: DsSpacing.l),
              TextField(
                controller: _codeController,
                decoration: InputDecoration(
                  labelText: l10n.gymJoinCodeLabel,
                ),
              ),
              const SizedBox(height: DsSpacing.l),
              DsSecondaryButton(label: l10n.gymJoin, onPressed: _join),
            ],
          ),
        ),
        if (_error != null) ...[
          const SizedBox(height: DsSpacing.m),
          Text(
            _error!,
            style: DsTypography.caption.copyWith(color: DsColors.danger),
          ),
        ],
      ],
    );
  }
}

// --- Existing gym --------------------------------------------------------------

class _GymView extends StatelessWidget {
  const _GymView({
    required this.gym,
    required this.onLeave,
    required this.onChanged,
    this.myPlayerId,
  });

  final Gym gym;
  final String? myPlayerId;
  final Future<void> Function() onLeave;
  final VoidCallback onChanged;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return ListView(
      padding: const EdgeInsets.all(DsSpacing.l),
      children: [
        DsCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(gym.name, style: DsTypography.headline),
                  ),
                  QualitativeChip(
                    label: gym.specialization.label(l10n),
                    color: DsColors.gold,
                  ),
                ],
              ),
              const SizedBox(height: DsSpacing.m),
              Text(l10n.gymActivityTitle, style: DsTypography.overline),
              const SizedBox(height: DsSpacing.s),
              Text(
                switch (gym.activity) {
                  GymActivity.high => l10n.gymActivityHigh,
                  GymActivity.medium => l10n.gymActivityMedium,
                  GymActivity.low => l10n.gymActivityLow,
                },
                style: DsTypography.bodySecondary,
              ),
              const SizedBox(height: DsSpacing.s),
              QualitativeChip(
                label: switch (gym.bonusLevel) {
                  GymBonusLevel.best => l10n.gymBonusBest,
                  GymBonusLevel.partial => l10n.gymBonusPartial,
                  GymBonusLevel.none => l10n.gymBonusNone,
                },
                color: switch (gym.bonusLevel) {
                  GymBonusLevel.best => DsColors.conditionFresh,
                  GymBonusLevel.partial => DsColors.conditionTired,
                  GymBonusLevel.none => DsColors.textMuted,
                },
              ),
              const SizedBox(height: DsSpacing.m),
              Text(
                l10n.gymInviteCode(gym.inviteCode),
                style: DsTypography.caption.copyWith(color: DsColors.gold),
              ),
            ],
          ),
        ),
        const SizedBox(height: DsSpacing.xl),
        Text(l10n.gymMembers, style: DsTypography.overline),
        const SizedBox(height: DsSpacing.s),
        for (final member in gym.members)
          _MemberTile(member: member, isMe: member.id == myPlayerId),
        const SizedBox(height: DsSpacing.xl),
        const _GymLeaderboardCard(),
        const SizedBox(height: DsSpacing.xl),
        DsSecondaryButton(label: l10n.gymLeave, onPressed: onLeave),
      ],
    );
  }


}

class _MemberTile extends StatelessWidget {
  const _MemberTile({required this.member, required this.isMe});

  final GymMember member;
  final bool isMe;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Padding(
      padding: const EdgeInsets.only(bottom: DsSpacing.s),
      child: DsCard(
        padding: const EdgeInsets.symmetric(
          horizontal: DsSpacing.l,
          vertical: DsSpacing.m,
        ),
        child: Row(
          children: [
            Expanded(
              child: Row(
                children: [
                  Text(member.name, style: DsTypography.title),
                  if (member.isCaptain) ...[
                    const SizedBox(width: DsSpacing.s),
                    QualitativeChip(
                      label: l10n.gymCaptain,
                      color: DsColors.gold,
                    ),
                  ],
                  if (isMe) ...[
                    const SizedBox(width: DsSpacing.s),
                    QualitativeChip(label: l10n.gymYouLabel, color: DsColors.info),
                  ],
                ],
              ),
            ),
            if (member.recordLine != null)
              Text(
                member.recordLine!,
                style: DsTypography.caption.copyWith(color: DsColors.textMuted),
              ),
            const SizedBox(width: DsSpacing.s),
            Icon(
              member.trainedToday ? Icons.check_circle : Icons.radio_button_unchecked,
              size: 18,
              color: member.trainedToday
                  ? DsColors.conditionFresh
                  : DsColors.textDisabled,
            ),
          ],
        ),
      ),
    );
  }
}

class _GymLeaderboardCard extends ConsumerStatefulWidget {
  const _GymLeaderboardCard();

  @override
  ConsumerState<_GymLeaderboardCard> createState() => _GymLeaderboardCardState();
}

class _GymLeaderboardCardState extends ConsumerState<_GymLeaderboardCard> {
  late final Future<List<GymLeaderboardEntry>> _future =
      ref.read(gymRepositoryProvider).getLeaderboard();

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return DsCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(l10n.gymLeaderboardTitle, style: DsTypography.title),
          const SizedBox(height: DsSpacing.m),
          FutureBuilder<List<GymLeaderboardEntry>>(
            future: _future,
            builder: (context, snapshot) {
              final entries = snapshot.data;
              if (entries == null) {
                return Text(l10n.commonLoading, style: DsTypography.caption);
              }
              return Column(
                children: [
                  for (final entry in entries)
                    Padding(
                      padding: const EdgeInsets.only(bottom: DsSpacing.s),
                      child: Row(
                        children: [
                          SizedBox(
                            width: 28,
                            child: Text(
                              '${entry.position}',
                              style: DsTypography.title
                                  .copyWith(color: DsColors.textMuted),
                            ),
                          ),
                          Expanded(
                            child: Text(
                              entry.isMine
                                  ? '${entry.name} (${l10n.gymYouLabel})'
                                  : entry.name,
                              style: DsTypography.body,
                            ),
                          ),
                          Text(
                            '${entry.memberCount}',
                            style: DsTypography.caption,
                          ),
                        ],
                      ),
                    ),
                ],
              );
            },
          ),
        ],
      ),
    );
  }
}
