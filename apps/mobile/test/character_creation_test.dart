import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mma_league/domain/character.dart';
import 'package:mma_league/domain/character_condition.dart';
import 'package:mma_league/features/character_creation/character_creation_screen.dart';

import 'test_helpers.dart';

void main() {
  testWidgets(
    'creation wizard: name → background → up to 2 traits → 10 points → style',
    (tester) async {
      final backend = FakeMmaBackend();
      FighterProfile? created;
      await tester.pumpWidget(
        testApp(
          backend,
          CharacterCreationScreen(onCompleted: (profile) => created = profile),
        ),
      );
      await tester.pump();

      // Step 1 — identity. Always 20, no numbers beyond the age badge.
      expect(find.text('Create your fighter'), findsOneWidget);
      await tester.enterText(find.byType(TextField), 'Ivan Fadeev');
      await tester.pump();
      await tester.tap(find.text('Next'));
      await tester.pumpAndSettle();

      // Step 2 — 7 backgrounds: pick one, then scroll to prove the count.
      expect(find.text('Boxing'), findsOneWidget);
      await tester.tap(find.text('Boxing'));
      final backgroundList = find.byType(Scrollable).first;
      await tester.scrollUntilVisible(find.text('Sambo'), 120,
          scrollable: backgroundList);
      expect(find.text('Sambo'), findsOneWidget);
      await tester.pump();
      await tester.tap(find.text('Next'));
      await tester.pumpAndSettle();

      // Step 3 — traits, hard limit of 2.
      await tester.tap(find.text('Long arms'));
      await tester.pump();
      await tester.tap(find.text('Iron chin'));
      await tester.pump();
      expect(find.text('2 of 2 selected'), findsOneWidget);
      final traitList = find.byType(Scrollable).first;
      await tester.scrollUntilVisible(find.text('Heavy hands'), 120,
          scrollable: traitList);
      // A third trait must be ignored.
      await tester.tap(find.text('Heavy hands'));
      await tester.tap(find.text('Next'));
      await tester.pumpAndSettle();

      // Step 4 — 10 points across qualitative directions, no stat numbers.
      expect(find.text('Points left: 10'), findsOneWidget);
      final addButtons = find.byIcon(Icons.add);
      for (var i = 0; i < 10; i++) {
        await tester.tap(addButtons.first);
        await tester.pump();
      }
      expect(find.text('Points left: 0'), findsOneWidget);
      await tester.tap(find.text('Next'));
      await tester.pumpAndSettle();

      // Step 5 — style.
      await tester.tap(find.text('Striker'));
      await tester.pump();
      await tester.tap(find.text('Start career'));
      await settle(tester);

      // POST /v1/players went out with the wire keys and an Idempotency-Key;
      // the returned player object drives the created profile.
      expect(created, isNotNull);
      expect(created!.name, 'Ivan Fadeev');
      expect(created!.background, BackgroundId.boxing);
      expect(created!.traits, hasLength(2));
      expect(created!.style, FightStyleId.striker);
      expect(created!.condition, FighterCondition.fresh);

      final createRequest =
          backend.requestWhere((r) => r.path == '/v1/players');
      expect(createRequest, isNotNull);
      expect(createRequest!.header('idempotency-key'), isNotNull);
      final body = createRequest.body as Map<String, dynamic>;
      expect(body['background'], 'boxing');
      expect(body['style'], 'striker');
      expect(body['traits'], ['long_arms', 'iron_chin']);
      // 10 points encoded into the stat allocation.
      expect(
        (body['allocation'] as Map<String, dynamic>).values
            .fold<int>(0, (sum, v) => sum + v as int),
        10,
      );
    },
  );
}
