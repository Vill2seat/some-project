/// Build-time API configuration (docs/tech-stack.md §1).
///
/// Set via --dart-define:
///   flutter run --dart-define=API_BASE_URL=http://10.0.2.2:3000
/// Defaults target the Android emulator, where 10.0.2.2 is the host machine.
const String kApiBaseUrl = String.fromEnvironment(
  'API_BASE_URL',
  defaultValue: 'http://10.0.2.2:3000',
);

/// Base URL of the broadcast WebSocket (same backend in the MVP):
/// ws://host:port/v1/fights/:id/stream?token=JWT
const String kBroadcastWsBaseUrl = String.fromEnvironment(
  'BROADCAST_WS_URL',
  defaultValue: 'ws://10.0.2.2:3000',
);

/// Builds the broadcast stream URI for a fight. The JWT goes into ?token=
/// because browsers/clients cannot set custom headers on a WebSocket
/// handshake (backend broadcast.ts accepts both).
Uri broadcastStreamUri({required String baseUrl, required String fightId, required String token}) {
  return Uri.parse('$baseUrl/v1/fights/$fightId/stream').replace(
    queryParameters: {'token': token},
  );
}

/// Locale of the player, resolved by the UI layer. The backend returns
/// localized qualitative texts as {ru, en}; the client picks one side for
/// display. Set once from LocaleController at startup.
String apiLocale = 'en';

/// True when the app talks to the real backend; false when the in-app mock
/// server serves the repositories (tests, previews).
bool useRealApi = true;
