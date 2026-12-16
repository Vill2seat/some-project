import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app.dart';
import '../../design_system/components.dart';
import '../../design_system/mma_theme.dart';
import '../character_creation/character_creation_screen.dart';

/// Intro (docs/vision.md §1.1 path, step 1): the philosophy is shown before
/// the first move — when to stop, how skills form, when tournaments happen,
/// how fights are decided. Four pages, no urgency styling, no skip-shaming.
class OnboardingFlow extends ConsumerStatefulWidget {
  const OnboardingFlow({super.key});

  @override
  ConsumerState<OnboardingFlow> createState() => _OnboardingFlowState();
}

class _OnboardingFlowState extends ConsumerState<OnboardingFlow> {
  final PageController _controller = PageController();
  int _page = 0;

  static const int _pageCount = 4;

  void _next() {
    if (_page < _pageCount - 1) {
      _controller.nextPage(
        duration: const Duration(milliseconds: 300),
        curve: Curves.easeOut,
      );
    } else {
      _openCreation();
    }
  }

  void _openCreation() {
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => CharacterCreationScreen(
          onCompleted: (profile) {
            Navigator.of(context).pop();
            ref.read(sessionControllerProvider.notifier).completeOnboarding(profile);
          },
        ),
      ),
    );
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final pages = [
      (l10n.onboardingPage1Title, l10n.onboardingPage1Body, Icons.self_improvement),
      (l10n.onboardingPage2Title, l10n.onboardingPage2Body, Icons.record_voice_over),
      (l10n.onboardingPage3Title, l10n.onboardingPage3Body, Icons.emoji_events),
      (l10n.onboardingPage4Title, l10n.onboardingPage4Body, Icons.smart_display),
    ];

    return Scaffold(
      body: SafeArea(
        child: Column(
          children: [
            Align(
              alignment: Alignment.centerRight,
              child: TextButton(
                onPressed: _openCreation,
                child: Text(l10n.onboardingSkip),
              ),
            ),
            Expanded(
              child: PageView.builder(
                controller: _controller,
                itemCount: _pageCount,
                onPageChanged: (page) => setState(() => _page = page),
                itemBuilder: (context, index) {
                  final (title, body, icon) = pages[index];
                  return Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: DsSpacing.xl,
                    ),
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Icon(icon, size: 56, color: DsColors.accent),
                        const SizedBox(height: DsSpacing.xl),
                        Text(title, style: DsTypography.display),
                        const SizedBox(height: DsSpacing.l),
                        Text(body, style: DsTypography.bodySecondary),
                      ],
                    ),
                  );
                },
              ),
            ),
            Padding(
              padding: const EdgeInsets.all(DsSpacing.l),
              child: Row(
                children: [
                  Row(
                    children: [
                      for (var i = 0; i < _pageCount; i++)
                        Container(
                          width: i == _page ? 20 : 8,
                          height: 8,
                          margin: const EdgeInsets.only(right: DsSpacing.s),
                          decoration: BoxDecoration(
                            color: i == _page
                                ? DsColors.accent
                                : DsColors.stroke,
                            borderRadius: BorderRadius.circular(4),
                          ),
                        ),
                    ],
                  ),
                  const Spacer(),
                  SizedBox(
                    width: 160,
                    child: DsPrimaryButton(
                      label: _page == _pageCount - 1
                          ? l10n.onboardingStart
                          : l10n.commonNext,
                      onPressed: _next,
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
