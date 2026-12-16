import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../api/api_config.dart';
import '../api/api_exception.dart';
import '../api/mock/mock_game_state.dart';
import '../api/providers.dart';
import '../design_system/components.dart';
import '../design_system/mma_theme.dart';
import '../domain/character.dart';
import '../features/auth/auth_screen.dart';
import '../features/home/home_shell.dart';
import '../features/onboarding/onboarding_flow.dart';
import 'package:flutter_gen/gen_l10n/app_localizations.dart';

/// App locale; drives both the UI language and which side of the server's
/// localized {ru, en} texts the client displays ([apiLocale]).
class LocaleController extends Notifier<Locale> {
  @override
  Locale build() {
    Intl.defaultLocale = 'ru';
    apiLocale = 'ru';
    MockServer.text = (en, ru) => ru;
    return const Locale('ru');
  }

  void setLocale(Locale locale) {
    Intl.defaultLocale = locale.toString();
    apiLocale = locale.languageCode == 'ru' ? 'ru' : 'en';
    MockServer.text = (en, ru) => locale.languageCode == 'ru' ? ru : en;
    state = locale;
  }
}

final localeProvider =
    NotifierProvider<LocaleController, Locale>(LocaleController.new);

// --- Auth -------------------------------------------------------------------

/// Session states of the auth gate. `unknown` while tokens are being
/// checked on startup; `anonymous` shows the auth screen.
enum AuthStatus { unknown, anonymous, authenticated }

class AuthController extends Notifier<AuthStatus> {
  @override
  AuthStatus build() {
    Future<void>.microtask(_init);
    return AuthStatus.unknown;
  }

  Future<void> _init() async {
    // Session loss (failed refresh, logout) always falls back to the
    // auth screen.
    ref.read(authSessionLostCallbackProvider.notifier).state =
        () => state = AuthStatus.anonymous;
    final client = ref.read(apiClientProvider);
    state = await client.hasTokens()
        ? AuthStatus.authenticated
        : AuthStatus.anonymous;
  }

  Future<void> login(String email, String password) async {
    await ref.read(apiClientProvider).login(email: email, password: password);
    _enterSession();
  }

  Future<void> register(String email, String password) async {
    await ref
        .read(apiClientProvider)
        .register(email: email, password: password);
    _enterSession();
  }

  Future<void> logout() => ref.read(apiClientProvider).logout();

  void _enterSession() {
    state = AuthStatus.authenticated;
    // Fresh session — re-read /v1/me (a returning player may already have
    // a fighter, a new one goes to onboarding).
    ref.invalidate(sessionControllerProvider);
  }
}

final authControllerProvider =
    NotifierProvider<AuthController, AuthStatus>(AuthController.new);

/// The player's fighter profile — the single source of session truth.
/// Null until the fighter is created (onboarding → creation).
class SessionController extends AsyncNotifier<FighterProfile?> {
  @override
  Future<FighterProfile?> build() async {
    try {
      return await ref.read(characterRepositoryProvider).getMe();
    } on ApiException catch (error) {
      // Expired session: the interceptor already tried refresh+retry.
      // Clear the tokens; the auth gate shows the auth screen.
      if (error.statusCode == 401 || error.code == 'unauthorized') {
        await ref.read(apiClientProvider).logout();
      }
      rethrow;
    }
  }

  void completeOnboarding(FighterProfile profile) {
    state = AsyncData(profile);
  }

  /// Re-reads the profile from the server (after training, sparring, gym).
  Future<void> refresh() async {
    state = await AsyncValue.guard(
      () => ref.read(characterRepositoryProvider).getMe(),
    );
  }
}

final sessionControllerProvider =
    AsyncNotifierProvider<SessionController, FighterProfile?>(
  SessionController.new,
);

extension L10nX on BuildContext {
  AppLocalizations get l10n => AppLocalizations.of(this)!;
}

/// Top-level application widget: theme, localization, entry gate.
class MmaLeagueApp extends ConsumerWidget {
  const MmaLeagueApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final locale = ref.watch(localeProvider);
    return MaterialApp(
      title: 'MMA League',
      theme: buildMmaTheme(),
      locale: locale,
      localizationsDelegates: const [
        AppLocalizations.delegate,
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      supportedLocales: AppLocalizations.supportedLocales,
      home: const _EntryGate(),
    );
  }
}

class _EntryGate extends ConsumerWidget {
  const _EntryGate();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final auth = ref.watch(authControllerProvider);
    switch (auth) {
      case AuthStatus.unknown:
        return const Scaffold(body: LoadingView());
      case AuthStatus.anonymous:
        return const AuthScreen();
      case AuthStatus.authenticated:
        final session = ref.watch(sessionControllerProvider);
        return session.when(
          loading: () => const Scaffold(body: LoadingView()),
          error: (error, _) => Scaffold(
            body: ErrorView(
              message: context.l10n.commonError,
              onRetry: () => ref
                  .read(sessionControllerProvider.notifier)
                  .refresh(),
              retryLabel: context.l10n.commonRetry,
            ),
          ),
          data: (profile) => profile == null
              ? const OnboardingFlow()
              : HomeShell(profile: profile),
        );
    }
  }
}

/// Shown after the fighter is created; delegates to the main shell.
typedef FighterCreatedCallback = void Function(FighterProfile profile);
