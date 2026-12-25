import {
  type HealthResponse,
  HealthResponseSchema,
  ValidationError,
} from '@sonora/core';

export function parseHealthPayload(payload: unknown): HealthResponse {
  const parsed = HealthResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new ValidationError('Invalid response payload from /healthz');
  }
  return parsed.data;
}

export async function fetchHealth(): Promise<HealthResponse> {
  const response = await fetch('/healthz', {
    headers: {
      Accept: 'application/json',
    },
  });

  if (!response.ok) {
    throw new ValidationError(
      `Health check failed with HTTP ${String(response.status)}`,
    );
  }

  const raw: unknown = await response.json();
  return parseHealthPayload(raw);
}

export {
  createSonoraApiClient,
  type SonoraApiClient,
  SonoraApiClientError,
  type SonoraClientOptions,
} from './client.js';
