import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mma_league/features/sparring/sparring_screen.dart';

import 'test_helpers.dart';

void main() {
  testWidgets('sparring offers the gym members by name and the system pick',
      (tester) async {
    final backend = FakeMmaBackend()
      ..meGymRef = {'id': 2, 'name': 'Iron House'};
    await tester.pumpWidget(
      testApp(backend, const SparringScreen()),
    );
    await settle(tester);
    await settle(tester);

    // Partners come from GET /v1/gyms/:id members [{player_id, name}].
    expect(find.text('Viktor'), findsOneWidget);
    expect(find.text('Sasha Kova'), findsOneWidget);
    // Myself is not on the list.
    expect(find.text('Ivan Fadeev'), findsNothing);
    // The system pick is always available.
    expect(find.text('System pick'), findsOneWidget);

    await tester.tap(find.text('Sasha Kova'));
    final list = find.byType(Scrollable).first;
    await tester.scrollUntilVisible(find.text('Start sparring'), 200,
        scrollable: list);
    await tester.tap(find.text('Start sparring'));
    await settle(tester);
    await settle(tester);

    // The pick is sent as partner_player_id (name → player_id mapping).
    final sparring = backend
        .requestWhere((r) => r.path == '/v1/daily-action/sparring')!;
    expect(sparring.body['partner_player_id'], 12);
    expect(sparring.body['training_id'], 14);
  });

  testWidgets('without a gym only the system pick is offered',
      (tester) async {
    final backend = FakeMmaBackend();
    await tester.pumpWidget(
      testApp(backend, const SparringScreen()),
    );
    await settle(tester);
    await settle(tester);

    expect(find.text('System pick'), findsOneWidget);
    expect(find.text('Viktor'), findsNothing);
  });
}
