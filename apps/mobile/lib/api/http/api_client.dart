import 'dart:async';
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:uuid/uuid.dart';

import '../api_exception.dart';
import '../auth/token_storage.dart';

export '../api_config.dart' show apiLocale, useRealApi;

/// HTTP client for the MMA League backend (apps/backend, Fastify).
///
/// Responsibilities:
///  * attaches `Authorization: Bearer <accessToken>`;
///  * on 401: single-flight refresh via POST /v1/auth/refresh, then retries
///    the original request once; if the refresh fails — clears tokens and
///    notifies [onLoggedOut] (the UI falls back to the auth screen);
///  * maps backend error bodies {error, message, details} to [ApiException],
///    carrying retry_after (429 cooldown) and days_left (injury);
///  * `postWithIdempotencyKey` generates a uuid per logical action and keeps
///    it until a response arrives, so a network retry cannot double-apply a
///    daily action (backend Idempotency-Key replay contract).
class ApiClient {
  ApiClient({
    required String baseUrl,
    required this.tokenStorage,
    this.onLoggedOut,
    Dio? dio,
  })  : _ownsDio = dio == null,
        _dio = dio ??
            Dio(BaseOptions(
              baseUrl: baseUrl,
              connectTimeout: const Duration(seconds: 10),
              receiveTimeout: const Duration(seconds: 20),
            )) {
    _dio.interceptors.add(AuthInterceptor(this));
  }

  final Dio _dio;
  final TokenStorage tokenStorage;

  /// True when this client created its own Dio (and should close it).
  final bool _ownsDio;

  /// Called when the session is unrecoverable (refresh failed or logout).
  /// Mutable: tests and the auth controller may attach a callback later.
  void Function()? onLoggedOut;

  /// In-flight idempotency keys, keyed by endpoint. A key survives until a
  /// response (or a definitive server error) arrives; a network-level retry
  /// of the same logical action reuses it.
  final Map<String, String> _pendingIdempotencyKeys = {};

  /// Guards the single-flight refresh.
  Future<bool>? _refreshing;

  Dio get dio => _dio;

  void dispose() {
    if (_ownsDio) _dio.close();
  }

  // --- Auth token plumbing ---------------------------------------------------

  Future<bool> hasTokens() async =>
      (await tokenStorage.readAccessToken()) != null ||
      (await tokenStorage.readRefreshToken()) != null;

  /// POST /v1/auth/login. Stores the returned token pair.
  Future<void> login({required String email, required String password}) async {
    final deviceId = await tokenStorage.deviceId();
    final response = await _dio.post<Map<String, dynamic>>(
      '/v1/auth/login',
      data: {'email': email, 'password': password, 'device_id': deviceId},
    );
    await _storeTokens(_dataMap(response));
  }

  /// POST /v1/auth/register. Stores the returned token pair.
  Future<void> register({required String email, required String password}) async {
    final deviceId = await tokenStorage.deviceId();
    final response = await _dio.post<Map<String, dynamic>>(
      '/v1/auth/register',
      data: {'email': email, 'password': password, 'device_id': deviceId},
    );
    await _storeTokens(_dataMap(response));
  }

  /// POST /v1/auth/logout with the current refresh token, then clears
  /// local storage regardless of the network outcome.
  Future<void> logout() async {
    final refreshToken = await tokenStorage.readRefreshToken();
    try {
      if (refreshToken != null) {
        await _dio.post<void>('/v1/auth/logout', data: {'refresh_token': refreshToken});
      }
    } on DioException {
      // Best effort: the local session is dropped either way.
    } finally {
      await tokenStorage.clear();
      onLoggedOut?.call();
    }
  }

  Future<void> _storeTokens(Map<String, dynamic> body) async {
    final access = body['accessToken'] as String?;
    final refresh = body['refreshToken'] as String?;
    if (access == null || refresh == null) {
      throw const ApiException('invalid_auth_response', 'Token pair missing');
    }
    await tokenStorage.writeTokens(accessToken: access, refreshToken: refresh);
  }

  /// Single-flight refresh. Returns true when a new access token is stored.
  Future<bool> refreshSession() {
    return _refreshing ??= _doRefresh().whenComplete(() => _refreshing = null);
  }

  Future<bool> _doRefresh() async {
    final refreshToken = await tokenStorage.readRefreshToken();
    if (refreshToken == null) return false;
    try {
      final response = await _dio.post<Map<String, dynamic>>(
        '/v1/auth/refresh',
        data: {'refresh_token': refreshToken},
      );
      await _storeTokens(_dataMap(response));
      return true;
    } on DioException {
      await tokenStorage.clear();
      onLoggedOut?.call();
      return false;
    }
  }

  // --- Request helpers -------------------------------------------------------

  Future<dynamic> get(String path, {Map<String, dynamic>? query}) async {
    try {
      final response = await _dio.get<dynamic>(path, queryParameters: query);
      return response.data;
    } on DioException catch (error) {
      throw _toApiException(error);
    }
  }

  Future<dynamic> post(String path, {Object? data}) async {
    try {
      final response = await _dio.post<dynamic>(path, data: data);
      return response.data;
    } on DioException catch (error) {
      throw _toApiException(error);
    }
  }

  Future<dynamic> put(String path, {Object? data}) async {
    try {
      final response = await _dio.put<dynamic>(path, data: data);
      return response.data;
    } on DioException catch (error) {
      throw _toApiException(error);
    }
  }

  /// POST with an Idempotency-Key header. The key is generated once per
  /// logical action (per endpoint until a response arrives); a network-level
  /// retry reuses the same key so the backend replays the stored response
  /// instead of double-applying the action.
  Future<dynamic> postWithIdempotencyKey(String path, {Object? data}) async {
    final key = _pendingIdempotencyKeys.putIfAbsent(path, () => const Uuid().v4());
    try {
      final response = await _dio.post<dynamic>(
        path,
        data: data,
        options: Options(headers: {'Idempotency-Key': key}),
      );
      _pendingIdempotencyKeys.remove(path);
      return response.data;
    } on DioException catch (error) {
      // A 4xx/5xx response means the server judged this exact request — the
      // key is spent. Network/timeout errors keep the key for the next try.
      if (error.response != null) _pendingIdempotencyKeys.remove(path);
      throw _toApiException(error);
    }
  }

  // --- Error mapping ---------------------------------------------------------

  ApiException _toApiException(DioException error) {
    final response = error.response;
    if (response == null) {
      return ApiException('network', error.message);
    }
    final data = response.data;
    if (data is Map<String, dynamic>) {
      return ApiException.fromBackend(data, statusCode: response.statusCode);
    }
    if (data is String && data.isNotEmpty) {
      // Some error paths return plain text.
      try {
        final decoded = jsonDecode(data);
        if (decoded is Map<String, dynamic>) {
          return ApiException.fromBackend(decoded, statusCode: response.statusCode);
        }
      } on FormatException {
        // fall through to the generic mapping
      }
    }
    return ApiException(
      'http_${response.statusCode}',
      error.message,
      null,
      null,
      response.statusCode,
    );
  }

  Map<String, dynamic> _dataMap(Response<dynamic> response) {
    final data = response.data;
    if (data is Map<String, dynamic>) return data;
    throw const ApiException('invalid_response', 'Unexpected response shape');
  }
}

/// Adds the bearer token and implements the 401 → refresh → retry cycle.
///
/// A plain (non-queued) interceptor: a queued interceptor would deadlock,
/// because the refresh POST issued from [onError] would wait for its own
/// [onRequest] behind the in-flight error handler. Concurrency is bounded by
/// the single-flight guard in [ApiClient.refreshSession].
class AuthInterceptor extends Interceptor {
  AuthInterceptor(this._client);

  final ApiClient _client;

  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) async {
    final token = await _client.tokenStorage.readAccessToken();
    if (token != null && token.isNotEmpty) {
      options.headers['Authorization'] = 'Bearer $token';
    }
    handler.next(options);
  }

  @override
  void onError(DioException err, ErrorInterceptorHandler handler) async {
    final status = err.response?.statusCode;
    final isAuthPath = err.requestOptions.path.startsWith('/v1/auth/');
    if (status != 401 || isAuthPath) {
      handler.next(err);
      return;
    }
    // One refresh attempt for the whole app (single flight).
    final refreshed = await _client.refreshSession();
    if (!refreshed) {
      handler.next(err);
      return;
    }
    try {
      final token = await _client.tokenStorage.readAccessToken();
      err.requestOptions.headers['Authorization'] = 'Bearer $token';
      final response = await _client.dio.fetch<dynamic>(err.requestOptions);
      handler.resolve(response);
    } on DioException catch (retryError) {
      handler.next(retryError);
    }
  }
}
