import crypto from 'node:crypto';
import { argon2id } from '@noble/hashes/argon2.js';

export interface Argon2idParams {
  /** Memory cost in KiB (OWASP default: 19456 KiB = 19 MiB) */
  m: number;
  /** Time cost / iterations (OWASP default: 2) */
  t: number;
  /** Parallelism / lanes (OWASP default: 1) */
  p: number;
  /** Output tag length in bytes (default: 32) */
  dkLen: number;
}

export const PRODUCTION_ARGON2ID_PARAMS: Argon2idParams = {
  m: 19456,
  t: 2,
  p: 1,
  dkLen: 32,
};

export const TEST_ARGON2ID_PARAMS: Argon2idParams = {
  m: 1024,
  t: 1,
  p: 1,
  dkLen: 32,
};

export function hashPasswordArgon2id(
  password: string,
  params: Argon2idParams = PRODUCTION_ARGON2ID_PARAMS,
): string {
  const salt = crypto.randomBytes(16);
  const derived = argon2id(Buffer.from(password, 'utf8'), salt, {
    m: params.m,
    t: params.t,
    p: params.p,
    dkLen: params.dkLen,
    version: 0x13,
  });

  const saltB64 = salt.toString('base64').replace(/=+$/, '');
  const hashB64 = Buffer.from(derived).toString('base64').replace(/=+$/, '');

  return `$argon2id$v=19$m=${String(params.m)},t=${String(params.t)},p=${String(params.p)}$${saltB64}$${hashB64}`;
}

const MIN_ARGON2_MEMORY_KIB = 1024;
const MAX_ARGON2_MEMORY_KIB = 131_072; // 128 MiB safety ceiling
const MIN_ARGON2_TIME_COST = 1;
const MAX_ARGON2_TIME_COST = 10;
const MIN_ARGON2_PARALLELISM = 1;
const MAX_ARGON2_PARALLELISM = 8;

export function verifyPasswordArgon2id(
  password: string,
  phcString: string,
): boolean {
  const parts = phcString.split('$');
  // Expected: ['', 'argon2id', 'v=19', 'm=...,t=...,p=...', '<salt_b64>', '<hash_b64>']
  if (parts.length !== 6 || parts[1] !== 'argon2id' || parts[2] !== 'v=19') {
    return false;
  }

  const paramPart = parts[3] ?? '';
  const saltB64 = parts[4] ?? '';
  const hashB64 = parts[5] ?? '';

  const paramMap = new Map<string, number>();
  for (const kv of paramPart.split(',')) {
    const [k, v] = kv.split('=');
    if (k && v) {
      paramMap.set(k.trim(), Number(v));
    }
  }

  const m = paramMap.get('m');
  const t = paramMap.get('t');
  const p = paramMap.get('p');

  if (
    m === undefined ||
    t === undefined ||
    p === undefined ||
    !Number.isInteger(m) ||
    !Number.isInteger(t) ||
    !Number.isInteger(p) ||
    m < MIN_ARGON2_MEMORY_KIB ||
    m > MAX_ARGON2_MEMORY_KIB ||
    t < MIN_ARGON2_TIME_COST ||
    t > MAX_ARGON2_TIME_COST ||
    p < MIN_ARGON2_PARALLELISM ||
    p > MAX_ARGON2_PARALLELISM
  ) {
    return false;
  }

  try {
    const salt = Buffer.from(saltB64, 'base64');
    const expectedHash = Buffer.from(hashB64, 'base64');
    if (
      salt.length < 8 ||
      salt.length > 64 ||
      expectedHash.length < 16 ||
      expectedHash.length > 64
    ) {
      return false;
    }

    const actualHash = Buffer.from(
      argon2id(Buffer.from(password, 'utf8'), salt, {
        m,
        t,
        p,
        dkLen: expectedHash.length,
        version: 0x13,
      }),
    );

    if (actualHash.length !== expectedHash.length) {
      return false;
    }

    return crypto.timingSafeEqual(actualHash, expectedHash);
  } catch {
    return false;
  }
}

export function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

export function constantTimeStringEquals(a: string, b: string): boolean {
  const bufA = sha256Hex(a);
  const bufB = sha256Hex(b);
  return crypto.timingSafeEqual(
    Buffer.from(bufA, 'hex'),
    Buffer.from(bufB, 'hex'),
  );
}

export function generateSessionToken(): {
  rawToken: string;
  tokenHash: string;
} {
  const rawToken = `snr_sess_${crypto.randomBytes(32).toString('hex')}`;
  return {
    rawToken,
    tokenHash: sha256Hex(rawToken),
  };
}

export function generateApiKey(): {
  rawKey: string;
  keyPrefix: string;
  keyHash: string;
} {
  const secretHex = crypto.randomBytes(24).toString('hex');
  const rawKey = `snr_key_${secretHex}`;
  return {
    rawKey,
    keyPrefix: rawKey.slice(0, 12),
    keyHash: sha256Hex(rawKey),
  };
}

export function generateInvitationToken(): {
  rawToken: string;
  tokenHash: string;
} {
  const rawToken = `snr_inv_${crypto.randomBytes(24).toString('hex')}`;
  return {
    rawToken,
    tokenHash: sha256Hex(rawToken),
  };
}

export function generateSetupToken(): string {
  return `snr_setup_${crypto.randomBytes(16).toString('hex')}`;
}

export const SUBSONIC_APP_PASSWORD_KEK_SETTING_KEY =
  'security.subsonic_app_password_kek.secret' as const;

export function generateSubsonicKekHex(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function generateSubsonicAppPassword(): string {
  return `snrsub_${crypto.randomBytes(12).toString('hex')}`;
}

export function encryptSubsonicAppPassword(
  plaintext: string,
  kekHex: string,
): string {
  const key = Buffer.from(kekHex, 'hex');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSubsonicAppPassword(
  payload: string,
  kekHex: string,
): string | null {
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    return null;
  }
  const [, ivHex, tagHex, dataHex] = parts;
  if (!ivHex || !tagHex || !dataHex) {
    return null;
  }
  try {
    const key = Buffer.from(kekHex, 'hex');
    const iv = Buffer.from(ivHex, 'hex');
    const tag = Buffer.from(tagHex, 'hex');
    const data = Buffer.from(dataHex, 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function verifySubsonicMd5Token(
  appPassword: string,
  salt: string,
  token: string,
): boolean {
  const normalizedToken = token.trim().toLowerCase();
  if (!/^[a-f0-9]{32}$/.test(normalizedToken) || salt.length === 0) {
    return false;
  }
  const expected = crypto
    .createHash('md5')
    .update(`${appPassword}${salt}`, 'utf8')
    .digest('hex');
  return constantTimeStringEquals(expected, normalizedToken);
}
