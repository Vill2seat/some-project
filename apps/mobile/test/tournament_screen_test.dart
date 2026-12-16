import 'package:flutter_test/flutter_test.dart';
import 'package:mma_league/features/tournament/tournament_screen.dart';

import 'test_helpers.dart';

void main() {
  testWidgets('open registration window → enter, then see registered state',
      (tester) async {
    final backend = FakeMmaBackend();
    await tester.pumpWidget(
      testApp(backend, const TournamentTab()),
    );
    await settle(tester);

    // Season title rendered from the server season number.
    expect(find.text('Season 6/2025'), findsOneWidget);
    // Open window: the honest deadline is shown next to the enter button.
    expect(find.text('Enter the tournament'), findsOneWidget);
    expect(find.textContaining('Registration closes'), findsOneWidget);

    await tester.ensureVisible(find.text('Enter the tournament'));
    await tester.tap(find.text('Enter the tournament'));
    await settle(tester);
    await settle(tester);

    expect(find.text('You are registered'), findsOneWidget);
    // Tactic choice appears only after registration; it is one-shot.
    expect(find.text('Tournament tactic'), findsOneWidget);
    // The player picks a tactic; the PUT payload is numeric.
    await tester.tap(find.text('Balanced'));
    await settle(tester);
    final tacticsRequest =
        backend.requestWhere((r) => r.path == '/v1/tournament/tactics');
    expect(tacticsRequest, isNotNull);
    expect(tacticsRequest!.body, contains('tactics'));

    // After the pick the tiles are disabled (my_tactics is no longer null):
    // the chosen one stays highlighted and a tap on another tile cannot
    // fire a second PUT.
    await tester.tap(find.text('Aggressive'));
    await settle(tester);
    await settle(tester);
    expect(
      backend.adapter.requests
          .where((r) => r.path == '/v1/tournament/tactics')
          .length,
      1,
    );
    expect(find.text('Balanced'), findsOneWidget);
  });

  testWidgets('closed registration window → honest closed state',
      (tester) async {
    final backend = FakeMmaBackend()..tournamentState = 'locked';
    await tester.pumpWidget(
      testApp(backend, const TournamentTab()),
    );
    await settle(tester);

    expect(find.textContaining('Registration is closed'), findsOneWidget);
    expect(find.text('Enter the tournament'), findsNothing);
  });
}
