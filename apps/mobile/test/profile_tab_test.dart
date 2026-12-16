import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mma_league/features/profile/profile_tab.dart';

import 'test_helpers.dart';

void main() {
  testWidgets('profile shows career results, leaderboard and hall of fame',
      (tester) async {
    final backend = FakeMmaBackend();
    await tester.pumpWidget(
      testApp(backend, const ProfileTab()),
    );
    await settle(tester);
    await settle(tester);

    // Public results only: record as wins/losses, never characteristics.
    // Career comes from GET /v1/me {career: {wins, losses, titles, defenses}}.
    expect(find.text('Record'), findsOneWidget);
    expect(find.textContaining('3 wins'), findsOneWidget);
    expect(find.textContaining('1 losses'), findsOneWidget);
    // One title → the belt is on; defenses from the same career block.
    expect(find.text('League champion'), findsOneWidget);
    // Twice: the career block and Artur Volkov's hall-of-fame archive row
    // (2 defenses) — both render the same label.
    expect(find.textContaining('Title defenses: 2'), findsNWidgets(2));

    final profileList = find.byType(Scrollable).first;
    // Scroll target must be unique: 'Artur Volkov' now matches both the
    // leaderboard row and his hall-of-fame archive row.
    await tester.scrollUntilVisible(find.text('Hall of Fame'), 200,
        scrollable: profileList);
    expect(find.text('Leaderboard'), findsOneWidget);
    expect(find.text('Hall of Fame'), findsOneWidget);
  });

  testWidgets('hall of fame lists the champions history archive', (tester) async {
    final backend = FakeMmaBackend()..championName = 'Artur Volkov';
    await tester.pumpWidget(
      testApp(backend, const ProfileTab()),
    );
    await settle(tester);
    await settle(tester);

    final profileList = find.byType(Scrollable).first;
    await tester.scrollUntilVisible(find.text('Hall of Fame'), 300,
        scrollable: profileList);
    // The archive lists every season, each champion once on the board
    // (leaderboard) and once in the hall of fame.
    expect(find.text('Artur Volkov'), findsNWidgets(2));
    expect(find.text('Marco Rossi'), findsNWidgets(2));
    expect(find.textContaining('Season 6/2025'), findsOneWidget);
    expect(find.textContaining('Season 6/2024'), findsOneWidget);
  });
}
