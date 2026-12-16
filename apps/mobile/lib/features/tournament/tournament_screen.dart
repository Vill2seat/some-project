import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../../api/api_exception.dart';
import '../../api/providers.dart';
import '../../app/app.dart';
import '../../design_system/components.dart';
import '../../design_system/mma_theme.dart';
import '../../domain/tournament.dart';
import 'package:flutter_gen/gen_l10n/app_localizations.dart';
import '../fight/fight_screen.dart';

extension TournamentTacticL10n on TournamentTactic {
  String label(AppLocalizations l10n) => switch (this) {
        TournamentTactic.balanced => l10n.tacticsBalanced,
        TournamentTactic.aggressive => l10n.tacticsAggressive,
        TournamentTactic.defensive => l10n.tacticsDefensive,
        TournamentTactic.wrestling => l10n.tacticsWrestling,
      };

  String description(AppLocalizations l10n) => switch (this) {
        TournamentTactic.balanced => l10n.tacticsBalancedDesc,
        TournamentTactic.aggressive => l10n.tacticsAggressiveDesc,
        TournamentTactic.defensive => l10n.tacticsDefensiveDesc,
        TournamentTactic.wrestling => l10n.tacticsWrestlingDesc,
      };
}

/// Tournament tab (docs/roadmap.md, Этап 3): nearest tournament, the
/// registration window (~a month, hard close — the countdown is honest
/// information, not a FOMO device), one-time tactic choice, bracket.
class TournamentTab extends ConsumerStatefulWidget {
  const TournamentTab({super.key});

  @override
  ConsumerState<TournamentTab> createState() => _TournamentTabState();
}

class _TournamentTabState extends ConsumerState<TournamentTab> {
  Tournament? _tournament;
  bool _loading = true;
  bool _busy = false;
  Object? _error;
  Timer? _ticker;

  @override
  void initState() {
    super.initState();
    _load();
    // Keeps the deadline clock truthful while the tab is open.
    _ticker = Timer.periodic(const Duration(seconds: 30), (_) {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    _ticker?.cancel();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final tournament =
          await ref.read(tournamentRepositoryProvider).getCurrent();
      if (!mounted) return;
      setState(() => _tournament = tournament);
    } on Object {
      if (!mounted) return;
      setState(() => _error = const ApiException('unknown'));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _register() async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final tournament =
          await ref.read(tournamentRepositoryProvider).register();
      if (!mounted) return;
      setState(() => _tournament = tournament);
    } on Object {
      if (mounted) await _load();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _setTactic(TournamentTactic tactic) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final tournament =
          await ref.read(tournamentRepositoryProvider).setTactic(tactic);
      if (!mounted) return;
      setState(() {
        _tournament = tournament;
      });
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(context.l10n.tacticsSaved)),
        );
      }
    } on Object {
      if (mounted) await _load();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    if (_loading && _tournament == null) return const LoadingView();
    if (_error != null && _tournament == null) {
      return ErrorView(
        message: l10n.commonError,
        retryLabel: l10n.commonRetry,
        onRetry: _load,
      );
    }
    final tournament = _tournament;
    if (tournament == null) return const LoadingView();

    return RefreshIndicator(
      color: DsColors.accent,
      onRefresh: _load,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.all(DsSpacing.l),
        children: [
          DsCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(tournament.title, style: DsTypography.headline),
                    ),
                    if (tournament.isTitleFight)
                      QualitativeChip(
                        label: l10n.bracketTitleFight,
                        color: DsColors.gold,
                      ),
                  ],
                ),
                const SizedBox(height: DsSpacing.s),
                Text(
                  l10n.tournamentDate(
                    DateFormat.yMMMMd(localeName).format(tournament.fightNight),
                  ),
                  style: DsTypography.bodySecondary,
                ),
                const SizedBox(height: DsSpacing.m),
                _RegistrationBlock(
                  tournament: tournament,
                  busy: _busy,
                  onRegister: _register,
                ),
              ],
            ),
          ),
          const SizedBox(height: DsSpacing.xl),
          _TacticsBlock(
            tournament: tournament,
            busy: _busy,
            onPick: _setTactic,
          ),
          const SizedBox(height: DsSpacing.xl),
          DsSectionHeader(
            title: l10n.bracketTitle,
            subtitle: l10n.roundScheduleNote,
          ),
          for (final round in tournament.rounds)
            _BracketRoundCard(round: round),
          if (tournament.champion != null) ...[
            const SizedBox(height: DsSpacing.l),
            DsCard(
              borderColor: DsColors.goldDim,
              child: Row(
                children: [
                  const Icon(Icons.emoji_events, color: DsColors.gold),
                  const SizedBox(width: DsSpacing.m),
                  Text(
                    '${l10n.tournamentChampion}: ${tournament.champion!}',
                    style: DsTypography.title.copyWith(color: DsColors.gold),
                  ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }

  String get localeName => Intl.getCurrentLocale();
}

// --- Registration block ---------------------------------------------------------

class _RegistrationBlock extends StatelessWidget {
  const _RegistrationBlock({
    required this.tournament,
    required this.busy,
    required this.onRegister,
  });

  final Tournament tournament;
  final bool busy;
  final Future<void> Function() onRegister;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final now = DateTime.now();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        switch (tournament.myRegistration) {
          RegistrationState.registered => QualitativeChip(
              label: l10n.registeredLabel,
              color: DsColors.conditionFresh,
            ),
          RegistrationState.missedWindow => Text(
              l10n.registrationMissedBody,
              style: DsTypography.bodySecondary,
            ),
          RegistrationState.none when tournament.status == TournamentStatus.registrationOpen =>
            DsPrimaryButton(
              label: l10n.registerButton,
              progress: busy,
              onPressed: onRegister,
            ),
          RegistrationState.none => Text(
              l10n.registrationClosedLabel,
              style: DsTypography.bodySecondary,
            ),
        },
        if (tournament.status == TournamentStatus.registrationOpen) ...[
          const SizedBox(height: DsSpacing.m),
          Text(
            l10n.registrationClosesAt(
              DateFormat.yMMMd().add_Hm().format(tournament.registrationClosesAt),
            ),
            style: DsTypography.caption,
          ),
          if (tournament.registrationClosesAt.isAfter(now))
            Text(
              l10n.registrationUntilClose(
                _formatDuration(tournament.registrationClosesAt.difference(now)),
              ),
              style: DsTypography.caption.copyWith(color: DsColors.textMuted),
            ),
        ],
      ],
    );
  }

  String _formatDuration(Duration d) {
    final days = d.inDays;
    final hours = d.inHours.remainder(24);
    final minutes = d.inMinutes.remainder(60);
    return '${days}d ${hours}h ${minutes}m';
  }
}

// --- Tactics block ----------------------------------------------------------------

class _TacticsBlock extends StatelessWidget {
  const _TacticsBlock({
    required this.tournament,
    required this.busy,
    required this.onPick,
  });

  final Tournament tournament;
  final bool busy;
  final Future<void> Function(TournamentTactic) onPick;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    // One choice, ever: the server sends my_tactics only after the player
    // picked it themselves and rejects re-submission with 409
    // tactics_already_set. After the pick the tiles are disabled and the
    // chosen one stays highlighted.
    final canPick =
        tournament.myRegistration == RegistrationState.registered &&
            !tournament.tacticLocked &&
            tournament.myTactic == null;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        DsSectionHeader(title: l10n.tacticsTitle, subtitle: l10n.tacticsOnceNote),
        for (final tactic in TournamentTactic.values)
          Padding(
            padding: const EdgeInsets.only(bottom: DsSpacing.s),
            child: _TacticTile(
              tactic: tactic,
              selected: tournament.myTactic == tactic,
              enabled: canPick && !busy,
              onPick: () => onPick(tactic),
            ),
          ),
      ],
    );
  }
}

class _TacticTile extends StatelessWidget {
  const _TacticTile({
    required this.tactic,
    required this.selected,
    required this.enabled,
    required this.onPick,
  });

  final TournamentTactic tactic;
  final bool selected;
  final bool enabled;
  final VoidCallback onPick;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Opacity(
      opacity: enabled || selected ? 1 : 0.5,
      child: GestureDetector(
        onTap: enabled ? onPick : null,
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
                    Text(tactic.label(l10n), style: DsTypography.title),
                    const SizedBox(height: DsSpacing.xs),
                    Text(tactic.description(l10n), style: DsTypography.caption),
                  ],
                ),
              ),
              if (selected)
                const Icon(Icons.lock, size: 18, color: DsColors.accent),
            ],
          ),
        ),
      ),
    );
  }
}

// --- Bracket -----------------------------------------------------------------------

class _BracketRoundCard extends StatelessWidget {
  const _BracketRoundCard({required this.round});

  final BracketRound round;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final roundLabel = switch (round.matches.length) {
      1 => l10n.roundFinal,
      2 => l10n.roundSemifinal,
      4 => l10n.roundQuarterfinal,
      8 => l10n.roundOf16,
      16 => l10n.roundOf32,
      32 => l10n.roundOf64,
      _ => l10n.roundOf128,
    };

    return Padding(
      padding: const EdgeInsets.only(bottom: DsSpacing.m),
      child: DsCard(
        padding: const EdgeInsets.all(DsSpacing.l),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(roundLabel, style: DsTypography.title),
                ),
                if (!round.done)
                  Text(
                    l10n.bracketPending,
                    style: DsTypography.caption.copyWith(color: DsColors.textMuted),
                  ),
              ],
            ),
            const SizedBox(height: DsSpacing.s),
            for (final match in round.matches)
              _BracketMatchRow(match: match),
          ],
        ),
      ),
    );
  }
}

class _BracketMatchRow extends ConsumerWidget {
  const _BracketMatchRow({required this.match});

  final BracketMatch match;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final bold = match.isMyFight;

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: DsSpacing.xs),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        match.fighterA,
                        style: DsTypography.body.copyWith(
                          fontWeight: bold ? FontWeight.w700 : FontWeight.w400,
                          color: match.winner == match.fighterA
                              ? DsColors.textPrimary
                              : DsColors.textSecondary,
                        ),
                      ),
                    ),
                    if (match.winner == match.fighterA)
                      const Icon(Icons.check, size: 14, color: DsColors.success),
                  ],
                ),
                Text(
                  match.bye ? l10n.bracketBye : (match.fighterB ?? '—'),
                  style: DsTypography.body.copyWith(
                    fontWeight: bold ? FontWeight.w700 : FontWeight.w400,
                    color: match.winner == match.fighterB
                        ? DsColors.textPrimary
                        : DsColors.textSecondary,
                  ),
                ),
              ],
            ),
          ),
          if (match.isMyFight) ...[
            const SizedBox(width: DsSpacing.s),
            QualitativeChip(
              label: l10n.bracketYourFight,
              color: DsColors.accent,
            ),
          ],
          if (match.fightId != null)
            TextButton(
              onPressed: () {
                Navigator.of(context).push(
                  MaterialPageRoute<void>(
                    builder: (_) => FightScreen(fightId: match.fightId!),
                  ),
                );
              },
              child: Text(
                l10n.modeReplay,
                style: DsTypography.caption.copyWith(color: DsColors.gold),
              ),
            ),
        ],
      ),
    );
  }
}
