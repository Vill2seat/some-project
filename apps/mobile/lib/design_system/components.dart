import 'package:flutter/material.dart';

import '../domain/character_condition.dart';
import 'package:flutter_gen/gen_l10n/app_localizations.dart';

import 'condition_l10n.dart';
import 'mma_theme.dart';

/// Reusable components of the MMA League design system.

/// Primary filled action button.
class DsPrimaryButton extends StatelessWidget {
  const DsPrimaryButton({
    required this.label,
    this.onPressed,
    this.enabled = true,
    this.progress = false,
    super.key,
  });

  final String label;
  final VoidCallback? onPressed;
  final bool enabled;
  final bool progress;

  @override
  Widget build(BuildContext context) {
    return FilledButton(
      onPressed: enabled && !progress ? onPressed : null,
      style: FilledButton.styleFrom(
        backgroundColor: DsColors.accent,
        disabledBackgroundColor: DsColors.accentDim,
        foregroundColor: Colors.white,
        disabledForegroundColor: Colors.white.withOpacity(0.6),
        minimumSize: const Size.fromHeight(52),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(DsRadius.button),
        ),
        textStyle: DsTypography.title,
      ),
      child: progress
          ? const SizedBox(
              width: 22,
              height: 22,
              child: CircularProgressIndicator(
                strokeWidth: 2.4,
                color: Colors.white,
              ),
            )
          : Text(label),
    );
  }
}

/// Secondary outlined / tonal button.
class DsSecondaryButton extends StatelessWidget {
  const DsSecondaryButton({
    required this.label,
    this.onPressed,
    this.enabled = true,
    super.key,
  });

  final String label;
  final VoidCallback? onPressed;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    return OutlinedButton(
      onPressed: enabled ? onPressed : null,
      style: OutlinedButton.styleFrom(
        foregroundColor: DsColors.textPrimary,
        disabledForegroundColor: DsColors.textDisabled,
        side: const BorderSide(color: DsColors.stroke),
        minimumSize: const Size.fromHeight(52),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(DsRadius.button),
        ),
        textStyle: DsTypography.title,
      ),
      child: Text(label),
    );
  }
}

/// Standard surface card.
class DsCard extends StatelessWidget {
  const DsCard({
    required this.child,
    this.padding = const EdgeInsets.all(DsSpacing.l),
    this.borderColor,
    super.key,
  });

  final Widget child;
  final EdgeInsetsGeometry padding;
  final Color? borderColor;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: padding,
      decoration: BoxDecoration(
        color: DsColors.surface,
        borderRadius: BorderRadius.circular(DsRadius.card),
        border: Border.all(color: borderColor ?? DsColors.stroke),
      ),
      child: child,
    );
  }
}

/// Overline + title section header.
class DsSectionHeader extends StatelessWidget {
  const DsSectionHeader({required this.title, this.subtitle, super.key});

  final String title;
  final String? subtitle;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: DsSpacing.m),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(title, style: DsTypography.headline),
          if (subtitle != null) ...[
            const SizedBox(height: DsSpacing.xs),
            Text(subtitle!, style: DsTypography.bodySecondary),
          ],
        ],
      ),
    );
  }
}

/// Qualitative fighter condition badge (fresh / tired / exhausted / injured).
/// Colors and wording only — never numbers.
class ConditionBadge extends StatelessWidget {
  const ConditionBadge({required this.condition, super.key});

  final FighterCondition condition;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context)!;
    return Container(
      padding: const EdgeInsets.symmetric(
        horizontal: DsSpacing.m,
        vertical: DsSpacing.s,
      ),
      decoration: BoxDecoration(
        color: condition.color.withOpacity(0.14),
        borderRadius: BorderRadius.circular(DsRadius.badge),
        border: Border.all(color: condition.color),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 8,
            height: 8,
            decoration: BoxDecoration(
              color: condition.color,
              shape: BoxShape.circle,
            ),
          ),
          const SizedBox(width: DsSpacing.s),
          Text(
            condition.labelOf(l10n),
            style: DsTypography.caption.copyWith(
              color: condition.color,
              fontWeight: FontWeight.w700,
            ),
          ),
        ],
      ),
    );
  }
}

/// Small neutral chip for qualitative labels (partner level, gym bonus...).
class QualitativeChip extends StatelessWidget {
  const QualitativeChip({
    required this.label,
    this.color = DsColors.textSecondary,
    super.key,
  });

  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(
        horizontal: DsSpacing.s,
        vertical: DsSpacing.xs + 2,
      ),
      decoration: BoxDecoration(
        color: color.withOpacity(0.12),
        borderRadius: BorderRadius.circular(DsRadius.badge),
      ),
      child: Text(
        label,
        style: DsTypography.caption.copyWith(color: color),
      ),
    );
  }
}

/// Horizontal state bar for public fight numbers (HP / stamina).
/// The value comes from the server event stream — the client only renders it.
class LabeledBar extends StatelessWidget {
  const LabeledBar({
    required this.label,
    required this.value,
    required this.color,
    super.key,
  });

  final String label;
  final double value; // 0..1, server-provided
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Text(label, style: DsTypography.caption),
          ],
        ),
        const SizedBox(height: DsSpacing.xs),
        ClipRRect(
          borderRadius: BorderRadius.circular(DsSpacing.xs),
          child: TweenAnimationBuilder<double>(
            // The bar glides to each server value instead of jumping —
            // the numbers themselves stay exactly as the server sent them.
            tween: Tween(end: value.clamp(0.0, 1.0)),
            duration: const Duration(milliseconds: 450),
            curve: Curves.easeOutCubic,
            builder: (context, animatedValue, _) => LinearProgressIndicator(
              value: animatedValue,
              minHeight: 6,
              backgroundColor: DsColors.surfaceHigh,
              valueColor: AlwaysStoppedAnimation<Color>(color),
            ),
          ),
        ),
      ],
    );
  }
}

/// Full-screen loading view.
class LoadingView extends StatelessWidget {
  const LoadingView({super.key});

  @override
  Widget build(BuildContext context) {
    return const Center(
      child: Padding(
        padding: EdgeInsets.all(DsSpacing.xxl),
        child: CircularProgressIndicator(color: DsColors.accent),
      ),
    );
  }
}

/// Full-screen error view with retry.
class ErrorView extends StatelessWidget {
  const ErrorView({
    required this.message,
    this.onRetry,
    this.retryLabel,
    super.key,
  });

  final String message;
  final VoidCallback? onRetry;
  final String? retryLabel;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(DsSpacing.xl),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(message, style: DsTypography.bodySecondary, textAlign: TextAlign.center),
            if (onRetry != null) ...[
              const SizedBox(height: DsSpacing.l),
              DsSecondaryButton(label: retryLabel ?? '↺', onPressed: onRetry),
            ],
          ],
        ),
      ),
    );
  }
}

/// Empty state with a calm, non-pushy message.
class EmptyView extends StatelessWidget {
  const EmptyView({required this.message, super.key});

  final String message;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.all(DsSpacing.xl),
      child: Text(
        message,
        style: DsTypography.bodySecondary,
        textAlign: TextAlign.center,
      ),
    );
  }
}

/// Coach's word — the qualitative feedback card.
class CoachQuoteCard extends StatelessWidget {
  const CoachQuoteCard({required this.title, required this.text, super.key});

  final String title;
  final String text;

  @override
  Widget build(BuildContext context) {
    return DsCard(
      borderColor: DsColors.goldDim,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Icon(Icons.format_quote, size: 18, color: DsColors.gold),
              const SizedBox(width: DsSpacing.s),
              Text(
                title,
                style: DsTypography.overline.copyWith(color: DsColors.gold),
              ),
            ],
          ),
          const SizedBox(height: DsSpacing.s),
          Text(text, style: DsTypography.body),
        ],
      ),
    );
  }
}
