import { ValidationError } from './errors.js';

function parseIpv4Octets(
  host: string,
): [number, number, number, number] | null {
  const parts = host.split('.');
  if (parts.length !== 4) {
    return null;
  }
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null;
    }
    const n = Number(part);
    if (n < 0 || n > 255) {
      return null;
    }
    nums.push(n);
  }
  const [a, b, c, d] = nums;
  if (
    a === undefined ||
    b === undefined ||
    c === undefined ||
    d === undefined
  ) {
    return null;
  }
  return [a, b, c, d];
}

export function isCloudMetadataHost(hostname: string): boolean {
  const bare = hostname
    .replace(/^\[|\]$/g, '')
    .toLowerCase()
    .replace(/\.+$/, '');
  if (
    bare === 'metadata' ||
    bare === 'metadata.google.internal' ||
    bare.endsWith('.internal')
  ) {
    return true;
  }
  if (bare === 'fd00:ec2::254') {
    return true;
  }
  const ipv4 = parseIpv4Octets(bare);
  if (ipv4 && ipv4[0] === 169 && ipv4[1] === 254) {
    return true;
  }
  if (bare.startsWith('::ffff:')) {
    const mapped = bare.slice('::ffff:'.length);
    const mappedV4 = parseIpv4Octets(mapped);
    if (mappedV4 && mappedV4[0] === 169 && mappedV4[1] === 254) {
      return true;
    }
    if (mapped === 'a9fe:a9fe') {
      return true;
    }
  }
  return false;
}

export function isPrivateOrReservedIpAddress(rawHost: string): boolean {
  const bare = (
    rawHost
      .replace(/^\[|\]$/g, '')
      .toLowerCase()
      .split('%')[0] ?? ''
  ).replace(/\.+$/, '');

  if (
    bare === '' ||
    bare === 'localhost' ||
    bare.endsWith('.localhost') ||
    bare.endsWith('.local') ||
    bare.endsWith('.internal')
  ) {
    return true;
  }

  const ipv4 = parseIpv4Octets(bare);
  if (ipv4) {
    const [a, b] = ipv4;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }

  if (bare.includes(':')) {
    if (bare === '::' || bare === '::1') return true;
    if (bare.startsWith('64:ff9b:') || bare.startsWith('64:ff9b:1:')) {
      return true;
    }
    if (bare.startsWith('::ffff:')) {
      const suffix = bare.slice('::ffff:'.length);
      if (suffix.includes('.')) {
        return isPrivateOrReservedIpAddress(suffix);
      }
      const hexParts = suffix.split(':');
      if (hexParts.length === 2) {
        const hi = Number.parseInt(hexParts[0] ?? '', 16);
        const lo = Number.parseInt(hexParts[1] ?? '', 16);
        if (Number.isFinite(hi) && Number.isFinite(lo)) {
          const reconstructed = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
          return isPrivateOrReservedIpAddress(reconstructed);
        }
      }
      return true;
    }
    // Deprecated IPv4-compatible IPv6 form (::127.0.0.1 or ::7f00:1)
    if (bare.startsWith('::')) {
      const suffix = bare.slice(2);
      if (suffix.includes('.')) {
        return isPrivateOrReservedIpAddress(suffix);
      }
      const hexParts = suffix.split(':').filter(Boolean);
      if (hexParts.length === 1 || hexParts.length === 2) {
        return true;
      }
    }
    const firstHextet = Number.parseInt(bare.split(':')[0] ?? '0', 16);
    if (Number.isFinite(firstHextet)) {
      if ((firstHextet & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
      if ((firstHextet & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
      if ((firstHextet & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    }
  }

  return false;
}

export interface ValidateExternalUrlOptions {
  allowHttp?: boolean;
  allowPrivateNetwork?: boolean;
  trustedOrigins?: readonly string[];
  label?: string;
}

/**
 * Validates user- or admin-supplied external service URLs against SSRF vectors
 * (non-HTTP schemes, embedded credentials, cloud metadata endpoints, and
 * optionally private/loopback networks). Zero-I/O pure validation.
 */
export function validateExternalServiceUrl(
  rawUrl: string,
  options: ValidateExternalUrlOptions = {},
): string {
  const label = options.label ?? 'External URL';
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new ValidationError(`${label}: Das ist keine gültige Adresse.`);
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new ValidationError(
      `${label}: Die Adresse muss mit http:// oder https:// beginnen.`,
    );
  }

  if (parsed.username !== '' || parsed.password !== '') {
    throw new ValidationError(
      `${label}: Die Adresse darf keine Zugangsdaten enthalten.`,
    );
  }

  if (!parsed.hostname) {
    throw new ValidationError(`${label}: In der Adresse fehlt der Servername.`);
  }

  if (isCloudMetadataHost(parsed.hostname)) {
    throw new ValidationError(
      `${label}: Diese Adresse ist aus Sicherheitsgründen gesperrt.`,
    );
  }

  const originTrusted = (options.trustedOrigins ?? []).some((trusted) => {
    try {
      return new URL(trusted).origin === parsed.origin;
    } catch {
      return false;
    }
  });

  if (parsed.protocol === 'http:' && !options.allowHttp && !originTrusted) {
    throw new ValidationError(
      `${label}: Die Adresse muss mit https:// beginnen.`,
    );
  }

  if (
    !options.allowPrivateNetwork &&
    !originTrusted &&
    isPrivateOrReservedIpAddress(parsed.hostname)
  ) {
    throw new ValidationError(
      `${label}: Adressen im eigenen Netz sind hier nicht erlaubt.`,
    );
  }

  return parsed.toString().replace(/\/+$/, '');
}
