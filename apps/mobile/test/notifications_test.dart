import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mma_league/features/fight/fight_screen.dart';
import 'package:mma_league/features/home/home_shell.dart';
import 'package:mma_league/features/notifications/notifications_screen.dart';

import 'test_helpers.dart';

void main() {
  testWidgets('notifications list renders the functional server types',
      (tester) async {
    final backend = FakeMmaBackend();
    await tester.pumpWidget(
      testApp(backend, const NotificationsScreen()),
    );
    await settle(tester);
    await settle(tester);

    expect(find.text('Notifications'), findsOneWidget);
    expect(find.text('Fight result'), findsOneWidget);
    expect(find.text('The bracket is set'), findsOneWidget);
    expect(find.text('Tournament finished'), findsOneWidget);
    expect(find.text('You are the season champion!'), findsOneWidget);
    // fight_result payload is rendered as words, per the fixed schema.
    expect(find.text('Marco Rossi · Win · Knockout'), findsOneWidget);
    // bracket_created carries public bracket facts.
    expect(find.textContaining('8 fighters'), findsOneWidget);
    // tournament_finished carries a personal bracket place.
    expect(find.textContaining('Your place in the bracket: 2'), findsOneWidget);
    // Champion names arrive in the payload and are rendered as lines.
    expect(find.text('New champion: Artur Volkov'), findsOneWidget);
    // The champion type shows the localized season, not the server message.
    expect(find.text('Season 6/2024'), findsOneWidget);
    expect(find.textContaining('Вы — чемпион'), findsNothing);
    // Functional only — no retention mechanics anywhere.
    expect(find.textContaining('Come back'), findsNothing);
    expect(find.textContaining('streak'), findsNothing);
  });

  testWidgets('mark all read clears the unread markers', (tester) async {
    final backend = FakeMmaBackend();
    await tester.pumpWidget(
      testApp(backend, const NotificationsScreen()),
    );
    await settle(tester);
    await settle(tester);

    expect(find.text('Mark all read'), findsOneWidget);
    await tester.tap(find.text('Mark all read'));
    await settle(tester);
    await settle(tester);

    // The POST reached the backend and the UI dropped the unread state.
    expect(
      backend.requestWhere((r) => r.path == '/v1/notifications/read'),
      isNotNull,
    );
    expect(find.text('Mark all read'), findsNothing);
  });

  testWidgets('a fight_result notification opens the fight screen',
      (tester) async {
    final backend = FakeMmaBackend();
    await tester.pumpWidget(
      testApp(backend, const NotificationsScreen()),
    );
    await settle(tester);
    await settle(tester);

    await tester.tap(find.text('Fight result'));
    await settle(tester);
    await settle(tester);

    expect(find.byType(FightScreen), findsOneWidget);
  });

  testWidgets('home shows the unread badge on the bell', (tester) async {
    final backend = FakeMmaBackend();
    await tester.pumpWidget(
      testApp(backend, HomeShell(profile: testProfile())),
    );
    await settle(tester);
    await settle(tester);

    final bell = find.byKey(const Key('notifications_bell'));
    expect(bell, findsOneWidget);
    // Two unread notifications from the fake backend.
    final badge = find.descendant(
      of: bell,
      matching: find.text('2'),
    );
    expect(badge, findsOneWidget);
  });
}
