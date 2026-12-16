import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../api/api_config.dart';
import '../../api/fight_feed/fight_feed_data_source.dart';
import '../../api/fight_feed/mock_fight_feed.dart';
import '../../api/fight_feed/wss_fight_feed.dart';
import '../../api/providers.dart';
import '../../app/app.dart';
import '../../design_system/components.dart';
import '../../design_system/mma_theme.dart';
import '../../domain/fight.dart';
import 'package:flutter_gen/gen_l10n/app_localizations.dart';

/// Fight screen: broadcast (WSS-paced) and replay (local pacing) of the same
/// engine log. Watching is optional — the result is fixed before the air.
/// The client renders events and server-provided vitals; it computes nothing.
class FightScreen extends ConsumerStatefulWidget {
  const FightScreen({required this.fightId, super.key});

  final String fightId;

  @override
  ConsumerState<FightScreen> createState() => _FightScreenState();
}

class _FightScreenState extends ConsumerState<FightScreen> {
  FightDetails? _details;
  FightFeedDataSource? _feed;
  StreamSubscription<FightFeedState>? _subscription;
  FightFeedState _feedState = const FightFeedState();
  bool _loading = true;
  bool _liveMode = false;
  Object? _error;

  final ScrollController _logScroll = ScrollController();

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
      final details =
          await ref.read(fightRepositoryProvider).getFight(widget.fightId);
      if (!mounted) return;
      setState(() => _details = details);
      await _startFeed(live: _liveMode);
    } on Object catch (error) {
      if (!mounted) return;
      setState(() => _error = error);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _startFeed({required bool live}) async {
    final details = _details;
    if (details == null) return;
    await _subscription?.cancel();
    await _feed?.dispose();

    // The abstract feed has two implementations: WSS broadcast pacing and
    // the local replay of the same log.
    final FightFeedDataSource feed;
    if (live) {
      final token =
          await ref.read(tokenStorageProvider).readAccessToken() ?? '';
      feed = WssFightFeedDataSource(
        uri: broadcastStreamUri(
          baseUrl: kBroadcastWsBaseUrl,
          fightId: details.id,
          token: token,
        ),
        // Final vitals come from fights.result and are shown at the end.
        finalVitalsA: details.finalVitalsA,
        finalVitalsB: details.finalVitalsB,
      );
    } else {
      feed = MockFightFeedDataSource(details);
    }

    setState(() {
      _feed = feed;
      _feedState = const FightFeedState();
    });
    _subscription = feed.stream.listen(
      (state) {
        if (!mounted) return;
        setState(() => _feedState = state);
        _scrollToBottom();
      },
      onError: (Object error) {
        if (!mounted) return;
        setState(() => _error = error);
      },
    );
    await feed.start();
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!_logScroll.hasClients) return;
      _logScroll.animateTo(
        _logScroll.position.maxScrollExtent,
        duration: const Duration(milliseconds: 200),
        curve: Curves.easeOut,
      );
    });
  }

  Future<void> _switchMode(bool live) async {
    if (_liveMode == live) return;
    setState(() => _liveMode = live);
    await _startFeed(live: live);
  }

  @override
  void dispose() {
    _subscription?.cancel();
    _feed?.dispose();
    _logScroll.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final details = _details;

    if (_loading && details == null) {
      return Scaffold(
        appBar: AppBar(title: Text(l10n.fightTitle)),
        body: const LoadingView(),
      );
    }
    if (_error != null && details == null) {
      return Scaffold(
        appBar: AppBar(title: Text(l10n.fightTitle)),
        body: ErrorView(
          message: l10n.commonError,
          retryLabel: l10n.commonRetry,
          onRetry: _load,
        ),
      );
    }
    if (details == null) {
      return Scaffold(
        appBar: AppBar(title: Text(l10n.fightTitle)),
        body: const LoadingView(),
      );
    }

    final lastEvent = _feedState.events.isEmpty
        ? null
        : _feedState.events.last;

    // Vitals are server data: per-event snapshots when the feed carries
    // them, otherwise the final values from fights.result at the end.
    // The client never derives them, so before the end the bars stay hidden.
    final vitalsA = lastEvent?.vitalsA ??
        _feedState.vitalsA ??
        (_feedState.finished ? details.finalVitalsA : null);
    final vitalsB = lastEvent?.vitalsB ??
        _feedState.vitalsB ??
        (_feedState.finished ? details.finalVitalsB : null);

    return Scaffold(
      appBar: AppBar(
        title: Text(l10n.fightTitle),
        actions: [
          SegmentedButton<bool>(
            segments: [
              ButtonSegment(value: true, label: Text(l10n.modeLive)),
              ButtonSegment(value: false, label: Text(l10n.modeReplay)),
            ],
            selected: {_liveMode},
            onSelectionChanged: (selection) => _switchMode(selection.first),
          ),
          const SizedBox(width: DsSpacing.m),
        ],
      ),
      body: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.all(DsSpacing.l),
              child: _FightHeader(details: details, state: _feedState),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: DsSpacing.l),
              child: vitalsA == null || vitalsB == null
                  ? Text(
                      l10n.fightVitalsPending,
                      style: DsTypography.caption
                          .copyWith(color: DsColors.textMuted),
                      textAlign: TextAlign.center,
                    )
                  : Column(
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: LabeledBar(
                                label: '${details.fighterA.name} · HP',
                                value: vitalsA.hp,
                                color: DsColors.hpBar,
                              ),
                            ),
                            const SizedBox(width: DsSpacing.l),
                            Expanded(
                              child: LabeledBar(
                                label: '${details.fighterB.name} · HP',
                                value: vitalsB.hp,
                                color: DsColors.hpBar,
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: DsSpacing.s),
                        Row(
                          children: [
                            Expanded(
                              child: LabeledBar(
                                label: '${details.fighterA.name} · ST',
                                value: vitalsA.stamina,
                                color: DsColors.staminaBar,
                              ),
                            ),
                            const SizedBox(width: DsSpacing.l),
                            Expanded(
                              child: LabeledBar(
                                label: '${details.fighterB.name} · ST',
                                value: vitalsB.stamina,
                                color: DsColors.staminaBar,
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
            ),
            if (lastEvent != null)
              Padding(
                padding: const EdgeInsets.only(top: DsSpacing.s),
                child: Text(
                  l10n.roundLabel(lastEvent.round),
                  style: DsTypography.overline,
                ),
              ),
            Padding(
              padding: const EdgeInsets.all(DsSpacing.l),
              child: Text(
                l10n.watchOptional,
                style: DsTypography.caption.copyWith(color: DsColors.textMuted),
                textAlign: TextAlign.center,
              ),
            ),
            Expanded(
              child: _EventLog(
                events: _feedState.events,
                details: details,
                scrollController: _logScroll,
              ),
            ),
            if (_feedState.finished) _FightResult(details: details),
          ],
        ),
      ),
    );
  }
}

// --- Header -------------------------------------------------------------------

class _FightHeader extends StatelessWidget {
  const _FightHeader({required this.details, required this.state});

  final FightDetails details;
  final FightFeedState state;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Row(
      children: [
        Expanded(
          child: Text(
            details.fighterA.name,
            style: DsTypography.headline,
            textAlign: TextAlign.center,
          ),
        ),
        Text(
          state.finished ? l10n.fightEnded : 'VS',
          style: DsTypography.caption.copyWith(color: DsColors.textMuted),
        ),
        Expanded(
          child: Text(
            details.fighterB.name,
            style: DsTypography.headline,
            textAlign: TextAlign.center,
          ),
        ),
      ],
    );
  }
}

// --- Event log ------------------------------------------------------------------

class _EventLog extends StatelessWidget {
  const _EventLog({
    required this.events,
    required this.details,
    required this.scrollController,
  });

  final List<FightEvent> events;
  final FightDetails details;
  final ScrollController scrollController;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    if (events.isEmpty) {
      return Center(
        child: Text(
          details.log.isEmpty ? l10n.fightAwaiting : l10n.commonLoading,
          style: DsTypography.bodySecondary,
        ),
      );
    }

    return ListView.builder(
      controller: scrollController,
      padding: const EdgeInsets.symmetric(horizontal: DsSpacing.l),
      itemCount: events.length,
      itemBuilder: (context, index) {
        final event = events[index];
        final actorName =
            event.actor == 'a' ? details.fighterA.name : details.fighterB.name;
        return Padding(
          padding: const EdgeInsets.only(bottom: DsSpacing.s),
          child: Row(
            children: [
              Icon(event.action.icon, size: 16, color: event.outcome.color),
              const SizedBox(width: DsSpacing.s),
              Expanded(
                child: Text(
                  'R${event.round} · $actorName — '
                  '${_actionLabel(event.action, l10n)} '
                  '${_outcomeLabel(event.outcome, l10n)}',
                  style: DsTypography.caption.copyWith(
                    color: event.outcome.color,
                  ),
                ),
              ),
              if (event.damage > 0)
                Text(
                  '-${event.damage}',
                  style: DsTypography.caption.copyWith(color: DsColors.textMuted),
                ),
            ],
          ),
        );
      },
    );
  }

  String _actionLabel(FightAction action, AppLocalizations l10n) =>
      switch (action) {
        FightAction.strike => l10n.eventStrike,
        FightAction.kick => l10n.eventKick,
        FightAction.takedown => l10n.eventTakedown,
        FightAction.submissionAttempt => l10n.eventSubmissionAttempt,
        FightAction.clinch => l10n.eventClinch,
        FightAction.groundAndPound => l10n.eventGroundAndPound,
        FightAction.knockdown => l10n.eventKnockdown,
      };

  String _outcomeLabel(FightOutcome outcome, AppLocalizations l10n) =>
      switch (outcome) {
        FightOutcome.landed => l10n.eventLand,
        FightOutcome.partial => l10n.eventPartial,
        FightOutcome.blocked => l10n.eventBlock,
        FightOutcome.missed => l10n.eventMiss,
        FightOutcome.knockdown => l10n.eventKnockdown,
        FightOutcome.submitted => l10n.finishSubmission,
      };
}

// --- Result and stats --------------------------------------------------------------

class _FightResult extends StatelessWidget {
  const _FightResult({required this.details});

  final FightDetails details;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final winnerName = details.winner == 'a'
        ? details.fighterA.name
        : details.fighterB.name;
    final methodLabel = switch (details.method) {
      FightMethod.ko => l10n.finishKo,
      FightMethod.submission => l10n.finishSubmission,
      FightMethod.decision || null => l10n.finishDecision,
    };

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(DsSpacing.l),
      decoration: const BoxDecoration(
        color: DsColors.surfaceHigh,
        borderRadius: BorderRadius.vertical(top: Radius.circular(DsRadius.card)),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            '${l10n.tournamentWinnerLabel}: $winnerName · $methodLabel',
            style: DsTypography.title.copyWith(color: DsColors.gold),
          ),
          const SizedBox(height: DsSpacing.m),
          Text(l10n.statsTitle, style: DsTypography.overline),
          const SizedBox(height: DsSpacing.s),
          _StatRow(
            label: l10n.statStrikes,
            valueA: details.stats.strikesA,
            valueB: details.stats.strikesB,
          ),
          _StatRow(
            label: l10n.statTakedowns,
            valueA: details.stats.takedownsA,
            valueB: details.stats.takedownsB,
          ),
          _StatRow(
            label: l10n.statKnockdowns,
            valueA: details.stats.knockdownsA,
            valueB: details.stats.knockdownsB,
          ),
          _StatRow(
            label: l10n.statControl,
            valueA: details.stats.controlSecondsA,
            valueB: details.stats.controlSecondsB,
            suffix: 's',
          ),
        ],
      ),
    );
  }
}

class _StatRow extends StatelessWidget {
  const _StatRow({
    required this.label,
    required this.valueA,
    required this.valueB,
    this.suffix = '',
  });

  final String label;
  final int valueA;
  final int valueB;
  final String suffix;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: DsSpacing.xs),
      child: Row(
        children: [
          Expanded(
            child: Text('$valueA$suffix', style: DsTypography.body),
          ),
          Text(label, style: DsTypography.caption),
          Expanded(
            child: Text(
              '$valueB$suffix',
              style: DsTypography.body,
              textAlign: TextAlign.right,
            ),
          ),
        ],
      ),
    );
  }
}
