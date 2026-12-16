/**
 * API-level error with an HTTP status and a machine-readable code.
 * Thrown by services; rendered by the central error handler.
 */
export class ApiError extends Error {
  statusCode: number;
  code: string;
  details?: Record<string, unknown>;

  constructor(statusCode: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function badRequest(code: string, message: string, details?: Record<string, unknown>): ApiError {
  return new ApiError(400, code, message, details);
}

export function unauthorized(message = 'Authentication required'): ApiError {
  return new ApiError(401, 'unauthorized', message);
}

export function forbidden(code: string, message: string): ApiError {
  return new ApiError(403, code, message);
}

export function notFound(code: string, message: string): ApiError {
  return new ApiError(404, code, message);
}

export function conflict(code: string, message: string, details?: Record<string, unknown>): ApiError {
  return new ApiError(409, code, message, details);
}

export function cooldownError(retryAfterSeconds: number): ApiError {
  return new ApiError(429, 'cooldown', 'Too many actions in a row, slow down', {
    retry_after: retryAfterSeconds,
  });
}

export function serviceUnavailable(code: string, message: string): ApiError {
  return new ApiError(503, code, message);
}
