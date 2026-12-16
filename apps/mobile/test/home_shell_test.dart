import 'package:flutter_test/flutter_test.dart';
import 'package:mma_league/features/home/home_shell.dart';

import 'test_helpers.dart';

void main() {
  testWidgets('home shows qualitative fighter state and action cards',
      (tester) async {
    final backend = FakeMmaBackend();
    await tester.pumpWidget(
      testApp(backend, HomeShell(profile: testProfile())),
    );
    await settle(tester);
    await settle(tester);

    expect(find.text('Ivan Fadeev'), findsWidgets);
    // Qualitative condition only — never numbers.
    expect(find.text('Fresh'), findsOneWidget);
    expect(find.text('Sparring'), findsOneWidget);
    expect(find.text('Tournament'), findsWidgets);
    // Registration is open on the fake backend (state: registration).
    expect(find.text('Registration is open'), findsOneWidget);
  });

  testWidgets('locale switch flips every string to RU', (tester) async {
    final backend = FakeMmaBackend();
    await tester.pumpWidget(
      testApp(backend, HomeShell(profile: testProfile())),
    );
    await settle(tester);
    await settle(tester);

    // The switch shows the language it switches TO.
    await tester.tap(find.text('RU'));
    await tester.pump();
    await settle(tester);

    expect(find.text('Главная'), findsOneWidget);
    expect(find.text('Бодр'), findsOneWidget);
    expect(find.text('Fresh'), findsNothing);
  });
}
