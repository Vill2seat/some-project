import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../api/api_exception.dart';
import '../../api/providers.dart';
import '../../app/app.dart';
import '../../design_system/components.dart';
import '../../design_system/mma_theme.dart';
import '../../domain/sparring.dart';
import 'package:flutter_gen/gen_l10n/app_localizations.dart';

extension PartnerLevelL10n on PartnerLevel {
  String label(AppLocalizations l10n) => switch (this) {
        PartnerLevel.even => l10n.partnerEvenMatch,
        PartnerLevel.experienced => l10n.partnerExperienced,
        PartnerLevel.rookie => l10n.partnerRookie,
      };

  String description(AppLocalizations l10n) => switch (this) {
        PartnerLevel.even => l10n.partnerEvenMatchDesc,
        PartnerLevel.experienced => l10n.partnerExperiencedDesc,
        PartnerLevel.rookie => l10n.partnerRookieDesc,
      };
}

/// Sparring screen (docs/vision.md §1.3): partner choice from the gym list
/// or a system pick; the injury risk is stated in words — no numbers,
/// no hard limits. The body keeps the score.
class SparringScreen extends ConsumerStatefulWidget {
  const SparringScreen({super.key});

  @override
  ConsumerState<SparringScreen> createState() => _SparringScreenState();
}

class _SparringScreenState extends ConsumerState<SparringScreen> {
  List<SparringPartner>? _partners;
  String? _selectedId;
  bool _loading = true;
  bool _submitting = false;
  String? _coachNote;
  String? _error;
  Object? _loadError;

  @override
  void initState() {
    super.initState();
    _loadPartners();
  }

  Future<void> _loadPartners() async {
    setState(() {
      _loading = true;
      _loadError = null;
    });
    try {
      final partners =
          await ref.read(sparringRepositoryProvider).getPartners();
      if (!mounted) return;
      setState(() => _partners = partners);
    } on Object catch (error) {
      if (!mounted) return;
      setState(() => _loadError = error);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _start() async {
    final id = _selectedId;
    if (id == null || _submitting) return;
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      final result =
          await ref.read(sparringRepositoryProvider).submitSparring(id);
      if (!mounted) return;
      setState(() => _coachNote = result.coachNote);
      await ref.read(sessionControllerProvider.notifier).refresh();
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _error = switch (error.code) {
          'cooldown' => context.l10n.cooldownWaiting(0),
          'injured' => context.l10n.conditionInjured,
          _ => context.l10n.commonError,
        };
      });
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
    final partners = _partners ?? const <SparringPartner>[];
    final gymPartners = partners.where((p) => p.fromGym).toList();
    final systemPartners = partners.where((p) => !p.fromGym).toList();

    return Scaffold(
      appBar: AppBar(title: Text(l10n.sparringTitle)),
      body: SafeArea(
        child: _loading
            ? const LoadingView()
            : _loadError != null
                ? ErrorView(
                    message: l10n.commonError,
                    retryLabel: l10n.commonRetry,
                    onRetry: _loadPartners,
                  )
                : ListView(
                    padding: const EdgeInsets.all(DsSpacing.l),
                    children: [
                      // Risk warning — words only (docs/vision.md §1.3).
                      DsCard(
                        borderColor: DsColors.conditionExhausted,
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                const Icon(
                                  Icons.warning_amber,
                                  color: DsColors.conditionExhausted,
                                  size: 20,
                                ),
                                const SizedBox(width: DsSpacing.s),
                                Text(
                                  l10n.sparringRiskTitle,
                                  style: DsTypography.title.copyWith(
                                    color: DsColors.conditionExhausted,
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: DsSpacing.s),
                            Text(
                              l10n.sparringRiskBody,
                              style: DsTypography.bodySecondary,
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: DsSpacing.xl),
                      if (gymPartners.isEmpty) ...[
                        Text(
                          l10n.sparringNoGymHint,
                          style: DsTypography.bodySecondary,
                        ),
                        const SizedBox(height: DsSpacing.l),
                      ],
                      if (gymPartners.isNotEmpty) ...[
                        Text(l10n.sparringGymPartners, style: DsTypography.overline),
                        const SizedBox(height: DsSpacing.s),
                        for (final partner in gymPartners)
                          _PartnerTile(
                            partner: partner,
                            selected: _selectedId == partner.id,
                            onSelect: () =>
                                setState(() => _selectedId = partner.id),
                          ),
                        const SizedBox(height: DsSpacing.l),
                      ],
                      Text(l10n.sparringSystemPartner, style: DsTypography.overline),
                      const SizedBox(height: DsSpacing.s),
                      for (final partner in systemPartners)
                        _PartnerTile(
                          partner: partner,
                          selected: _selectedId == partner.id,
                          onSelect: () =>
                              setState(() => _selectedId = partner.id),
                        ),
                      if (_coachNote != null) ...[
                        const SizedBox(height: DsSpacing.l),
                        CoachQuoteCard(title: l10n.coachSays, text: _coachNote!),
                      ],
                      if (_error != null) ...[
                        const SizedBox(height: DsSpacing.m),
                        Text(
                          _error!,
                          style: DsTypography.caption
                              .copyWith(color: DsColors.danger),
                        ),
                      ],
                      const SizedBox(height: DsSpacing.xl),
                      DsPrimaryButton(
                        label: _coachNote != null
                            ? l10n.sparringDone
                            : l10n.sparringStart,
                        enabled: _selectedId != null && !_submitting,
                        progress: _submitting,
                        onPressed: _start,
                      ),
                    ],
                  ),
      ),
    );
  }
}

class _PartnerTile extends StatelessWidget {
  const _PartnerTile({
    required this.partner,
    required this.selected,
    required this.onSelect,
  });

  final SparringPartner partner;
  final bool selected;
  final VoidCallback onSelect;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Padding(
      padding: const EdgeInsets.only(bottom: DsSpacing.s),
      child: GestureDetector(
        onTap: onSelect,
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
                    Row(
                      children: [
                        Expanded(
                          child: Text(partner.name, style: DsTypography.title),
                        ),
                        QualitativeChip(
                          label: partner.level.label(l10n),
                          color: switch (partner.level) {
                            PartnerLevel.even => DsColors.info,
                            PartnerLevel.experienced => DsColors.conditionExhausted,
                            PartnerLevel.rookie => DsColors.conditionFresh,
                          },
                        ),
                      ],
                    ),
                    const SizedBox(height: DsSpacing.xs),
                    Text(
                      partner.level.description(l10n),
                      style: DsTypography.caption,
                    ),
                  ],
                ),
              ),
              if (partner.recordLine != null) ...[
                const SizedBox(width: DsSpacing.m),
                Text(
                  partner.recordLine!,
                  style: DsTypography.caption.copyWith(color: DsColors.textMuted),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
