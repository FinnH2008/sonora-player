import {
  createHash,
  generateKeyPairSync,
  type KeyObject,
  randomBytes,
  sign,
} from 'node:crypto';
import net from 'node:net';
import { ValidationError } from '@sonora/core';

/**
 * Minimal X.509 v3 writer (P-256, SHA-256). Node can read certificates but not
 * create them, and the image ships no openssl binary.
 */

const TAG = {
  boolean: 0x01,
  integer: 0x02,
  bitString: 0x03,
  octetString: 0x04,
  oid: 0x06,
  utf8String: 0x0c,
  generalizedTime: 0x18,
  sequence: 0x30,
  set: 0x31,
} as const;

function der(tag: number, ...parts: readonly Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  if (body.length < 0x80) {
    return Buffer.concat([Buffer.from([tag, body.length]), body]);
  }
  const length: number[] = [];
  for (let rest = body.length; rest > 0; rest = Math.floor(rest / 256)) {
    length.unshift(rest % 256);
  }
  return Buffer.concat([
    Buffer.from([tag, 0x80 | length.length, ...length]),
    body,
  ]);
}

function oid(dotted: string): Buffer {
  const [first = 0, second = 0, ...rest] = dotted.split('.').map(Number);
  const bytes = [first * 40 + second];
  for (const arc of rest) {
    const chunk = [arc % 128];
    for (let left = Math.floor(arc / 128); left > 0;) {
      chunk.unshift((left % 128) | 0x80);
      left = Math.floor(left / 128);
    }
    bytes.push(...chunk);
  }
  return der(TAG.oid, Buffer.from(bytes));
}

function bitString(body: Buffer, unusedBits = 0): Buffer {
  return der(TAG.bitString, Buffer.from([unusedBits]), body);
}

function time(date: Date): Buffer {
  const text = date.toISOString().replace(/[-:T]|\.\d+/g, '');
  return der(TAG.generalizedTime, Buffer.from(text, 'ascii'));
}

function name(commonName: string): Buffer {
  return der(
    TAG.sequence,
    der(
      TAG.set,
      der(
        TAG.sequence,
        oid('2.5.4.3'),
        der(TAG.utf8String, Buffer.from(commonName, 'utf8')),
      ),
    ),
  );
}

function extension(id: string, isCritical: boolean, value: Buffer): Buffer {
  return der(
    TAG.sequence,
    oid(id),
    ...(isCritical ? [der(TAG.boolean, Buffer.from([0xff]))] : []),
    der(TAG.octetString, value),
  );
}

/** GeneralName choices: context tags 2 (DNS name) and 7 (IP address). */
const dnsName = (value: string) => der(0x82, Buffer.from(value, 'ascii'));
const ipName = (bytes: readonly number[]) => der(0x87, Buffer.from(bytes));

const ipv4Bytes = (value: string) => value.split('.').map(Number);

/** What the authority may ever vouch for: private addresses and home names. */
const HOME_NETWORKS = [
  ['10.0.0.0', '255.0.0.0'],
  ['172.16.0.0', '255.240.0.0'],
  ['192.168.0.0', '255.255.0.0'],
  ['100.64.0.0', '255.192.0.0'],
  ['127.0.0.0', '255.0.0.0'],
] as const;
export const HOME_DOMAINS = [
  'localhost',
  'local',
  'lan',
  'home',
  'internal',
  'home.arpa',
  'fritz.box',
] as const;

/** True for hosts the home certificate is allowed to cover. */
export function isHomeHost(host: string): boolean {
  if (net.isIP(host) === 4) {
    const toInt = (value: string) =>
      ipv4Bytes(value).reduce((sum, part) => sum * 256 + part, 0);
    return HOME_NETWORKS.some(([base, mask]) => {
      const size = 2 ** 32 - toInt(mask);
      return Math.floor(toInt(host) / size) === Math.floor(toInt(base) / size);
    });
  }
  return (
    /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(
      host,
    ) &&
    HOME_DOMAINS.some(
      (domain) => host === domain || host.endsWith(`.${domain}`),
    )
  );
}

export interface IssuedCertificate {
  certificatePem: string;
  privateKeyPem: string;
}

interface TbsInput {
  subject: string;
  issuer: string;
  publicKey: KeyObject;
  issuerKeyId: Buffer;
  signingKey: KeyObject;
  notBefore: Date;
  notAfter: Date;
  extensions: readonly Buffer[];
}

/** RFC 5280 key identifier: SHA-1 over the bare public point. */
export function keyIdentifier(publicKey: KeyObject): Buffer {
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  // An uncompressed P-256 point is always the last 65 bytes.
  return createHash('sha1').update(spki.subarray(-65)).digest();
}

const ECDSA_SHA256 = der(TAG.sequence, oid('1.2.840.10045.4.3.2'));

function issue(input: TbsInput): string {
  const serial = randomBytes(16);
  // Positive and without a leading zero byte, as DER integers require.
  serial.writeUInt8((serial.readUInt8(0) & 0x7f) | 0x40, 0);
  const tbs = der(
    TAG.sequence,
    der(0xa0, der(TAG.integer, Buffer.from([2]))),
    der(TAG.integer, serial),
    ECDSA_SHA256,
    name(input.issuer),
    der(TAG.sequence, time(input.notBefore), time(input.notAfter)),
    name(input.subject),
    input.publicKey.export({ type: 'spki', format: 'der' }),
    der(
      0xa3,
      der(
        TAG.sequence,
        ...input.extensions,
        extension(
          '2.5.29.14',
          false,
          der(TAG.octetString, keyIdentifier(input.publicKey)),
        ),
        extension(
          '2.5.29.35',
          false,
          der(TAG.sequence, der(0x80, input.issuerKeyId)),
        ),
      ),
    ),
  );
  const signature = sign('sha256', tbs, input.signingKey);
  const body = der(TAG.sequence, tbs, ECDSA_SHA256, bitString(signature))
    .toString('base64')
    .replace(/(.{64})(?=.)/g, '$1\n');
  return `-----BEGIN CERTIFICATE-----\n${body}\n-----END CERTIFICATE-----\n`;
}

const DAY_MS = 86_400_000;
/** Clocks at home are rarely exact. */
const BACKDATE_MS = DAY_MS;

function newKeyPair() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', {
    namedCurve: 'P-256',
  });
  return {
    privateKey,
    publicKey,
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}

/**
 * The home's own certificate authority. Name constraints keep it harmless on
 * devices that trust it: it can never vouch for a public website.
 */
export function createHomeAuthority(
  commonName: string,
  now: Date,
  validDays = 3650,
): IssuedCertificate {
  const key = newKeyPair();
  const subtree = (generalName: Buffer) => der(TAG.sequence, generalName);
  return {
    privateKeyPem: key.pem,
    certificatePem: issue({
      subject: commonName,
      issuer: commonName,
      publicKey: key.publicKey,
      issuerKeyId: keyIdentifier(key.publicKey),
      signingKey: key.privateKey,
      notBefore: new Date(now.getTime() - BACKDATE_MS),
      notAfter: new Date(now.getTime() + validDays * DAY_MS),
      extensions: [
        extension(
          '2.5.29.19',
          true,
          der(
            TAG.sequence,
            der(TAG.boolean, Buffer.from([0xff])),
            der(TAG.integer, Buffer.from([0])),
          ),
        ),
        // keyCertSign and cRLSign
        extension('2.5.29.15', true, bitString(Buffer.from([0x06]), 1)),
        extension(
          '2.5.29.30',
          true,
          der(
            TAG.sequence,
            der(
              0xa0,
              ...HOME_NETWORKS.map(([base, mask]) =>
                subtree(ipName([...ipv4Bytes(base), ...ipv4Bytes(mask)])),
              ),
              ...HOME_DOMAINS.map((domain) => subtree(dnsName(domain))),
            ),
          ),
        ),
      ],
    }),
  };
}

/** Certificate for this server, signed by the home authority. */
export function createServerCertificate(params: {
  commonName: string;
  hosts: readonly string[];
  authority: { name: string; key: KeyObject; publicKey: KeyObject };
  now: Date;
  validDays: number;
}): IssuedCertificate {
  const { hosts, authority, now } = params;
  if (hosts.length === 0 || !hosts.every(isHomeHost)) {
    throw new ValidationError(
      'Das eigene Zertifikat gilt nur für Adressen im Heimnetz.',
    );
  }
  const key = newKeyPair();
  return {
    privateKeyPem: key.pem,
    certificatePem: issue({
      subject: params.commonName,
      issuer: authority.name,
      publicKey: key.publicKey,
      issuerKeyId: keyIdentifier(authority.publicKey),
      signingKey: authority.key,
      notBefore: new Date(now.getTime() - BACKDATE_MS),
      notAfter: new Date(now.getTime() + params.validDays * DAY_MS),
      extensions: [
        extension('2.5.29.19', true, der(TAG.sequence)),
        // digitalSignature
        extension('2.5.29.15', true, bitString(Buffer.from([0x80]), 7)),
        // serverAuth
        extension(
          '2.5.29.37',
          false,
          der(TAG.sequence, oid('1.3.6.1.5.5.7.3.1')),
        ),
        extension(
          '2.5.29.17',
          false,
          der(
            TAG.sequence,
            ...hosts.map((host) =>
              net.isIP(host) === 4 ? ipName(ipv4Bytes(host)) : dnsName(host),
            ),
          ),
        ),
      ],
    }),
  };
}
