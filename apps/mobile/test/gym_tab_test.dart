import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mma_league/features/gym/gym_tab.dart';

import 'test_helpers.dart';

Future<void> _scrollTo(WidgetTester tester, Finder target) async {
  for (var i = 0; i < 12; i++) {
    if (target.evaluate().isNotEmpty) return;
    await tester.drag(find.byType(ListView).first, const Offset(0, -150));
    await tester.pump();
  }
}

void main() {
  testWidgets('joining by invite code resolves the code and shows the gym',
      (tester) async {
    final backend = FakeMmaBackend();
    await tester.pumpWidget(testApp(backend, const Scaffold(body: GymTab())));
    await settle(tester);

    await tester.enterText(
        find.widgetWithText(TextField, 'Invite code'), 'MMA-4242');
    await _scrollTo(tester, find.text('Join by invite'));
    await tester.tap(find.text('Join by invite').last);
    await settle(tester);
    await settle(tester);
    await settle(tester);

    // by-code resolve happened first, then the join with the gym id.
    expect(
      backend.requestWhere((r) => r.path.contains('/by-code/MMA-4242')),
      isNotNull,
    );
    final join = backend.requestLastWhere(
        (r) => RegExp(r'^/v1/gyms/\d+/join$').hasMatch(r.path));
    expect(join, isNotNull);
    expect(join!.body['invite_code'], 'MMA-4242');

    // The gym view renders from GET /v1/gyms/:id.
    expect(find.text('Iron House'), findsNWidgets(2)); // title + leaderboard row
    expect(find.text('Members'), findsOneWidget);
    // Owner sees the invite code read from the view (no regeneration).
    expect(find.textContaining('MMA-4242'), findsOneWidget);
    expect(
      backend.requestWhere((r) => r.path.contains('/invites')),
      isNull,
    );
  });

  testWidgets('an unknown invite code stays on the no-gym view',
      (tester) async {
    final backend = FakeMmaBackend();
    await tester.pumpWidget(testApp(backend, const Scaffold(body: GymTab())));
    await settle(tester);

    await tester.enterText(
        find.widgetWithText(TextField, 'Invite code'), 'WRONG');
    await _scrollTo(tester, find.text('Join by invite'));
    await tester.tap(find.text('Join by invite').last);
    await settle(tester);
    await settle(tester);

    // Still without a gym — the create/join view stays.
    expect(find.text('Iron House'), findsNothing);
    expect(find.textContaining('Invite code'), findsWidgets);
  });
}
