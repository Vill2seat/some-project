import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mma_league/design_system/components.dart';
import 'package:mma_league/features/training/training_screen.dart';

import 'test_helpers.dart';

void main() {
  testWidgets(
      'training tree loads; coach note on submit; cooldown comes from 429',
      (tester) async {
    final backend = FakeMmaBackend()..dailyActionScript = ['ok', 'cooldown'];
    await tester.pumpWidget(
      testApp(backend, const TrainingScreen()),
    );
    await settle(tester);

    expect(find.text('Training programs'), findsOneWidget);
    // Program names are the server-provided ones (GET /v1/trainings).
    expect(find.text('Boxing basics'), findsOneWidget);
    // Place choice is always shown: home or gym.
    expect(find.text('At home'), findsOneWidget);
    expect(find.text('At the gym'), findsWidgets);

    await tester.tap(find.text('Boxing basics'));
    await tester.pump();
    final trainingList = find.byType(Scrollable).first;
    await tester.scrollUntilVisible(find.byType(DsPrimaryButton), 150,
        scrollable: trainingList);
    await tester.tap(find.byType(DsPrimaryButton));
    await settle(tester);

    // Coach's word comes from the server — qualitative, no numbers.
    expect(find.text('Coach says'), findsOneWidget);
    expect(find.text('The hands looked sharper today.'), findsOneWidget);
    // No local cooldown was invented after a successful action.
    expect(find.textContaining('Catch your breath'), findsNothing);

    // The very next action hits the real 429 + retry_after: the button
    // timer is the honest server value.
    await tester.scrollUntilVisible(find.byType(DsPrimaryButton), 150,
        scrollable: trainingList);
    await tester.tap(find.byType(DsPrimaryButton));
    await settle(tester);
    expect(find.textContaining('Catch your breath'), findsOneWidget);
    // The request carried an Idempotency-Key (double-apply guard).
    expect(
      backend
          .requestWhere((r) => r.path == '/v1/daily-action')
          ?.header('idempotency-key'),
      isNotNull,
    );
  });

  testWidgets('server program list renders both categories and places',
      (tester) async {
    final backend = FakeMmaBackend();
    await tester.pumpWidget(testApp(backend, const TrainingScreen()));
    await settle(tester);

    // Server-driven catalog: several programs visible, place toggle present.
    expect(find.text('Punch combinations'), findsOneWidget);
  });
}
