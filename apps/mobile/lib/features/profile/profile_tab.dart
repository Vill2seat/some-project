import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../api/providers.dart';
import '../../app/app.dart';
import '../../design_system/components.dart';
import '../../design_system/mma_theme.dart';
import '../../domain/fight.dart';
import '../../domain/profile.dart';

/// Profile tab: public career results only — record, belt, defenses, rank,
/// leaderboards, hall of fame, fight history. Body characteristics are
/// never shown as numbers anywhere on this screen.
class ProfileTab extends ConsumerStatefulWidget {
  const ProfileTab({super.key});

  @override
  ConsumerState<ProfileTab> createState() => _ProfileTabState();
}

class _ProfileTabState extends ConsumerState<ProfileTab> {
  late final Future<ProfileSummary> _summary =
      ref.read(leaderboardRepositoryProvider).getProfileSummary();
  LeaderboardType _boardType = LeaderboardType.elo;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return ListView(
      padding: const EdgeInsets.all(DsSpacing.l),
      children: [
        FutureBuilder<ProfileSummary>(
          future: _summary,
          builder: (context, snapshot) {
            final summary = snapshot.data;
            if (summary == null) {
              return const LoadingView();
            }
            return DsCard(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(summary.name, style: DsTypography.headline),
                  const SizedBox(height: DsSpacing.m),
                  Text(l10n.recordLabel, style: DsTypography.overline),
                  const SizedBox(height: DsSpacing.xs),
                  Text(
                    // gen_l10n orders placeholder args alphabetically.
                    l10n.recordValue(summary.losses, summary.wins),
                    style: DsTypography.title,
                  ),
                  const SizedBox(height: DsSpacing.m),
                  Row(
                    children: [
                      Icon(
                        Icons.emoji_events,
                        color: summary.isChampion ? DsColors.gold : DsColors.textDisabled,
                        size: 20,
                      ),
                      const SizedBox(width: DsSpacing.s),
                      Expanded(
                        child: Text(
                          summary.isChampion ? l10n.beltChampion : l10n.beltNone,
                          style: DsTypography.title.copyWith(
                            color: summary.isChampion
                                ? DsColors.gold
                                : DsColors.textSecondary,
                          ),
                        ),
                      ),
                    ],
                  ),
                  if (summary.isChampion) ...[
                    const SizedBox(height: DsSpacing.s),
                    Text(
                      l10n.defensesLabel(summary.titleDefenses),
                      style: DsTypography.caption,
                    ),
                  ],
                  if (!summary.isChampion) ...[
                    const SizedBox(height: DsSpacing.s),
                    Text(
                      l10n.beltNoneHint,
                      style: DsTypography.caption,
                    ),
                  ],
                  if (summary.leagueRank > 0) ...[
                    const SizedBox(height: DsSpacing.m),
                    Text(
                      l10n.rankLabel(summary.leagueRank),
                      style: DsTypography.caption.copyWith(color: DsColors.gold),
                    ),
                  ],
                ],
              ),
            );
          },
        ),
        const SizedBox(height: DsSpacing.xl),
        DsSectionHeader(title: l10n.leaderboardTitle),
        // ChoiceChips need a Material ancestor (the tab can be hosted
        // outside a Scaffold, e.g. in previews).
        Material(
          type: MaterialType.transparency,
          child: Row(
          children: [
            for (final type in LeaderboardType.values) ...[
              Padding(
                padding: const EdgeInsets.only(right: DsSpacing.s),
                child: ChoiceChip(
                  label: Text(switch (type) {
                    LeaderboardType.elo => l10n.leaderboardElo,
                    LeaderboardType.wins => l10n.leaderboardWins,
                    LeaderboardType.champions => l10n.leaderboardChampions,
                  }),
                  selected: _boardType == type,
                  onSelected: (_) => setState(() => _boardType = type),
                  selectedColor: DsColors.accentDim,
                  side: BorderSide(
                    color: _boardType == type ? DsColors.accent : DsColors.stroke,
                  ),
                ),
              ),
            ],
          ],
          ),
        ),
        const SizedBox(height: DsSpacing.m),
        _LeaderboardCard(type: _boardType, key: ValueKey(_boardType)),
        const SizedBox(height: DsSpacing.xl),
        DsSectionHeader(title: l10n.hallOfFameTitle),
        const _HallOfFameCard(),
        const SizedBox(height: DsSpacing.xl),
        DsSectionHeader(title: l10n.fightsHistoryTitle),
        const _FightsHistoryCard(),
      ],
    );
  }
}

class _LeaderboardCard extends ConsumerStatefulWidget {
  const _LeaderboardCard({required this.type, super.key});

  final LeaderboardType type;

  @override
  ConsumerState<_LeaderboardCard> createState() => _LeaderboardCardState();
}

class _LeaderboardCardState extends ConsumerState<_LeaderboardCard> {
  late Future<List<LeaderboardEntry>> _future;

  @override
  void initState() {
    super.initState();
    _future = ref
        .read(leaderboardRepositoryProvider)
        .getLeaderboard(widget.type);
  }

  @override
  void didUpdateWidget(covariant _LeaderboardCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.type != widget.type) {
      _future = ref
          .read(leaderboardRepositoryProvider)
          .getLeaderboard(widget.type);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return DsCard(
      padding: const EdgeInsets.all(DsSpacing.l),
      child: FutureBuilder<List<LeaderboardEntry>>(
        future: _future,
        builder: (context, snapshot) {
          final entries = snapshot.data;
          if (entries == null) {
            return Text(l10n.commonLoading, style: DsTypography.caption);
          }
          if (entries.isEmpty) {
            return EmptyView(message: l10n.commonEmpty);
          }
          return Column(
            children: [
              for (final entry in entries)
                Padding(
                  padding: const EdgeInsets.only(bottom: DsSpacing.s),
                  child: Row(
                    children: [
                      SizedBox(
                        width: 30,
                        child: Text(
                          '${entry.position}',
                          style: DsTypography.title
                              .copyWith(color: DsColors.textMuted),
                        ),
                      ),
                      Expanded(
                        child: Text(
                          entry.name,
                          style: DsTypography.body.copyWith(
                            color:
                                entry.isMe ? DsColors.gold : DsColors.textPrimary,
                            fontWeight: entry.isMe ? FontWeight.w700 : FontWeight.w400,
                          ),
                        ),
                      ),
                      Text(
                        '${entry.score}',
                        style: DsTypography.body,
                      ),
                    ],
                  ),
                ),
            ],
          );
        },
      ),
    );
  }
}

class _HallOfFameCard extends ConsumerStatefulWidget {
  const _HallOfFameCard();

  @override
  ConsumerState<_HallOfFameCard> createState() => _HallOfFameCardState();
}

class _HallOfFameCardState extends ConsumerState<_HallOfFameCard> {
  late final Future<List<HallOfFameEntry>> _future =
      ref.read(leaderboardRepositoryProvider).getHallOfFame();

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return DsCard(
      child: FutureBuilder<List<HallOfFameEntry>>(
        future: _future,
        builder: (context, snapshot) {
          final entries = snapshot.data;
          if (entries == null) {
            return Text(l10n.commonLoading, style: DsTypography.caption);
          }
          if (entries.isEmpty) {
            return EmptyView(message: l10n.hallOfFameEmpty);
          }
          return Column(
            children: [
              for (final entry in entries)
                Padding(
                  padding: const EdgeInsets.only(bottom: DsSpacing.s),
                  child: Row(
                    children: [
                      const Icon(Icons.emoji_events,
                          color: DsColors.gold, size: 18),
                      const SizedBox(width: DsSpacing.s),
                      Expanded(
                        child: Text(entry.name, style: DsTypography.body),
                      ),
                      Text(
                        '${entry.season} · ${l10n.defensesLabel(entry.defenses)}',
                        style: DsTypography.caption.copyWith(
                          color: DsColors.textMuted,
                        ),
                      ),
                    ],
                  ),
                ),
            ],
          );
        },
      ),
    );
  }
}

class _FightsHistoryCard extends ConsumerWidget {
  const _FightsHistoryCard();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    return DsCard(
      child: FutureBuilder<ProfileSummary>(
        future: ref.read(leaderboardRepositoryProvider).getProfileSummary(),
        builder: (context, snapshot) {
          final history = snapshot.data?.history;
          if (history == null) {
            return Text(l10n.commonLoading, style: DsTypography.caption);
          }
          if (history.isEmpty) {
            return EmptyView(message: l10n.fightsHistoryEmpty);
          }
          return Column(
            children: [
              for (final fight in history)
                Padding(
                  padding: const EdgeInsets.only(bottom: DsSpacing.s),
                  child: Row(
                    children: [
                      Icon(
                        fight.won ? Icons.check_circle : Icons.cancel,
                        size: 18,
                        color: fight.won
                            ? DsColors.success
                            : DsColors.danger,
                      ),
                      const SizedBox(width: DsSpacing.s),
                      Expanded(
                        child: Text(fight.opponent, style: DsTypography.body),
                      ),
                      Text(
                        switch (fight.method) {
                          FightMethod.ko => l10n.finishKo,
                          FightMethod.submission => l10n.finishSubmission,
                          FightMethod.decision => l10n.finishDecision,
                        },
                        style: DsTypography.caption
                            .copyWith(color: DsColors.textMuted),
                      ),
                    ],
                  ),
                ),
            ],
          );
        },
      ),
    );
  }
}
