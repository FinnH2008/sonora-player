import dns from 'node:dns/promises';
import net from 'node:net';
import {
  isCloudMetadataHost,
  isPrivateOrReservedIpAddress,
  validateExternalServiceUrl,
  type ValidateExternalUrlOptions,
  ValidationError,
} from '@sonora/core';

export interface ValidateAndResolveExternalUrlOptions extends ValidateExternalUrlOptions {
  skipDnsLookup?: boolean;
}

/**
 * Validates an external service URL synchronously and performs a DNS lookup in
 * production to block hostnames resolving to cloud metadata or restricted IPs.
 */
export async function validateAndResolveExternalUrl(
  rawUrl: string,
  options: ValidateAndResolveExternalUrlOptions = {},
): Promise<string> {
  const validated = validateExternalServiceUrl(rawUrl, options);
  if (options.skipDnsLookup) {
    return validated;
  }

  const parsed = new URL(validated);
  const bareHost = parsed.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(bareHost) !== 0) {
    return validated;
  }

  const originTrusted = (options.trustedOrigins ?? []).some((trusted) => {
    try {
      return new URL(trusted).origin === parsed.origin;
    } catch {
      return false;
    }
  });

  const label = options.label ?? 'External URL';
  let records: Array<{ address: string; family: number }>;
  try {
    records = await dns.lookup(bareHost, { all: true, verbatim: true });
  } catch {
    throw new ValidationError(
      `${label}: Der Server unter dieser Adresse wurde nicht gefunden.`,
    );
  }

  for (const record of records) {
    if (isCloudMetadataHost(record.address)) {
      throw new ValidationError(
        `${label}: Diese Adresse ist aus Sicherheitsgründen gesperrt.`,
      );
    }
    if (
      !options.allowPrivateNetwork &&
      !originTrusted &&
      isPrivateOrReservedIpAddress(record.address)
    ) {
      throw new ValidationError(
        `${label}: Adressen im eigenen Netz sind hier nicht erlaubt.`,
      );
    }
  }

  return validated;
}
