
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app.dart';
import '../../api/providers.dart';
import '../../design_system/components.dart';
import '../../design_system/mma_theme.dart';
import '../../domain/character.dart';
import '../../domain/character_condition.dart';
import '../../domain/tournament.dart';
import '../gym/gym_tab.dart';
import '../notifications/notifications_controller.dart';
import '../notifications/notifications_screen.dart';
import '../profile/profile_tab.dart';
import '../sparring/sparring_screen.dart';
import '../tournament/tournament_screen.dart';
import '../training/training_screen.dart';
import 'fighter_state_avatar.dart';

/// Main screen: fighter state (animated, qualitative), available actions
/// (training home/gym, sparring, gym, tournament, profile), next tournament.
class HomeShell extends ConsumerStatefulWidget {
  const HomeShell({required this.profile, super.key});

  final FighterProfile profile;

  @override
  ConsumerState<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends ConsumerState<HomeShell> {
  int _tab = 0;

  Future<void> _refreshSession() =>
      ref.read(sessionControllerProvider.notifier).refresh();

  @override
  Widget build(BuildContext context) {
    final session = ref.watch(sessionControllerProvider);
    final profile = session.value ?? widget.profile;
    final l10n = context.l10n;

    final tabs = [
      _HomeTab(onRefresh: _refreshSession, profile: profile),
      const GymTab(),
      const TournamentTab(),
      const ProfileTab(),
    ];

    return Scaffold(
      appBar: AppBar(
        title: Text(profile.name),
        actions: [
          // Notifications bell — a functional unread counter (§1.2),
          // not a retention device.
          const _NotificationsBell(),
          // Locale switch — RU/EN from day one.
          _LocaleSwitch(),
          const SizedBox(width: DsSpacing.s),
        ],
      ),
      body: IndexedStack(index: _tab, children: tabs),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        onDestinationSelected: (index) => setState(() => _tab = index),
        destinations: [
          NavigationDestination(
            icon: const Icon(Icons.sports_martial_arts_outlined),
            selectedIcon: const Icon(Icons.sports_martial_arts),
            label: l10n.homeTitle,
          ),
          NavigationDestination(
            icon: const Icon(Icons.location_city_outlined),
            selectedIcon: const Icon(Icons.location_city),
            label: l10n.actionGym,
          ),
          NavigationDestination(
            icon: const Icon(Icons.emoji_events_outlined),
            selectedIcon: const Icon(Icons.emoji_events),
            label: l10n.actionTournament,
          ),
          NavigationDestination(
            icon: const Icon(Icons.person_outline),
            selectedIcon: const Icon(Icons.person),
            label: l10n.actionProfile,
          ),
        ],
      ),
    );
  }
}

class _NotificationsBell extends ConsumerWidget {
  const _NotificationsBell();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final unread = ref
        .watch(notificationsProvider)
        .value
        ?.where((n) => !n.read)
        .length;
    return IconButton(
      key: const Key('notifications_bell'),
      icon: Badge(
        isLabelVisible: (unread ?? 0) > 0,
        label: Text('${unread ?? 0}'),
        child: const Icon(Icons.notifications_outlined),
      ),
      onPressed: () {
        Navigator.of(context).push(
          MaterialPageRoute<void>(
            builder: (_) => const NotificationsScreen(),
          ),
        );
      },
    );
  }
}

class _LocaleSwitch extends ConsumerWidget {
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final locale = ref.watch(localeProvider);
    return TextButton(
      onPressed: () {
        ref.read(localeProvider.notifier).setLocale(
              locale.languageCode == 'ru'
                  ? const Locale('en')
                  : const Locale('ru'),
            );
      },
      child: Text(
        locale.languageCode == 'ru' ? 'EN' : 'RU',
        style: DsTypography.caption.copyWith(color: DsColors.gold),
      ),
    );
  }
}

// --- Home tab -----------------------------------------------------------------

class _HomeTab extends ConsumerWidget {
  const _HomeTab({required this.onRefresh, required this.profile});

  final Future<void> Function() onRefresh;
  final FighterProfile profile;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = context.l10n;
    final condition = profile.condition;

    return RefreshIndicator(
      color: DsColors.accent,
      onRefresh: onRefresh,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.all(DsSpacing.l),
        children: [
          // Fighter state: animated, qualitative only.
          DsCard(
            child: Row(
              children: [
                FighterStateAvatar(condition: condition),
                const SizedBox(width: DsSpacing.l),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(l10n.homeFighterState, style: DsTypography.overline),
                      const SizedBox(height: DsSpacing.s),
                      ConditionBadge(condition: condition),
                      const SizedBox(height: DsSpacing.s),
                      Text(
                        switch (condition) {
                          FighterCondition.fresh => l10n.conditionFreshDesc,
                          FighterCondition.tired => l10n.conditionTiredDesc,
                          FighterCondition.worn => l10n.conditionWornDesc,
                          FighterCondition.exhausted => l10n.conditionExhaustedDesc,
                          FighterCondition.injured => l10n.conditionInjuredDesc(
                              profile.injuryDaysLeft ?? 0,
                            ),
                        },
                        style: DsTypography.bodySecondary,
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: DsSpacing.l),
          Row(
            children: [
              Expanded(
                child: _ActionCard(
                  icon: Icons.fitness_center,
                  title: l10n.actionTrain,
                  subtitle: l10n.actionTrainSub,
                  onTap: () => _openTraining(context),
                ),
              ),
              const SizedBox(width: DsSpacing.m),
              Expanded(
                child: _ActionCard(
                  icon: Icons.sports_mma,
                  title: l10n.actionSparring,
                  subtitle: l10n.actionSparringSub,
                  onTap: () => _openSparring(context),
                ),
              ),
            ],
          ),
          const SizedBox(height: DsSpacing.l),
          const _NextTournamentCard(),
          if (profile.coachNote != null) ...[
            const SizedBox(height: DsSpacing.l),
            CoachQuoteCard(title: l10n.coachSays, text: profile.coachNote!),
          ],
        ],
      ),
    );
  }

  void _openTraining(BuildContext context) {
    Navigator.of(context).push(
      MaterialPageRoute<void>(builder: (_) => const TrainingScreen()),
    );
  }

  void _openSparring(BuildContext context) {
    Navigator.of(context).push(
      MaterialPageRoute<void>(builder: (_) => const SparringScreen()),
    );
  }
}

class _ActionCard extends StatelessWidget {
  const _ActionCard({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.onTap,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.all(DsSpacing.l),
        decoration: BoxDecoration(
          color: DsColors.surface,
          borderRadius: BorderRadius.circular(DsRadius.card),
          border: Border.all(color: DsColors.stroke),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(icon, color: DsColors.accent, size: 28),
            const SizedBox(height: DsSpacing.m),
            Text(title, style: DsTypography.title),
            const SizedBox(height: DsSpacing.xs),
            Text(subtitle, style: DsTypography.caption),
          ],
        ),
      ),
    );
  }
}

/// Calm teaser of the current tournament; the honest deadline lives on the
/// tournament screen. This card is informational, not a FOMO banner.
class _NextTournamentCard extends ConsumerStatefulWidget {
  const _NextTournamentCard();

  @override
  ConsumerState<_NextTournamentCard> createState() => _NextTournamentCardState();
}

class _NextTournamentCardState extends ConsumerState<_NextTournamentCard> {
  late final Future<Tournament> _future =
      ref.read(tournamentRepositoryProvider).getCurrent();

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return FutureBuilder<Tournament>(
      future: _future,
      builder: (context, snapshot) {
        final tournament = snapshot.data;
        return DsCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(l10n.homeNextTournament, style: DsTypography.overline),
              const SizedBox(height: DsSpacing.s),
              Text(
                tournament?.title ?? l10n.commonLoading,
                style: DsTypography.title,
              ),
              const SizedBox(height: DsSpacing.xs),
              if (tournament != null)
                Text(
                  tournament.myRegistration == RegistrationState.registered
                      ? l10n.registeredLabel
                      : l10n.registrationOpenLabel,
                  style: DsTypography.caption.copyWith(color: DsColors.gold),
                ),
            ],
          ),
        );
      },
    );
  }
}
