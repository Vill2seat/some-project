import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'api_config.dart';
import 'auth/token_storage.dart';
import 'http/api_client.dart';
import 'mock/mock_game_state.dart';
import 'mock/mock_repositories.dart';
import 'remote/remote_repositories.dart';
import 'repositories.dart';

/// API layer wiring. The app talks to the real backend through [ApiClient]
/// (dio). Tests override [apiClientProvider] with a fake-backed client and
/// [tokenStorageProvider] with [InMemoryTokenStorage].
///
/// The mock repositories stay in lib/api/mock for previews and for the
/// `useRealApi=false` escape hatch (see api_config.dart).

final tokenStorageProvider = Provider<TokenStorage>(
  (ref) => SecureTokenStorage(),
);

/// Indirection so [apiClientProvider] can notify the auth layer without a
/// circular dependency: AuthController (lib/app/app.dart) registers its
/// session-lost callback here at startup.
final authSessionLostCallbackProvider =
    StateProvider<void Function()?>((ref) => null);

final apiClientProvider = Provider<ApiClient>((ref) {
  final client = ApiClient(
    baseUrl: kApiBaseUrl,
    tokenStorage: ref.watch(tokenStorageProvider),
    onLoggedOut: () {
      // The auth controller listens for session loss and shows the
      // auth screen.
      ref.read(authSessionLostCallbackProvider)?.call();
    },
  );
  ref.onDispose(client.dispose);
  return client;
});

/// Mock game state — only for previews and mock-mode screens.
final mockGameStateProvider = Provider<MockGameState>((ref) => MockGameState());

CharacterRepository _character(Ref ref) {
  if (!useRealApi) {
    return MockCharacterRepository(ref.watch(mockGameStateProvider));
  }
  return RemoteCharacterRepository(ref.watch(apiClientProvider));
}

TrainingRepository _training(Ref ref) {
  if (!useRealApi) {
    return MockTrainingRepository(ref.watch(mockGameStateProvider));
  }
  return RemoteTrainingRepository(ref.watch(apiClientProvider));
}

SparringRepository _sparring(Ref ref) {
  if (!useRealApi) {
    return MockSparringRepository(ref.watch(mockGameStateProvider));
  }
  return RemoteSparringRepository(ref.watch(apiClientProvider));
}

GymRepository _gym(Ref ref) {
  if (!useRealApi) {
    return MockGymRepository(ref.watch(mockGameStateProvider));
  }
  return RemoteGymRepository(ref.watch(apiClientProvider));
}

TournamentRepository _tournament(Ref ref) {
  if (!useRealApi) {
    return MockTournamentRepository(ref.watch(mockGameStateProvider));
  }
  return RemoteTournamentRepository(ref.watch(apiClientProvider));
}

FightRepository _fight(Ref ref) {
  if (!useRealApi) {
    return MockFightRepository(ref.watch(mockGameStateProvider));
  }
  return RemoteFightRepository(ref.watch(apiClientProvider));
}

LeaderboardRepository _leaderboard(Ref ref) {
  if (!useRealApi) {
    return MockLeaderboardRepository(ref.watch(mockGameStateProvider));
  }
  return RemoteLeaderboardRepository(ref.watch(apiClientProvider));
}

final characterRepositoryProvider =
    Provider<CharacterRepository>(_character);

final trainingRepositoryProvider =
    Provider<TrainingRepository>(_training);

final sparringRepositoryProvider =
    Provider<SparringRepository>(_sparring);

final gymRepositoryProvider = Provider<GymRepository>(_gym);

final tournamentRepositoryProvider =
    Provider<TournamentRepository>(_tournament);

final fightRepositoryProvider = Provider<FightRepository>(_fight);

final leaderboardRepositoryProvider =
    Provider<LeaderboardRepository>(_leaderboard);

final notificationsRepositoryProvider = Provider<NotificationsRepository>(
  (ref) {
    if (!useRealApi) {
      return MockNotificationsRepository(ref.watch(mockGameStateProvider));
    }
    return RemoteNotificationsRepository(ref.watch(apiClientProvider));
  },
);
