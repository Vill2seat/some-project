import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../../app/app.dart';
import '../../api/remote/mappers.dart' show seasonTitle;
import '../../design_system/components.dart';
import '../../design_system/mma_theme.dart';
import '../../domain/notification.dart';
import '../fight/fight_screen.dart';
import 'notifications_controller.dart';

/// Notifications screen (functional only, docs/vision.md §1.2): what the
/// server actually sent — a fight result, the bracket, a finished
/// tournament. No streaks, no "come back" nudges, nothing to collect.
class NotificationsScreen extends ConsumerWidget {
  const NotificationsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final state = ref.watch(notificationsProvider);
    final controller = ref.read(notificationsProvider.notifier);
    final notifications = state.value ?? const <PlayerNotification>[];
    final unread = notifications.where((n) => !n.read).length;

    return Scaffold(
      appBar: AppBar(title: Text(l10n.notificationsTitle)),
      body: SafeArea(
        child: state.isLoading && notifications.isEmpty
            ? const LoadingView()
            : notifications.isEmpty
                ? EmptyView(message: l10n.notificationsEmpty)
                : ListView(
                    padding: const EdgeInsets.all(DsSpacing.l),
                    children: [
                      if (unread > 0) ...[
                        DsSecondaryButton(
                          label: l10n.notificationsMarkRead,
                          onPressed: controller.markAllRead,
                        ),
                        const SizedBox(height: DsSpacing.l),
                      ],
                      for (final notification in notifications)
                        _NotificationCard(notification: notification),
                    ],
                  ),
      ),
    );
  }
}

class _NotificationCard extends ConsumerWidget {
  const _NotificationCard({required this.notification});

  final PlayerNotification notification;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final payload = notification.payload;
    final date = DateFormat.yMd().format(notification.createdAt);

    final String title = switch (notification.type) {
      'fight_result' => l10n.notifFightResultTitle,
      'bracket_created' => l10n.notifBracketCreatedTitle,
      'tournament_finished' => l10n.notifTournamentFinishedTitle,
      'champion' => l10n.notifChampionTitle,
      _ => notification.type,
    };

    // Payload schema is fixed in apps/backend/src/domain/notifications.ts.
    // Outcome and method are rendered as words, never as bare wire values;
    // fields are shown only when the server actually sends them.
    final outcomeWord = switch (payload['outcome']) {
      'win' => l10n.notifOutcomeWin,
      'loss' => l10n.notifOutcomeLoss,
      'draw' => l10n.notifOutcomeDraw,
      _ => null,
    };
    final methodWord = switch (payload['method']) {
      'ko' || 'tko' => l10n.notifMethodKo,
      'sub' => l10n.notifMethodSub,
      'decision' => l10n.notifMethodDecision,
      _ => null,
    };
    final details = <String>[];
    switch (notification.type) {
      case 'fight_result':
        final opponent = payload['opponent'];
        if (opponent is String && outcomeWord != null && methodWord != null) {
          details.add(l10n.notifFightLine(opponent, outcomeWord, methodWord));
        }
      case 'bracket_created':
        // Bracket size and round count are public tournament facts.
        final fighters = payload['bracket_size'];
        final rounds = payload['rounds'];
        if (fighters is num && rounds is num) {
          details.add(l10n.notifBracketLine('$fighters', '$rounds'));
        }
      case 'tournament_finished':
        final champion = payload['champion'];
        if (champion is String) details.add(l10n.notifChampionLine(champion));
        // Personal bracket place; absent for the champion.
        final place = payload['place'];
        if (place is num) details.add(l10n.notifPlaceLine('$place'));
      case 'champion':
        // Payload: {season: number, message: string}. The visible text is
        // ours, localized by the season number; the server message is a
        // fallback only (it arrives in one language).
        final season = payload['season'];
        final message = payload['message'];
        if (season is num) {
          details.add(seasonTitle(season.toInt()));
        } else if (message is String) {
          details.add(message);
        }
    }
    final fightId = payload['fight_id'];

    return Padding(
      padding: const EdgeInsets.only(bottom: DsSpacing.s),
      child: DsCard(
        borderColor:
            notification.read ? DsColors.stroke : DsColors.accent,
        child: GestureDetector(
          onTap: fightId == null
              ? null
              : () {
                  Navigator.of(context).push(
                    MaterialPageRoute<void>(
                      builder: (_) => FightScreen(fightId: '$fightId'),
                    ),
                  );
                },
          child: Row(
            children: [
              Icon(
                switch (notification.type) {
                  'fight_result' => Icons.sports_mma,
                  'bracket_created' => Icons.account_tree,
                  'champion' => Icons.emoji_events,
                  'tournament_finished' => Icons.emoji_events,
                  _ => Icons.notifications,
                },
                size: 20,
                color: notification.read
                    ? DsColors.textMuted
                    : notification.type == 'champion'
                        ? DsColors.gold
                        : DsColors.accent,
              ),
              const SizedBox(width: DsSpacing.m),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            title,
                            style: DsTypography.title.copyWith(
                              color: notification.read
                                  ? DsColors.textSecondary
                                  : DsColors.textPrimary,
                            ),
                          ),
                        ),
                        if (!notification.read)
                          Container(
                            width: 8,
                            height: 8,
                            decoration: const BoxDecoration(
                              color: DsColors.accent,
                              shape: BoxShape.circle,
                            ),
                          ),
                      ],
                    ),
                    if (details.isNotEmpty) ...[
                      const SizedBox(height: DsSpacing.xs),
                      for (final detail in details)
                        Padding(
                          padding:
                              const EdgeInsets.only(bottom: DsSpacing.xs),
                          child: Text(
                            detail,
                            style: DsTypography.bodySecondary,
                          ),
                        ),
                    ],
                    const SizedBox(height: DsSpacing.xs),
                    Text(
                      date,
                      style: DsTypography.caption
                          .copyWith(color: DsColors.textMuted),
                    ),
                  ],
                ),
              ),
              if (fightId != null) ...[
                const SizedBox(width: DsSpacing.s),
                const Icon(
                  Icons.chevron_right,
                  size: 20,
                  color: DsColors.textMuted,
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
