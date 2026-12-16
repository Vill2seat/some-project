import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/intl.dart';
import 'package:dio/dio.dart';
import 'package:flutter_gen/gen_l10n/app_localizations.dart';
import 'package:mma_league/api/auth/token_storage.dart';
import 'package:mma_league/api/http/api_client.dart';
import 'package:mma_league/api/providers.dart';
import 'package:mma_league/app/app.dart';
import 'package:mma_league/design_system/mma_theme.dart';
import 'package:mma_league/domain/character.dart';
import 'package:mma_league/domain/character_condition.dart';

import 'fake_backend.dart';

export 'fake_backend.dart';

/// Shared widget-test wiring: the REAL dio client + remote repositories,
/// pointed at [FakeMmaBackend] (a dio adapter). This tests the actual
/// integration path — interceptors, Authorization header, error mapping —
/// instead of mock repositories.

FighterProfile testProfile() => const FighterProfile(
      id: '1',
      name: 'Ivan Fadeev',
      background: BackgroundId.boxing,
      traits: [TraitId.ironJaw],
      style: FightStyleId.striker,
      condition: FighterCondition.fresh,
      wins: 0,
      losses: 0,
    );

InMemoryTokenStorage tokenStorageFor(FakeMmaBackend backend) {
  final storage = InMemoryTokenStorage();
  storage.accessToken = backend.accessToken;
  storage.refreshToken = backend.refreshToken;
  return storage;
}

ApiClient apiClientFor(FakeMmaBackend backend) {
  final dio = Dio(BaseOptions(baseUrl: 'http://fake.test'));
  dio.httpClientAdapter = backend.adapter;
  return ApiClient(
    baseUrl: 'http://fake.test',
    tokenStorage: tokenStorageFor(backend),
    dio: dio,
  );
}

/// English UI by default (so ARB strings can be asserted directly).
class TestLocaleController extends LocaleController {
  @override
  Locale build() {
    Intl.defaultLocale = 'en';
    apiLocale = 'en';
    return const Locale('en');
  }
}

class _TestApp extends ConsumerWidget {
  const _TestApp({required this.backend, required this.child});

  final FakeMmaBackend backend;
  final Widget child;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final locale = ref.watch(localeProvider);
    return MaterialApp(
      theme: buildMmaTheme(),
      locale: locale,
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      home: child,
    );
  }
}

Widget testApp(FakeMmaBackend backend, Widget child) => ProviderScope(
      overrides: [
        localeProvider.overrideWith(TestLocaleController.new),
        tokenStorageProvider
            .overrideWithValue(tokenStorageFor(backend)),
        apiClientProvider.overrideWithValue(apiClientFor(backend)),
      ],
      child: _TestApp(backend: backend, child: child),
    );

/// Lets a fake response settle (the fake adapter is instant; a frame is
/// enough for futures microtasks and Riverpod to rebuild).
Future<void> settle(WidgetTester tester) async {
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 50));
}
