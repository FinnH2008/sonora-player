export type SonoraErrorCode =
  | 'CONFIG_ERROR'
  | 'DATABASE_ERROR'
  | 'VALIDATION_ERROR'
  | 'AUTH_ERROR'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'RATE_LIMITED'
  | 'RANGE_NOT_SATISFIABLE'
  | 'UPSTREAM_ERROR'
  | 'INTERNAL_ERROR';

export class SonoraError extends Error {
  public readonly code: SonoraErrorCode;
  public readonly statusCode: number;

  constructor(
    message: string,
    code: SonoraErrorCode = 'INTERNAL_ERROR',
    statusCode = 500,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = new.target.name;
    this.code = code;
    this.statusCode = statusCode;
  }
}

export class ConfigError extends SonoraError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, 'CONFIG_ERROR', 500, options);
  }
}

export class DatabaseError extends SonoraError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, 'DATABASE_ERROR', 500, options);
  }
}

export class ValidationError extends SonoraError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, 'VALIDATION_ERROR', 400, options);
  }
}

export class AuthError extends SonoraError {
  constructor(message = 'Bitte melde dich an.', options?: ErrorOptions) {
    super(message, 'AUTH_ERROR', 401, options);
  }
}

export class ForbiddenError extends SonoraError {
  constructor(
    message = 'Dafür fehlt dir die Berechtigung.',
    options?: ErrorOptions,
  ) {
    super(message, 'FORBIDDEN', 403, options);
  }
}

export class NotFoundError extends SonoraError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, 'NOT_FOUND', 404, options);
  }
}

export class RateLimitError extends SonoraError {
  constructor(
    message = 'Das war etwas viel auf einmal. Versuch es gleich noch einmal.',
    options?: ErrorOptions,
  ) {
    super(message, 'RATE_LIMITED', 429, options);
  }
}

/**
 * A service outside of Sonora (radio station, directory, local AI, speaker)
 * did not answer as expected. The request itself was fine.
 */
export class UpstreamError extends SonoraError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, 'UPSTREAM_ERROR', 502, options);
  }
}

export class RangeNotSatisfiableError extends SonoraError {
  public readonly totalSizeBytes: number;

  constructor(
    totalSizeBytes: number,
    message = 'Diese Stelle gibt es in der Datei nicht.',
    options?: ErrorOptions,
  ) {
    super(message, 'RANGE_NOT_SATISFIABLE', 416, options);
    this.totalSizeBytes = totalSizeBytes;
  }
}
