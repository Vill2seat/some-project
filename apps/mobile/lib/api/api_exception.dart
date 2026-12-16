/// Transport-level error surfaced by the API layer.
///
/// [code] mirrors backend error codes ('cooldown', 'registration_closed',
/// 'not_registered', ...). The UI maps them to localized, calm messages —
/// the client never invents game rules from these codes.
class ApiException implements Exception {
  const ApiException(
    this.code, [
    this.message,
    this.retryAfterSeconds,
    this.daysLeft,
    this.statusCode,
  ]);

  /// Parses the backend error body: {error, message, details?}.
  factory ApiException.fromBackend(
    Map<String, dynamic> body, {
    int? statusCode,
  }) {
    final details = body['details'];
    final detailsMap = details is Map<String, dynamic> ? details : const <String, dynamic>{};
    // Injury payload: details.injury = {kind, days_left}.
    final injury = detailsMap['injury'];
    final injuryMap = injury is Map<String, dynamic> ? injury : const <String, dynamic>{};
    return ApiException(
      (body['error'] as String?) ?? 'unknown',
      body['message'] as String?,
      (detailsMap['retry_after'] as num?)?.toInt(),
      (detailsMap['days_left'] as num?)?.toInt() ??
          (injuryMap['days_left'] as num?)?.toInt(),
      statusCode,
    );
  }

  final String code;
  final String? message;

  /// From a 429 cooldown: honest seconds for the button timer.
  final int? retryAfterSeconds;

  /// From an injury payload: days the body still needs.
  final int? daysLeft;
  final int? statusCode;

  @override
  String toString() => 'ApiException($code, ${message ?? ''})';
}
