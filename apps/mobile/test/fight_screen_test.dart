import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mma_league/features/fight/fight_screen.dart';

import 'test_helpers.dart';

void main() {
  testWidgets('replay plays the whole engine log to the end', (tester) async {
    final backend = FakeMmaBackend();
    await tester.pumpWidget(
      testApp(backend, const FightScreen(fightId: '101')),
    );
    await settle(tester);

    // Both fighters, live/replay mode switch, VS header.
    expect(find.text('Live'), findsOneWidget);
    expect(find.text('Replay'), findsOneWidget);
    expect(find.text('VS'), findsOneWidget);

    // The log carries cumulative vitals per event (server contract): the
    // bars follow the broadcast from the first delivered event.
    final hpBars = find.byType(LinearProgressIndicator);
    expect(hpBars, findsNWidgets(4)); // HP and ST for both fighters.

    // The replay is paced (220 ms per event); fast-forward through it.
    await tester.pump(const Duration(seconds: 40));
    await tester.pump(const Duration(seconds: 1));

    expect(find.text('The fight is over.'), findsOneWidget);
    // Final vitals come from fights.result: A won by KO (hp_b → 0).
    expect(find.textContaining('· HP'), findsNWidgets(2));
    expect(find.textContaining('· ST'), findsNWidgets(2));
    // Event log rendered along the way.
    expect(find.textContaining('Round'), findsWidgets);
  });

  testWidgets('watching is optional — the result is already decided',
      (tester) async {
    final backend = FakeMmaBackend();
    await tester.pumpWidget(
      testApp(backend, const FightScreen(fightId: '101')),
    );
    await settle(tester);

    expect(find.textContaining('the result is already decided'), findsOneWidget);
  });
}
