import crypto from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  FastifyBaseLogger,
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
} from 'fastify';
import {
  type Album,
  type Artist,
  type AudioCodec,
  DEFAULT_APP_NAME,
  type DlnaStatusResponse,
  type EnvConfig,
  ForbiddenError,
  type InternetRadioStation,
  isCloudMetadataHost,
  isPrivateOrReservedIpAddress,
  NotFoundError,
  type Track,
  type UpdateDlnaSettingsRequest,
  ValidationError,
} from '@sonora/core';
import type {
  CatalogScopeFilterOptions,
  DlnaFlagFilter,
  DlnaQualityTier,
  SonoraRepositories,
} from '@sonora/db';
import type { BackgroundEnrichmentManager } from '@sonora/scanner';
import { serveCoverArtReply } from './cover-http.js';
import {
  createRadioRelayManager,
  KNOWN_RADIO_EXTENSIONS,
  type RadioRelayManager,
  resolveRadioContentType,
  resolveRadioDlnaContentFeatures,
  resolveRadioStreamExtension,
  shouldTranscodeRadioForDlna,
} from './radio-relay.js';
import {
  resolveAudioContentType,
  serveTrackStream,
  verifySafeLibraryFilePath,
} from './stream.js';
import type {
  AsyncSemaphore,
  LiveTranscodeHandle,
  TranscodeCache,
} from './transcode.js';

const SSDP_MULTICAST_ADDR = '239.255.255.250';
const SSDP_NOTIFY_INTERVAL_MS = 60_000;
const DLNA_ORG_FLAGS = '01700000000000000000000000000000';
const DLNA_SERVER_HEADER = 'Sonora/1.0 UPnP/1.0 DLNADOC/1.50';
const MAX_GENA_SUBSCRIPTIONS = 256;
const DEFAULT_GENA_TIMEOUT_SECONDS = 1800;

const dlnaModuleDir = path.dirname(fileURLToPath(import.meta.url));
// Valid 1x1 transparent PNG fallback when static icon assets are absent in unit tests
const FALLBACK_DLNA_ICON_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

const VIRTUAL_INTERFACE_REGEX =
  /^(lo|docker\d*|br-|veth|virbr|tailscale|wg\d*|tun\d*|tap\d*|utun\d*|cni\d*|flannel|podman|kube|vethernet|vboxnet|vmnet|hassio|lxcbr\d*|incusbr\d*|cali|ovs|zt)/i;
const PHYSICAL_LAN_INTERFACE_REGEX = /^(eth|en|eno|enp|ens|wl|wlan|em)\w*/i;

const SETTING_DLNA_UDN = 'dlna.udn';
const SETTING_DLNA_ENABLED = 'dlna.enabled';
const SETTING_DLNA_LAN_ONLY = 'dlna.lan_only';
const SETTING_DLNA_FRIENDLY_NAME = 'dlna.friendly_name';
const SETTING_DLNA_ADVERTISE_HOST = 'dlna.advertise_host';

const KNOWN_STREAM_EXTENSIONS = [
  '.flac',
  '.wav',
  '.mp3',
  '.m4a',
  '.aac',
  '.ogg',
  '.opus',
  '.aiff',
  '.aif',
  '.wv',
  '.alac',
  '.dsf',
  '.dff',
] as const;

const KNOWN_COVER_EXTENSIONS = ['.jpg', '.jpeg', '.webp', '.png'] as const;

const CODEC_STREAM_EXTENSION: Record<AudioCodec, string> = {
  flac: '.flac',
  wav: '.wav',
  mp3: '.mp3',
  aac: '.m4a',
  vorbis: '.ogg',
  opus: '.opus',
};

const PROTOCOL_INFO_SOURCE_LIST = [
  'http-get:*:audio/flac:*',
  'http-get:*:audio/x-flac:*',
  'http-get:*:audio/wav:*',
  'http-get:*:audio/x-wav:*',
  'http-get:*:audio/dsf:*',
  'http-get:*:audio/dff:*',
  'http-get:*:audio/L16:*',
  'http-get:*:audio/mpeg:DLNA.ORG_PN=MP3',
  'http-get:*:audio/mpeg:*',
  'http-get:*:audio/mp4:DLNA.ORG_PN=AAC_ISO',
  'http-get:*:audio/mp4:*',
  'http-get:*:audio/aac:DLNA.ORG_PN=AAC_ADTS',
  'http-get:*:audio/aacp:*',
  'http-get:*:audio/ogg:*',
  'http-get:*:audio/opus:*',
  'http-get:*:image/jpeg:DLNA.ORG_PN=JPEG_MED',
  'http-get:*:image/webp:*',
  'http-get:*:image/png:DLNA.ORG_PN=PNG_LRG',
].join(',');

export interface DlnaServerController {
  start(): Promise<void>;
  stop(): Promise<void>;
  getStatus(requestOrigin?: string): DlnaStatusResponse;
  updateSettings(
    input: UpdateDlnaSettingsRequest,
    actorUserId?: string | null,
  ): Promise<DlnaStatusResponse>;
  isEnabled(): boolean;
}

export interface RegisterDlnaOptions {
  config: EnvConfig;
  repos: SonoraRepositories;
  transcodeCache: TranscodeCache;
  transcodeSemaphore: AsyncSemaphore;
  ffmpegBinary?: string | undefined;
  activeLiveTranscodes: Set<LiveTranscodeHandle>;
  enrichmentManager?: BackgroundEnrichmentManager | undefined;
  radioRelayManager?: RadioRelayManager | undefined;
  onSsdpAliveRenderer?:
    ((locationUrl: string, serverHeader?: string) => void) | undefined;
  logger?: FastifyBaseLogger | undefined;
}

interface EffectiveDlnaSettings {
  enabled: boolean;
  lanOnly: boolean;
  friendlyName: string;
  advertiseHost: string;
}

interface DidlBrowseResult {
  containersXml: string[];
  itemsXml: string[];
  numberReturned: number;
  totalMatches: number;
}

function sanitizeXmlText(value: string): string {
  // Strip XML 1.0 illegal control characters while preserving tab/CR/LF
  return value.replace(
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,
    '',
  );
}

function escapeXml(value: string): string {
  return sanitizeXmlText(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeXmlText(value: string): string {
  // Embedded DIDL-Lite inside SOAP <Result> preserves literal quotes for strict libupnp/ixml parsing
  return sanitizeXmlText(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_match, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&amp;/g, '&');
}

function cleanIpAddress(rawIp: string): string {
  let clean = rawIp.trim();
  if (clean.startsWith('[') && clean.endsWith(']')) {
    clean = clean.slice(1, -1);
  }
  const zoneIdx = clean.indexOf('%');
  if (zoneIdx !== -1) {
    clean = clean.slice(0, zoneIdx);
  }
  if (clean.toLowerCase().startsWith('::ffff:')) {
    clean = clean.slice(7);
  }
  return clean;
}

export function isAllowedLanClientIp(rawIp: string): boolean {
  const clean = cleanIpAddress(rawIp);
  if (!clean) {
    return false;
  }
  if (clean === '127.0.0.1' || clean === '::1' || clean === 'localhost') {
    return true;
  }
  if (net.isIP(clean) === 0) {
    return false;
  }
  return isPrivateOrReservedIpAddress(clean);
}

interface RankedIpv4Interface {
  name: string;
  address: string;
  netmask: string;
  isVirtual: boolean;
  score: number;
}

function parseIpv4ToUint32(ip: string): number | null {
  if (!net.isIPv4(ip)) {
    return null;
  }
  const octets = ip.split('.');
  if (octets.length !== 4) {
    return null;
  }
  let result = 0;
  for (const octet of octets) {
    const val = Number.parseInt(octet, 10);
    if (!Number.isFinite(val) || val < 0 || val > 255) {
      return null;
    }
    result = ((result << 8) | val) >>> 0;
  }
  return result;
}

function isSameIpv4Subnet(ipA: string, ipB: string, netmask: string): boolean {
  const numA = parseIpv4ToUint32(ipA);
  const numB = parseIpv4ToUint32(ipB);
  const maskNum = parseIpv4ToUint32(netmask);
  if (numA === null || numB === null || maskNum === null || maskNum === 0) {
    return false;
  }
  return (numA & maskNum) === (numB & maskNum);
}

function isCgnat100Address(ip: string): boolean {
  const parts = ip.split('.');
  if (parts[0] !== '100' || parts[1] === undefined) {
    return false;
  }
  const secondOctet = Number.parseInt(parts[1], 10);
  return secondOctet >= 64 && secondOctet <= 127;
}

function listRankedLanIpv4Interfaces(
  interfacesMap: NodeJS.Dict<
    os.NetworkInterfaceInfo[]
  > = os.networkInterfaces(),
): RankedIpv4Interface[] {
  const ranked: RankedIpv4Interface[] = [];

  for (const [ifName, entries] of Object.entries(interfacesMap)) {
    if (!entries) {
      continue;
    }
    for (const entry of entries) {
      const isIpv4 = entry.family === 'IPv4' || (entry.family as unknown) === 4;
      if (entry.internal || !isIpv4 || !entry.address) {
        continue;
      }
      const address = entry.address;
      const isVirtual =
        VIRTUAL_INTERFACE_REGEX.test(ifName) ||
        address.startsWith('172.17.') ||
        isCgnat100Address(address);
      const isPhysical =
        !isVirtual && PHYSICAL_LAN_INTERFACE_REGEX.test(ifName);

      let score = isVirtual ? -80 : 100;
      if (address.startsWith('192.168.') || address.startsWith('10.')) {
        score += 40;
      } else if (isPrivateOrReservedIpAddress(address)) {
        score += 20;
      }
      if (isPhysical) {
        score += 10;
      }

      ranked.push({
        name: ifName,
        address,
        netmask: entry.netmask || '255.255.255.0',
        isVirtual,
        score,
      });
    }
  }

  ranked.sort((a, b) => b.score - a.score);
  return ranked;
}

export function detectPrimaryLanIpv4(
  interfacesMap: NodeJS.Dict<
    os.NetworkInterfaceInfo[]
  > = os.networkInterfaces(),
): string {
  const ranked = listRankedLanIpv4Interfaces(interfacesMap);
  return ranked[0]?.address ?? '127.0.0.1';
}

export function detectLanIpv4ForPeer(
  peerIp?: string,
  interfacesMap: NodeJS.Dict<
    os.NetworkInterfaceInfo[]
  > = os.networkInterfaces(),
): string {
  const ranked = listRankedLanIpv4Interfaces(interfacesMap);
  if (peerIp) {
    const cleanPeer = cleanIpAddress(peerIp);
    if (cleanPeer === '127.0.0.1' || cleanPeer === '::1') {
      return ranked[0]?.address ?? '127.0.0.1';
    }
    if (net.isIPv4(cleanPeer)) {
      const physicalMatch = ranked.find(
        (iface) =>
          !iface.isVirtual &&
          isSameIpv4Subnet(iface.address, cleanPeer, iface.netmask),
      );
      if (physicalMatch) {
        return physicalMatch.address;
      }
      const anyMatch = ranked.find((iface) =>
        isSameIpv4Subnet(iface.address, cleanPeer, iface.netmask),
      );
      if (anyMatch) {
        return anyMatch.address;
      }
    }
  }
  return ranked[0]?.address ?? '127.0.0.1';
}

let cachedDlnaIconPng: Buffer | null = null;

function resolveDlnaIconPngBuffer(): Buffer {
  if (cachedDlnaIconPng) {
    return cachedDlnaIconPng;
  }
  const candidates = [
    path.resolve(dlnaModuleDir, '../../web/dist/icon-192.png'),
    path.resolve(dlnaModuleDir, '../../web/public/icon-192.png'),
  ];
  for (const candidatePath of candidates) {
    try {
      if (fs.existsSync(candidatePath)) {
        cachedDlnaIconPng = fs.readFileSync(candidatePath);
        return cachedDlnaIconPng;
      }
    } catch {
      // Fall through to next candidate or minimal PNG fallback
    }
  }
  cachedDlnaIconPng = FALLBACK_DLNA_ICON_PNG;
  return cachedDlnaIconPng;
}

function stripKnownExtension(
  rawValue: string,
  extensions: readonly string[],
): string {
  const lower = rawValue.toLowerCase();
  for (const ext of extensions) {
    if (lower.endsWith(ext) && rawValue.length > ext.length) {
      return rawValue.slice(0, rawValue.length - ext.length);
    }
  }
  return rawValue;
}

function resolveContentFeaturesValue(
  codec: AudioCodec,
  container?: string,
): string {
  const isAlac = container?.toUpperCase() === 'ALAC';
  const pnPrefix =
    codec === 'mp3'
      ? 'DLNA.ORG_PN=MP3;'
      : codec === 'aac' && !isAlac
        ? 'DLNA.ORG_PN=AAC_ISO;'
        : '';
  return `${pnPrefix}DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=${DLNA_ORG_FLAGS}`;
}

function resolveDidlProtocolInfo(
  codec: AudioCodec,
  mimeType: string,
  container?: string,
): string {
  return `http-get:*:${mimeType}:${resolveContentFeaturesValue(codec, container)}`;
}

function formatDlnaDuration(durationMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(durationMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const ms = Math.max(0, Math.floor(durationMs % 1000));
  return `${String(hours)}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

function extractSoapTagValue(xmlBody: string, tagName: string): string | null {
  const regex = new RegExp(
    `<(?:[a-zA-Z0-9_-]+:)?${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${tagName}>`,
    'i',
  );
  const match = regex.exec(xmlBody);
  if (!match || match[1] === undefined) {
    return null;
  }
  return decodeXmlEntities(match[1].trim());
}

function extractSoapAction(
  headerValue: string | string[] | undefined,
  xmlBody: string,
): string {
  const rawHeader = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (rawHeader) {
    const cleaned = rawHeader.replace(/["']/g, '').trim();
    const hashIdx = cleaned.lastIndexOf('#');
    if (hashIdx !== -1 && hashIdx + 1 < cleaned.length) {
      return cleaned.slice(hashIdx + 1);
    }
    if (cleaned.length > 0) {
      return cleaned;
    }
  }

  const bodyMatch =
    /<(?:[a-zA-Z0-9_-]+:)?Body(?:\s[^>]*)?>\s*<(?:[a-zA-Z0-9_-]+:)?([a-zA-Z0-9_]+)/i.exec(
      xmlBody,
    );
  return bodyMatch?.[1] ?? '';
}

function wrapSoapEnvelope(
  serviceType: string,
  actionName: string,
  innerXml: string,
): string {
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">',
    '  <s:Body>',
    `    <u:${actionName}Response xmlns:u="${escapeXml(serviceType)}">`,
    innerXml,
    `    </u:${actionName}Response>`,
    '  </s:Body>',
    '</s:Envelope>',
  ].join('\n');
}

function wrapSoapFault(
  faultCode: string,
  faultString: string,
  upnpCode = 401,
): string {
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">',
    '  <s:Body>',
    '    <s:Fault>',
    `      <faultcode>${escapeXml(faultCode)}</faultcode>`,
    `      <faultstring>${escapeXml(faultString)}</faultstring>`,
    '      <detail>',
    '        <UPnPError xmlns="urn:schemas-upnp-org:control-1-0">',
    `          <errorCode>${String(upnpCode)}</errorCode>`,
    `          <errorDescription>${escapeXml(faultString)}</errorDescription>`,
    '        </UPnPError>',
    '      </detail>',
    '    </s:Fault>',
    '  </s:Body>',
    '</s:Envelope>',
  ].join('\n');
}

function wrapDidlLite(containersXml: string[], itemsXml: string[]): string {
  return [
    '<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns:dlna="urn:schemas-dlna-org:metadata-1-0/">',
    ...containersXml,
    ...itemsXml,
    '</DIDL-Lite>',
  ].join('');
}

function mapMimeOrTokenToCodec(rawToken: string): AudioCodec | undefined {
  const token = rawToken.trim().toLowerCase();
  if (!token) {
    return undefined;
  }
  if (token.includes('flac')) return 'flac';
  if (
    token.includes('wav') ||
    token.includes('l16') ||
    token.includes('dsf') ||
    token.includes('dff')
  ) {
    return 'wav';
  }
  if (token.includes('mp3') || token.includes('mpeg')) return 'mp3';
  if (token.includes('opus')) return 'opus';
  if (token.includes('vorbis') || token === 'audio/ogg' || token === 'ogg') {
    return 'vorbis';
  }
  if (
    token.includes('aac') ||
    token.includes('mp4') ||
    token.includes('m4a') ||
    token.includes('alac')
  ) {
    return 'aac';
  }
  return undefined;
}

function parseSearchCriteria(
  searchCriteria: string,
  containerCodec?: AudioCodec,
): { codec?: AudioCodec | undefined; q?: string | undefined } {
  const trimmed = searchCriteria.trim();
  if (!trimmed || trimmed === '*') {
    return {
      ...(containerCodec !== undefined ? { codec: containerCodec } : {}),
    };
  }

  let detectedCodec: AudioCodec | undefined = containerCodec;

  const protocolRegex =
    /(?:res@protocolInfo|upnp:mimeType|sonora:codec)\s+(?:contains|=)\s+["']([^"']+)["']/gi;
  let protoMatch: RegExpExecArray | null;
  while ((protoMatch = protocolRegex.exec(trimmed)) !== null) {
    const val = protoMatch[1];
    if (val) {
      const mapped = mapMimeOrTokenToCodec(val);
      if (mapped !== undefined) {
        detectedCodec = mapped;
        break;
      }
    }
  }

  const terms: string[] = [];
  const textClauseRegex =
    /(?:dc:title|upnp:artist|upnp:album|upnp:genre)\s+(?:contains|=|derivedfrom)\s+["']([^"']+)["']/gi;
  let textMatch: RegExpExecArray | null;
  while ((textMatch = textClauseRegex.exec(trimmed)) !== null) {
    const candidate = textMatch[1]?.trim();
    if (candidate && candidate !== '*' && !candidate.startsWith('object.')) {
      terms.push(candidate);
    }
  }

  // Fallback for plain text queries if client passed non-standard SearchCriteria
  if (terms.length === 0 && !detectedCodec && !trimmed.includes('upnp:class')) {
    const quoted = /["']([^"']+)["']/.exec(trimmed);
    const fallbackTerm = (quoted?.[1] ?? trimmed).trim();
    if (fallbackTerm && fallbackTerm !== '*') {
      terms.push(fallbackTerm);
    }
  }

  const q = terms.length > 0 ? Array.from(new Set(terms)).join(' ') : undefined;
  return {
    ...(detectedCodec !== undefined ? { codec: detectedCodec } : {}),
    ...(q !== undefined ? { q } : {}),
  };
}

function readOptionalSetting(repos: SonoraRepositories, key: string): unknown {
  try {
    return repos.settings.getSetting(key).value;
  } catch (err) {
    if (err instanceof NotFoundError) {
      return undefined;
    }
    throw err;
  }
}

function buildContentDirectoryScpdXml(): string {
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<scpd xmlns="urn:schemas-upnp-org:service-1-0">',
    '  <specVersion><major>1</major><minor>0</minor></specVersion>',
    '  <actionList>',
    '    <action>',
    '      <name>Browse</name>',
    '      <argumentList>',
    '        <argument><name>ObjectID</name><direction>in</direction><relatedStateVariable>A_ARG_TYPE_ObjectID</relatedStateVariable></argument>',
    '        <argument><name>BrowseFlag</name><direction>in</direction><relatedStateVariable>A_ARG_TYPE_BrowseFlag</relatedStateVariable></argument>',
    '        <argument><name>Filter</name><direction>in</direction><relatedStateVariable>A_ARG_TYPE_Filter</relatedStateVariable></argument>',
    '        <argument><name>StartingIndex</name><direction>in</direction><relatedStateVariable>A_ARG_TYPE_Index</relatedStateVariable></argument>',
    '        <argument><name>RequestedCount</name><direction>in</direction><relatedStateVariable>A_ARG_TYPE_Count</relatedStateVariable></argument>',
    '        <argument><name>SortCriteria</name><direction>in</direction><relatedStateVariable>A_ARG_TYPE_SortCriteria</relatedStateVariable></argument>',
    '        <argument><name>Result</name><direction>out</direction><relatedStateVariable>A_ARG_TYPE_Result</relatedStateVariable></argument>',
    '        <argument><name>NumberReturned</name><direction>out</direction><relatedStateVariable>A_ARG_TYPE_Count</relatedStateVariable></argument>',
    '        <argument><name>TotalMatches</name><direction>out</direction><relatedStateVariable>A_ARG_TYPE_Count</relatedStateVariable></argument>',
    '        <argument><name>UpdateID</name><direction>out</direction><relatedStateVariable>A_ARG_TYPE_UpdateID</relatedStateVariable></argument>',
    '      </argumentList>',
    '    </action>',
    '    <action>',
    '      <name>Search</name>',
    '      <argumentList>',
    '        <argument><name>ContainerID</name><direction>in</direction><relatedStateVariable>A_ARG_TYPE_ObjectID</relatedStateVariable></argument>',
    '        <argument><name>SearchCriteria</name><direction>in</direction><relatedStateVariable>A_ARG_TYPE_SearchCriteria</relatedStateVariable></argument>',
    '        <argument><name>Filter</name><direction>in</direction><relatedStateVariable>A_ARG_TYPE_Filter</relatedStateVariable></argument>',
    '        <argument><name>StartingIndex</name><direction>in</direction><relatedStateVariable>A_ARG_TYPE_Index</relatedStateVariable></argument>',
    '        <argument><name>RequestedCount</name><direction>in</direction><relatedStateVariable>A_ARG_TYPE_Count</relatedStateVariable></argument>',
    '        <argument><name>SortCriteria</name><direction>in</direction><relatedStateVariable>A_ARG_TYPE_SortCriteria</relatedStateVariable></argument>',
    '        <argument><name>Result</name><direction>out</direction><relatedStateVariable>A_ARG_TYPE_Result</relatedStateVariable></argument>',
    '        <argument><name>NumberReturned</name><direction>out</direction><relatedStateVariable>A_ARG_TYPE_Count</relatedStateVariable></argument>',
    '        <argument><name>TotalMatches</name><direction>out</direction><relatedStateVariable>A_ARG_TYPE_Count</relatedStateVariable></argument>',
    '        <argument><name>UpdateID</name><direction>out</direction><relatedStateVariable>A_ARG_TYPE_UpdateID</relatedStateVariable></argument>',
    '      </argumentList>',
    '    </action>',
    '    <action><name>GetSearchCapabilities</name><argumentList><argument><name>SearchCaps</name><direction>out</direction><relatedStateVariable>SearchCapabilities</relatedStateVariable></argument></argumentList></action>',
    '    <action><name>GetSortCapabilities</name><argumentList><argument><name>SortCaps</name><direction>out</direction><relatedStateVariable>SortCapabilities</relatedStateVariable></argument></argumentList></action>',
    '    <action><name>GetSystemUpdateID</name><argumentList><argument><name>Id</name><direction>out</direction><relatedStateVariable>SystemUpdateID</relatedStateVariable></argument></argumentList></action>',
    '  </actionList>',
    '  <serviceStateTable>',
    '    <stateVariable sendEvents="no"><name>SearchCapabilities</name><dataType>string</dataType></stateVariable>',
    '    <stateVariable sendEvents="no"><name>SortCapabilities</name><dataType>string</dataType></stateVariable>',
    '    <stateVariable sendEvents="yes"><name>SystemUpdateID</name><dataType>ui4</dataType></stateVariable>',
    '    <stateVariable sendEvents="no"><name>A_ARG_TYPE_ObjectID</name><dataType>string</dataType></stateVariable>',
    '    <stateVariable sendEvents="no"><name>A_ARG_TYPE_Result</name><dataType>string</dataType></stateVariable>',
    '    <stateVariable sendEvents="no"><name>A_ARG_TYPE_SearchCriteria</name><dataType>string</dataType></stateVariable>',
    '    <stateVariable sendEvents="no"><name>A_ARG_TYPE_BrowseFlag</name><dataType>string</dataType><allowedValueList><allowedValue>BrowseMetadata</allowedValue><allowedValue>BrowseDirectChildren</allowedValue></allowedValueList></stateVariable>',
    '    <stateVariable sendEvents="no"><name>A_ARG_TYPE_Filter</name><dataType>string</dataType></stateVariable>',
    '    <stateVariable sendEvents="no"><name>A_ARG_TYPE_SortCriteria</name><dataType>string</dataType></stateVariable>',
    '    <stateVariable sendEvents="no"><name>A_ARG_TYPE_Index</name><dataType>ui4</dataType></stateVariable>',
    '    <stateVariable sendEvents="no"><name>A_ARG_TYPE_Count</name><dataType>ui4</dataType></stateVariable>',
    '    <stateVariable sendEvents="no"><name>A_ARG_TYPE_UpdateID</name><dataType>ui4</dataType></stateVariable>',
    '  </serviceStateTable>',
    '</scpd>',
  ].join('\n');
}

function buildConnectionManagerScpdXml(): string {
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<scpd xmlns="urn:schemas-upnp-org:service-1-0">',
    '  <specVersion><major>1</major><minor>0</minor></specVersion>',
    '  <actionList>',
    '    <action>',
    '      <name>GetProtocolInfo</name>',
    '      <argumentList>',
    '        <argument><name>Source</name><direction>out</direction><relatedStateVariable>SourceProtocolInfo</relatedStateVariable></argument>',
    '        <argument><name>Sink</name><direction>out</direction><relatedStateVariable>SinkProtocolInfo</relatedStateVariable></argument>',
    '      </argumentList>',
    '    </action>',
    '    <action>',
    '      <name>GetCurrentConnectionIDs</name>',
    '      <argumentList>',
    '        <argument><name>ConnectionIDs</name><direction>out</direction><relatedStateVariable>CurrentConnectionIDs</relatedStateVariable></argument>',
    '      </argumentList>',
    '    </action>',
    '    <action>',
    '      <name>GetCurrentConnectionInfo</name>',
    '      <argumentList>',
    '        <argument><name>ConnectionID</name><direction>in</direction><relatedStateVariable>A_ARG_TYPE_ConnectionID</relatedStateVariable></argument>',
    '        <argument><name>RcsID</name><direction>out</direction><relatedStateVariable>A_ARG_TYPE_RcsID</relatedStateVariable></argument>',
    '        <argument><name>AVTransportID</name><direction>out</direction><relatedStateVariable>A_ARG_TYPE_AVTransportID</relatedStateVariable></argument>',
    '        <argument><name>ProtocolInfo</name><direction>out</direction><relatedStateVariable>A_ARG_TYPE_ProtocolInfo</relatedStateVariable></argument>',
    '        <argument><name>PeerConnectionManager</name><direction>out</direction><relatedStateVariable>A_ARG_TYPE_ConnectionManager</relatedStateVariable></argument>',
    '        <argument><name>PeerConnectionID</name><direction>out</direction><relatedStateVariable>A_ARG_TYPE_ConnectionID</relatedStateVariable></argument>',
    '        <argument><name>Direction</name><direction>out</direction><relatedStateVariable>A_ARG_TYPE_Direction</relatedStateVariable></argument>',
    '        <argument><name>Status</name><direction>out</direction><relatedStateVariable>A_ARG_TYPE_ConnectionStatus</relatedStateVariable></argument>',
    '      </argumentList>',
    '    </action>',
    '  </actionList>',
    '  <serviceStateTable>',
    '    <stateVariable sendEvents="yes"><name>SourceProtocolInfo</name><dataType>string</dataType></stateVariable>',
    '    <stateVariable sendEvents="yes"><name>SinkProtocolInfo</name><dataType>string</dataType></stateVariable>',
    '    <stateVariable sendEvents="yes"><name>CurrentConnectionIDs</name><dataType>string</dataType></stateVariable>',
    '    <stateVariable sendEvents="no"><name>A_ARG_TYPE_ConnectionStatus</name><dataType>string</dataType><allowedValueList><allowedValue>OK</allowedValue><allowedValue>ContentFormatMismatch</allowedValue><allowedValue>InsufficientBandwidth</allowedValue><allowedValue>UnreliableChannel</allowedValue><allowedValue>Unknown</allowedValue></allowedValueList></stateVariable>',
    '    <stateVariable sendEvents="no"><name>A_ARG_TYPE_ConnectionManager</name><dataType>string</dataType></stateVariable>',
    '    <stateVariable sendEvents="no"><name>A_ARG_TYPE_Direction</name><dataType>string</dataType><allowedValueList><allowedValue>Output</allowedValue><allowedValue>Input</allowedValue></allowedValueList></stateVariable>',
    '    <stateVariable sendEvents="no"><name>A_ARG_TYPE_ProtocolInfo</name><dataType>string</dataType></stateVariable>',
    '    <stateVariable sendEvents="no"><name>A_ARG_TYPE_ConnectionID</name><dataType>i4</dataType></stateVariable>',
    '    <stateVariable sendEvents="no"><name>A_ARG_TYPE_AVTransportID</name><dataType>i4</dataType></stateVariable>',
    '    <stateVariable sendEvents="no"><name>A_ARG_TYPE_RcsID</name><dataType>i4</dataType></stateVariable>',
    '  </serviceStateTable>',
    '</scpd>',
  ].join('\n');
}

export function registerDlnaRoutes(
  app: FastifyInstance,
  options: RegisterDlnaOptions,
): DlnaServerController {
  const {
    config,
    repos,
    transcodeCache,
    transcodeSemaphore,
    ffmpegBinary,
    activeLiveTranscodes,
    enrichmentManager,
    logger,
  } = options;
  const ownsRadioRelayManager = options.radioRelayManager === undefined;
  const radioRelayManager =
    options.radioRelayManager ??
    createRadioRelayManager({ ffmpegBinary, logger });
  if (ownsRadioRelayManager) {
    app.addHook('onClose', async () => {
      radioRelayManager.close();
    });
  }

  let ssdpSocket: dgram.Socket | null = null;
  let notifyTimer: ReturnType<typeof setInterval> | null = null;
  let ssdpActive = false;
  let ssdpError: string | null = null;
  let activePort = config.PORT;

  function getOrCreateUdn(): string {
    const existing = readOptionalSetting(repos, SETTING_DLNA_UDN);
    if (typeof existing === 'string' && existing.startsWith('uuid:')) {
      return existing;
    }
    const created = `uuid:${crypto.randomUUID()}`;
    repos.settings.setSetting(SETTING_DLNA_UDN, created, null);
    return created;
  }

  function getEffectiveSettings(): EffectiveDlnaSettings {
    const storedEnabled = readOptionalSetting(repos, SETTING_DLNA_ENABLED);
    const storedLanOnly = readOptionalSetting(repos, SETTING_DLNA_LAN_ONLY);
    const storedFriendlyName = readOptionalSetting(
      repos,
      SETTING_DLNA_FRIENDLY_NAME,
    );
    const storedAdvertiseHost = readOptionalSetting(
      repos,
      SETTING_DLNA_ADVERTISE_HOST,
    );

    const enabled =
      typeof storedEnabled === 'boolean' ? storedEnabled : config.DLNA_ENABLED;
    const lanOnly =
      typeof storedLanOnly === 'boolean' ? storedLanOnly : config.DLNA_LAN_ONLY;
    const defaultFriendly =
      config.DLNA_FRIENDLY_NAME.trim() ||
      config.APP_NAME.trim() ||
      DEFAULT_APP_NAME;
    const friendlyName =
      typeof storedFriendlyName === 'string' &&
      storedFriendlyName.trim().length > 0
        ? storedFriendlyName.trim()
        : defaultFriendly;
    const advertiseHost =
      typeof storedAdvertiseHost === 'string'
        ? storedAdvertiseHost.trim()
        : config.DLNA_ADVERTISE_HOST.trim();

    return {
      enabled,
      lanOnly,
      friendlyName,
      advertiseHost,
    };
  }

  function resolveBaseUrl(requestOrigin?: string): string {
    const settings = getEffectiveSettings();
    const port = activePort > 0 ? activePort : config.PORT;

    if (settings.advertiseHost.length > 0) {
      const host = settings.advertiseHost.replace(/\/+$/, '');
      if (/^https?:\/\//i.test(host)) {
        return host;
      }
      if (host.includes(':')) {
        return `http://${host}`;
      }
      return `http://${host}:${String(port)}`;
    }

    if (requestOrigin && /^https?:\/\/[^/\s"'<>]+$/i.test(requestOrigin)) {
      return requestOrigin.replace(/\/+$/, '');
    }

    return `http://${detectPrimaryLanIpv4()}:${String(port)}`;
  }

  function resolveRequestOrigin(request: FastifyRequest): string {
    const rawHost = request.headers.host;
    if (
      typeof rawHost === 'string' &&
      rawHost.length > 0 &&
      /^[a-zA-Z0-9._:\-[\]]+$/.test(rawHost)
    ) {
      const proto = request.protocol === 'https' ? 'https' : 'http';
      return `${proto}://${rawHost}`;
    }
    return resolveBaseUrl();
  }

  function assertDlnaRequestAllowed(
    request: FastifyRequest,
  ): EffectiveDlnaSettings {
    const settings = getEffectiveSettings();
    if (!settings.enabled) {
      throw new NotFoundError('DLNA MediaServer is disabled');
    }
    if (settings.lanOnly && !isAllowedLanClientIp(request.ip)) {
      throw new ForbiddenError('DLNA MediaServer is restricted to LAN clients');
    }
    return settings;
  }

  function renderContainerXml(params: {
    id: string;
    parentId: string;
    title: string;
    upnpClass: string;
    childCount?: number | undefined;
    searchable?: boolean | undefined;
    albumArtUri?: string | undefined;
    artist?: string | undefined;
  }): string {
    const attrs = [
      `id="${escapeXml(params.id)}"`,
      `parentID="${escapeXml(params.parentId)}"`,
      'restricted="1"',
      `searchable="${params.searchable === false ? '0' : '1'}"`,
    ];
    if (params.childCount !== undefined) {
      attrs.push(`childCount="${String(Math.max(0, params.childCount))}"`);
    }
    const parts: string[] = [
      `<container ${attrs.join(' ')}>`,
      `<dc:title>${escapeXml(params.title)}</dc:title>`,
      `<upnp:class>${escapeXml(params.upnpClass)}</upnp:class>`,
    ];
    if (params.artist) {
      parts.push(`<upnp:artist>${escapeXml(params.artist)}</upnp:artist>`);
    }
    if (params.albumArtUri) {
      parts.push(
        `<upnp:albumArtURI>${escapeXml(params.albumArtUri)}</upnp:albumArtURI>`,
      );
    }
    parts.push('</container>');
    return parts.join('');
  }

  function renderTrackItemsXml(
    tracks: readonly Track[],
    parentId: string,
    baseUrl: string,
  ): string[] {
    if (tracks.length === 0) {
      return [];
    }

    const trackIds = tracks.map((t) => t.id);
    const albumIds = Array.from(
      new Set(
        tracks
          .map((t) => t.albumId)
          .filter(
            (id): id is string => typeof id === 'string' && id.length > 0,
          ),
      ),
    );
    const primaryArtistIds = Array.from(
      new Set(
        tracks
          .map((t) => t.primaryArtistId)
          .filter(
            (id): id is string => typeof id === 'string' && id.length > 0,
          ),
      ),
    );

    const albumsById: Map<string, Album> =
      albumIds.length > 0 ? repos.catalog.getAlbumsByIds(albumIds) : new Map();
    const artistsById: Map<string, Artist> =
      primaryArtistIds.length > 0
        ? repos.catalog.getArtistsByIds(primaryArtistIds)
        : new Map();
    const creditsByTrack = repos.catalog.getTrackArtistsBatch(trackIds);
    const genresByTrack = repos.catalog.getTrackGenresBatch(trackIds);

    return tracks.map((track) => {
      const album = track.albumId ? albumsById.get(track.albumId) : undefined;
      const credits = creditsByTrack.get(track.id);
      const primaryArtistName =
        (track.primaryArtistId
          ? artistsById.get(track.primaryArtistId)?.name
          : undefined) ??
        credits?.[0]?.artistName ??
        'Unbekannter Künstler';
      const genres = genresByTrack.get(track.id) ?? [];

      const mimeType = resolveAudioContentType(track.codec, track.filePath);
      const protocolInfo = resolveDidlProtocolInfo(track.codec, mimeType);
      const containerUpper = track.container?.toUpperCase();
      const streamExt =
        containerUpper === 'DSF'
          ? '.dsf'
          : containerUpper === 'DFF'
            ? '.dff'
            : (CODEC_STREAM_EXTENSION[track.codec] ?? '.bin');
      const streamUrl = `${baseUrl}/dlna/stream/${encodeURIComponent(track.id)}${streamExt}`;
      const coverEntityId = album?.id ?? track.id;
      const hasCover = Boolean(album?.coverArtPath ?? track.coverArtPath);
      const coverUrl = hasCover
        ? `${baseUrl}/dlna/cover/${encodeURIComponent(coverEntityId)}.jpg`
        : undefined;

      const resAttrs = [
        `protocolInfo="${escapeXml(protocolInfo)}"`,
        `size="${String(track.fileSizeBytes)}"`,
        `duration="${escapeXml(formatDlnaDuration(track.durationMs))}"`,
      ];
      if (track.bitrateKbps !== null && track.bitrateKbps > 0) {
        resAttrs.push(
          `bitrate="${String(Math.round((track.bitrateKbps * 1000) / 8))}"`,
        );
      }
      if (track.sampleRateHz !== null && track.sampleRateHz > 0) {
        resAttrs.push(`sampleFrequency="${String(track.sampleRateHz)}"`);
      }
      if (track.channels !== null && track.channels > 0) {
        resAttrs.push(`nrAudioChannels="${String(track.channels)}"`);
      }
      if (track.bitsPerSample !== null && track.bitsPerSample > 0) {
        resAttrs.push(`bitsPerSample="${String(track.bitsPerSample)}"`);
      }

      const parts: string[] = [
        `<item id="${escapeXml(`track:${track.id}`)}" parentID="${escapeXml(parentId)}" restricted="1">`,
        `<dc:title>${escapeXml(track.title)}</dc:title>`,
        `<upnp:class>object.item.audioItem.musicTrack</upnp:class>`,
        `<upnp:artist>${escapeXml(primaryArtistName)}</upnp:artist>`,
        `<dc:creator>${escapeXml(primaryArtistName)}</dc:creator>`,
      ];
      if (album) {
        parts.push(`<upnp:album>${escapeXml(album.title)}</upnp:album>`);
      }
      if (track.trackNumber !== null && track.trackNumber > 0) {
        parts.push(
          `<upnp:originalTrackNumber>${String(track.trackNumber)}</upnp:originalTrackNumber>`,
        );
      }
      if (genres[0]) {
        parts.push(`<upnp:genre>${escapeXml(genres[0].name)}</upnp:genre>`);
      }
      if (coverUrl) {
        parts.push(
          `<upnp:albumArtURI>${escapeXml(coverUrl)}</upnp:albumArtURI>`,
        );
      }
      parts.push(`<res ${resAttrs.join(' ')}>${escapeXml(streamUrl)}</res>`);
      parts.push('</item>');
      return parts.join('');
    });
  }

  function renderRadioStationItemsXml(
    stations: readonly InternetRadioStation[],
    parentId: string,
    baseUrl: string,
  ): string[] {
    return stations.map((station) => {
      const transcodeToMp3 = shouldTranscodeRadioForDlna(station.codec);
      const mime = transcodeToMp3
        ? 'audio/mpeg'
        : resolveRadioContentType(station.codec);
      const contentFeatures = resolveRadioDlnaContentFeatures(
        station.codec,
        transcodeToMp3,
      );
      const ext = transcodeToMp3
        ? '.mp3'
        : resolveRadioStreamExtension(station.codec);
      const streamUrl = `${baseUrl}/dlna/radio/${encodeURIComponent(station.id)}${ext}`;
      const resAttrs = [
        `protocolInfo="${escapeXml(`http-get:*:${mime}:${contentFeatures}`)}"`,
      ];
      if (transcodeToMp3) {
        resAttrs.push('bitrate="40000"');
      } else if (station.bitrateKbps !== null && station.bitrateKbps > 0) {
        resAttrs.push(
          `bitrate="${String(Math.round((station.bitrateKbps * 1000) / 8))}"`,
        );
      }

      const descriptionParts = [
        station.genre,
        station.country,
        station.bitrateKbps !== null && station.bitrateKbps > 0
          ? `${String(station.bitrateKbps)} kbps`
          : null,
      ].filter(
        (part): part is string => typeof part === 'string' && part.length > 0,
      );
      const artistLabel =
        [station.genre, station.country]
          .filter(
            (part): part is string =>
              typeof part === 'string' && part.length > 0,
          )
          .join(' · ') || 'Internet-Radio';

      const parts: string[] = [
        `<item id="${escapeXml(`radio:station:${station.id}`)}" parentID="${escapeXml(parentId)}" restricted="1">`,
        `<dc:title>${escapeXml(station.name)}</dc:title>`,
        `<upnp:artist>${escapeXml(artistLabel)}</upnp:artist>`,
        '<upnp:album>Internet-Radio</upnp:album>',
        '<upnp:class>object.item.audioItem.audioBroadcast</upnp:class>',
      ];
      if (station.genre) {
        parts.push(`<upnp:genre>${escapeXml(station.genre)}</upnp:genre>`);
      }
      if (descriptionParts.length > 0) {
        parts.push(
          `<dc:description>${escapeXml(descriptionParts.join(' · '))}</dc:description>`,
        );
      }
      if (station.faviconUrl && /^https?:\/\//i.test(station.faviconUrl)) {
        parts.push(
          `<upnp:albumArtURI>${escapeXml(station.faviconUrl)}</upnp:albumArtURI>`,
        );
      }
      parts.push(`<res ${resAttrs.join(' ')}>${escapeXml(streamUrl)}</res>`);
      parts.push('</item>');
      return parts.join('');
    });
  }

  function renderAlbumContainer(
    album: Album,
    containerId: string,
    parentId: string,
    childCount: number,
    artistName: string | undefined,
    baseUrl: string,
  ): string {
    return renderContainerXml({
      id: containerId,
      parentId,
      title: album.title,
      upnpClass: 'object.container.album.musicAlbum',
      childCount,
      artist: artistName,
      albumArtUri: album.coverArtPath
        ? `${baseUrl}/dlna/cover/${encodeURIComponent(album.id)}.jpg`
        : undefined,
    });
  }

  const QUALITY_TIER_META: Record<
    DlnaQualityTier,
    { id: string; title: string }
  > = {
    dsd: { id: 'qual:dsd', title: 'DSD Master (DSF / DFF)' },
    hires: {
      id: 'qual:hires',
      title: 'Hi-Res Lossless (24-Bit / >= 96 kHz)',
    },
    cd: {
      id: 'qual:cd',
      title: 'CD-Qualität (16-Bit / 44.1 kHz FLAC & WAV)',
    },
    lossy: { id: 'qual:lossy', title: 'Lossy / MP3' },
  };

  const FLAG_FILTER_META: Record<
    DlnaFlagFilter,
    { id: string; title: string }
  > = {
    fav: { id: 'flag:fav', title: 'Favoriten / High-Rated' },
    unmatched: {
      id: 'flag:unmatched',
      title: 'Unmatched / Ohne MusicBrainz-ID',
    },
    upsampled: { id: 'flag:upsampled', title: 'Fake-Lossless Verdacht' },
  };

  function resolveSearchScopeFromContainerId(
    objectId: string,
  ): CatalogScopeFilterOptions {
    if (objectId === 'root:lossless' || objectId.startsWith('lossless:')) {
      return { losslessVerifiedOnly: true };
    }
    if (objectId === 'qual:dsd') return { qualityTier: 'dsd' };
    if (objectId === 'qual:hires') return { qualityTier: 'hires' };
    if (objectId === 'qual:cd') return { qualityTier: 'cd' };
    if (objectId === 'qual:lossy') return { qualityTier: 'lossy' };
    if (objectId === 'flag:fav') return { dlnaFlag: 'fav' };
    if (objectId === 'flag:unmatched') return { dlnaFlag: 'unmatched' };
    if (objectId === 'flag:upsampled') return { dlnaFlag: 'upsampled' };
    if (objectId === 'root:dj' || objectId.startsWith('dj:')) {
      return { djRemixOnly: true };
    }
    return {};
  }

  function renderAlbumContainersBatch(
    albums: readonly Album[],
    containerPrefix: string,
    parentId: string,
    baseUrl: string,
    countScope?: CatalogScopeFilterOptions,
  ): string[] {
    const artistIds = Array.from(
      new Set(
        albums
          .map((a) => a.albumArtistId)
          .filter(
            (id): id is string => typeof id === 'string' && id.length > 0,
          ),
      ),
    );
    const artistsById =
      artistIds.length > 0
        ? repos.catalog.getArtistsByIds(artistIds)
        : new Map();
    const albumCounts =
      countScope === undefined
        ? repos.catalog.getAlbumDurationMap(albums.map((a) => a.id))
        : null;

    return albums.map((album) =>
      renderAlbumContainer(
        album,
        `${containerPrefix}${album.id}`,
        parentId,
        countScope === undefined
          ? (albumCounts?.[album.id]?.trackCount ?? 0)
          : repos.catalog.countActiveTracks({
              ...countScope,
              albumId: album.id,
            }),
        album.albumArtistId
          ? artistsById.get(album.albumArtistId)?.name
          : undefined,
        baseUrl,
      ),
    );
  }

  function browseRootChildren(offset: number, limit: number): DidlBrowseResult {
    const folderCount = repos.libraries.listEnabledLibraries().length;
    const allContainers = [
      renderContainerXml({
        id: 'root:playlists',
        parentId: '0',
        title: '1. Playlists',
        upnpClass: 'object.container.storageFolder',
        childCount: 2,
      }),
      renderContainerXml({
        id: 'root:lossless',
        parentId: '0',
        title: '2. Lossless Archiv',
        upnpClass: 'object.container.storageFolder',
        childCount: 4,
      }),
      renderContainerXml({
        id: 'root:quality',
        parentId: '0',
        title: '3. Nach Audio-Qualität',
        upnpClass: 'object.container.storageFolder',
        childCount: 4,
      }),
      renderContainerXml({
        id: 'root:flags',
        parentId: '0',
        title: '4. Flags & Status',
        upnpClass: 'object.container.storageFolder',
        childCount: 3,
      }),
      renderContainerXml({
        id: 'root:dj',
        parentId: '0',
        title: '5. DJ-Remixe & Edits',
        upnpClass: 'object.container.storageFolder',
        childCount: 3,
      }),
      renderContainerXml({
        id: 'root:folders',
        parentId: '0',
        title: '6. Ordnerstruktur',
        upnpClass: 'object.container.storageFolder',
        childCount: folderCount,
      }),
      renderContainerXml({
        id: 'root:radio',
        parentId: '0',
        title: '7. Internet-Radio',
        upnpClass: 'object.container.storageFolder',
        childCount: 4,
      }),
    ];

    const sliced = allContainers.slice(offset, offset + limit);
    return {
      containersXml: sliced,
      itemsXml: [],
      numberReturned: sliced.length,
      totalMatches: allContainers.length,
    };
  }

  function browseMetadata(
    objectId: string,
    baseUrl: string,
    friendlyName: string,
  ): DidlBrowseResult {
    const singleContainer = (
      xml: string,
    ): {
      containersXml: string[];
      itemsXml: string[];
      numberReturned: number;
      totalMatches: number;
    } => ({
      containersXml: [xml],
      itemsXml: [],
      numberReturned: 1,
      totalMatches: 1,
    });

    if (objectId === '0') {
      return singleContainer(
        renderContainerXml({
          id: '0',
          parentId: '-1',
          title: friendlyName,
          upnpClass: 'object.container.storageFolder',
          childCount: 7,
        }),
      );
    }

    if (objectId === 'root:playlists') {
      return singleContainer(
        renderContainerXml({
          id: 'root:playlists',
          parentId: '0',
          title: '1. Playlists',
          upnpClass: 'object.container.storageFolder',
          childCount: 2,
        }),
      );
    }

    if (objectId === 'playlists:app') {
      return singleContainer(
        renderContainerXml({
          id: 'playlists:app',
          parentId: 'root:playlists',
          title: 'Eigene App-Playlists',
          upnpClass: 'object.container.storageFolder',
          childCount: repos.playlists.listAccessibleForUser('').length,
        }),
      );
    }

    if (objectId === 'playlists:smart') {
      return singleContainer(
        renderContainerXml({
          id: 'playlists:smart',
          parentId: 'root:playlists',
          title: 'Smart-Playlists',
          upnpClass: 'object.container.storageFolder',
          childCount:
            2 + repos.smartPlaylists.listAccessibleSmartPlaylists('').length,
        }),
      );
    }

    if (objectId === 'smart:recent' || objectId === 'smart:most-played') {
      return singleContainer(
        renderContainerXml({
          id: objectId,
          parentId: 'playlists:smart',
          title:
            objectId === 'smart:recent'
              ? 'Zuletzt hinzugefügt'
              : 'Meistgespielt',
          upnpClass: 'object.container.playlistContainer',
          childCount: repos.catalog.countActiveTracks(),
        }),
      );
    }

    if (objectId.startsWith('smartdb:')) {
      const spId = objectId.slice('smartdb:'.length);
      const sp = repos.smartPlaylists
        .listAccessibleSmartPlaylists('')
        .find((entry) => entry.id === spId);
      if (!sp) {
        throw new NotFoundError('Diese Playlist gibt es nicht mehr.');
      }
      const tracks = repos.smartPlaylists.evaluateRules(
        sp.ownerUserId,
        sp.rules,
      );
      return singleContainer(
        renderContainerXml({
          id: objectId,
          parentId: 'playlists:smart',
          title: sp.name,
          upnpClass: 'object.container.playlistContainer',
          childCount: tracks.length,
        }),
      );
    }

    if (objectId === 'root:lossless') {
      return singleContainer(
        renderContainerXml({
          id: 'root:lossless',
          parentId: '0',
          title: '2. Lossless Archiv',
          upnpClass: 'object.container.storageFolder',
          childCount: 4,
        }),
      );
    }

    if (objectId === 'lossless:albums') {
      return singleContainer(
        renderContainerXml({
          id: 'lossless:albums',
          parentId: 'root:lossless',
          title: 'Alben',
          upnpClass: 'object.container.storageFolder',
          childCount: repos.catalog.countAlbums({ losslessVerifiedOnly: true }),
        }),
      );
    }

    if (objectId === 'lossless:artists') {
      return singleContainer(
        renderContainerXml({
          id: 'lossless:artists',
          parentId: 'root:lossless',
          title: 'Interpreten',
          upnpClass: 'object.container.storageFolder',
          childCount: repos.catalog.countArtists({
            losslessVerifiedOnly: true,
          }),
        }),
      );
    }

    if (objectId === 'lossless:genres') {
      return singleContainer(
        renderContainerXml({
          id: 'lossless:genres',
          parentId: 'root:lossless',
          title: 'Genres',
          upnpClass: 'object.container.storageFolder',
          childCount: repos.catalog.listGenresWithCounts(undefined, undefined, {
            losslessVerifiedOnly: true,
          }).length,
        }),
      );
    }

    if (objectId === 'lossless:tracks') {
      return singleContainer(
        renderContainerXml({
          id: 'lossless:tracks',
          parentId: 'root:lossless',
          title: 'Alle Tracks A–Z',
          upnpClass: 'object.container.playlistContainer',
          childCount: repos.catalog.countActiveTracks({
            losslessVerifiedOnly: true,
          }),
        }),
      );
    }

    if (objectId.startsWith('lossless:album:')) {
      const albumId = objectId.slice('lossless:album:'.length);
      const album = repos.catalog.getAlbumById(albumId);
      const artistName = album.albumArtistId
        ? repos.catalog
            .getArtistsByIds([album.albumArtistId])
            .get(album.albumArtistId)?.name
        : undefined;
      return singleContainer(
        renderAlbumContainer(
          album,
          objectId,
          'lossless:albums',
          repos.catalog.countActiveTracks({
            albumId: album.id,
            losslessVerifiedOnly: true,
          }),
          artistName,
          baseUrl,
        ),
      );
    }

    if (objectId.startsWith('lossless:artist:')) {
      const artistId = objectId.slice('lossless:artist:'.length);
      const artist = repos.catalog.getArtistById(artistId);
      const verifiedAlbumsCount = repos.catalog.countAlbums({
        artistId: artist.id,
        losslessVerifiedOnly: true,
      });
      const verifiedOrphanCount = repos.catalog
        .listActiveTracks({
          artistId: artist.id,
          losslessVerifiedOnly: true,
          limit: 1000,
        })
        .filter((t) => t.albumId === null).length;
      return singleContainer(
        renderContainerXml({
          id: objectId,
          parentId: 'lossless:artists',
          title: artist.name,
          upnpClass: 'object.container.person.musicArtist',
          childCount: verifiedAlbumsCount + verifiedOrphanCount,
        }),
      );
    }

    if (objectId.startsWith('lossless:genre:')) {
      const genreId = objectId.slice('lossless:genre:'.length);
      const genre = repos.catalog
        .listGenresWithCounts(undefined, undefined, {
          losslessVerifiedOnly: true,
        })
        .find((g) => g.id === genreId);
      if (!genre) {
        throw new NotFoundError(`Lossless genre ${genreId} not found`);
      }
      return singleContainer(
        renderContainerXml({
          id: objectId,
          parentId: 'lossless:genres',
          title: genre.name,
          upnpClass: 'object.container.genre.musicGenre',
          childCount: genre.trackCount,
        }),
      );
    }

    if (objectId === 'root:quality') {
      return singleContainer(
        renderContainerXml({
          id: 'root:quality',
          parentId: '0',
          title: '3. Nach Audio-Qualität',
          upnpClass: 'object.container.storageFolder',
          childCount: 4,
        }),
      );
    }

    if (objectId.startsWith('qual:')) {
      const tierKey = objectId.slice('qual:'.length) as DlnaQualityTier;
      const meta =
        tierKey in QUALITY_TIER_META ? QUALITY_TIER_META[tierKey] : undefined;
      if (!meta) {
        throw new NotFoundError(`Unknown quality container ${objectId}`);
      }
      return singleContainer(
        renderContainerXml({
          id: meta.id,
          parentId: 'root:quality',
          title: meta.title,
          upnpClass: 'object.container.playlistContainer',
          childCount: repos.catalog.countActiveTracks({ qualityTier: tierKey }),
        }),
      );
    }

    if (objectId === 'root:flags') {
      return singleContainer(
        renderContainerXml({
          id: 'root:flags',
          parentId: '0',
          title: '4. Flags & Status',
          upnpClass: 'object.container.storageFolder',
          childCount: 3,
        }),
      );
    }

    if (objectId.startsWith('flag:')) {
      const flagKey = objectId.slice('flag:'.length) as DlnaFlagFilter;
      const meta =
        flagKey in FLAG_FILTER_META ? FLAG_FILTER_META[flagKey] : undefined;
      if (!meta) {
        throw new NotFoundError(`Unknown flag container ${objectId}`);
      }
      return singleContainer(
        renderContainerXml({
          id: meta.id,
          parentId: 'root:flags',
          title: meta.title,
          upnpClass: 'object.container.playlistContainer',
          childCount: repos.catalog.countActiveTracks({ dlnaFlag: flagKey }),
        }),
      );
    }

    if (objectId === 'root:dj') {
      return singleContainer(
        renderContainerXml({
          id: 'root:dj',
          parentId: '0',
          title: '5. DJ-Remixe & Edits',
          upnpClass: 'object.container.storageFolder',
          childCount: 3,
        }),
      );
    }

    if (objectId === 'dj:bpm' || objectId === 'dj:all') {
      return singleContainer(
        renderContainerXml({
          id: objectId,
          parentId: 'root:dj',
          title: objectId === 'dj:bpm' ? 'Nach BPM sortiert' : 'Alle Remixe',
          upnpClass: 'object.container.playlistContainer',
          childCount: repos.catalog.countActiveTracks({ djRemixOnly: true }),
        }),
      );
    }

    if (objectId === 'dj:genre') {
      const setTagCount = repos.catalog.listDjSetTagsWithCounts().length;
      const genreCount = repos.catalog.listGenresWithCounts(
        undefined,
        undefined,
        {
          djRemixOnly: true,
        },
      ).length;
      return singleContainer(
        renderContainerXml({
          id: 'dj:genre',
          parentId: 'root:dj',
          title: 'Nach Genre / Set-Tag',
          upnpClass: 'object.container.storageFolder',
          childCount: setTagCount + genreCount,
        }),
      );
    }

    if (objectId.startsWith('dj:set:')) {
      const encodedTag = objectId.slice('dj:set:'.length);
      const setTag = Buffer.from(encodedTag, 'base64url').toString('utf8');
      return singleContainer(
        renderContainerXml({
          id: objectId,
          parentId: 'dj:genre',
          title: `Set-Tag: ${setTag}`,
          upnpClass: 'object.container.playlistContainer',
          childCount: repos.catalog.countActiveTracks({
            djRemixOnly: true,
            setTag,
          }),
        }),
      );
    }

    if (objectId.startsWith('dj:genre:')) {
      const genreId = objectId.slice('dj:genre:'.length);
      const genre = repos.catalog
        .listGenresWithCounts(undefined, undefined, { djRemixOnly: true })
        .find((g) => g.id === genreId);
      if (!genre) {
        throw new NotFoundError(`DJ genre ${genreId} not found`);
      }
      return singleContainer(
        renderContainerXml({
          id: objectId,
          parentId: 'dj:genre',
          title: genre.name,
          upnpClass: 'object.container.genre.musicGenre',
          childCount: genre.trackCount,
        }),
      );
    }

    if (objectId === 'root:folders') {
      return singleContainer(
        renderContainerXml({
          id: 'root:folders',
          parentId: '0',
          title: '6. Ordnerstruktur',
          upnpClass: 'object.container.storageFolder',
          childCount: repos.libraries.listEnabledLibraries().length,
        }),
      );
    }

    if (objectId.startsWith('folder:')) {
      const rest = objectId.slice('folder:'.length);
      const sep = rest.indexOf(':');
      const libraryId = sep === -1 ? rest : rest.slice(0, sep);
      const encodedPath = sep === -1 ? '' : rest.slice(sep + 1);
      const relPath = encodedPath
        ? Buffer.from(encodedPath, 'base64url').toString('utf8')
        : '';
      const browseData = repos.catalog.browseFolder({
        libraryId,
        path: relPath,
      });
      const title =
        relPath === ''
          ? (browseData.selectedLibrary?.name ?? libraryId)
          : path.posix.basename(relPath);
      const parentId =
        relPath === ''
          ? 'root:folders'
          : browseData.parentPath
            ? `folder:${libraryId}:${Buffer.from(browseData.parentPath, 'utf8').toString('base64url')}`
            : `folder:${libraryId}`;
      return singleContainer(
        renderContainerXml({
          id: objectId,
          parentId,
          title,
          upnpClass: 'object.container.storageFolder',
          childCount: browseData.directories.length + browseData.tracks.length,
        }),
      );
    }

    if (objectId === 'root:radio') {
      return singleContainer(
        renderContainerXml({
          id: 'root:radio',
          parentId: '0',
          title: '7. Internet-Radio',
          upnpClass: 'object.container.storageFolder',
          childCount: 4,
        }),
      );
    }

    if (objectId === 'radio:all') {
      return singleContainer(
        renderContainerXml({
          id: 'radio:all',
          parentId: 'root:radio',
          title: 'Alle Sender',
          upnpClass: 'object.container.playlistContainer',
          childCount: repos.radioStations.count(),
        }),
      );
    }

    if (objectId === 'radio:favorites') {
      return singleContainer(
        renderContainerXml({
          id: 'radio:favorites',
          parentId: 'root:radio',
          title: 'Favoriten',
          upnpClass: 'object.container.playlistContainer',
          childCount: repos.radioStations.count({ favoriteOnly: true }),
        }),
      );
    }

    if (objectId === 'radio:lossless') {
      return singleContainer(
        renderContainerXml({
          id: 'radio:lossless',
          parentId: 'root:radio',
          title: 'Lossless / FLAC Radio',
          upnpClass: 'object.container.playlistContainer',
          childCount: repos.radioStations.count({ codec: 'flac' }),
        }),
      );
    }

    if (objectId === 'radio:genres') {
      return singleContainer(
        renderContainerXml({
          id: 'radio:genres',
          parentId: 'root:radio',
          title: 'Nach Genre',
          upnpClass: 'object.container.storageFolder',
          childCount: repos.radioStations.listGenresWithCounts().length,
        }),
      );
    }

    if (objectId.startsWith('radio:genre:')) {
      const encodedGenre = objectId.slice('radio:genre:'.length);
      const genreName = Buffer.from(encodedGenre, 'base64url')
        .toString('utf8')
        .trim();
      const stationCount = genreName
        ? repos.radioStations.count({ genre: genreName })
        : 0;
      if (stationCount === 0) {
        throw new NotFoundError(`Radio genre ${encodedGenre} not found`);
      }
      return singleContainer(
        renderContainerXml({
          id: objectId,
          parentId: 'radio:genres',
          title: genreName,
          upnpClass: 'object.container.genre.musicGenre',
          childCount: stationCount,
        }),
      );
    }

    if (objectId.startsWith('radio:station:')) {
      const stationId = objectId.slice('radio:station:'.length);
      const station = repos.radioStations.getById(stationId);
      const itemsXml = renderRadioStationItemsXml(
        [station],
        'radio:all',
        baseUrl,
      );
      return {
        containersXml: [],
        itemsXml,
        numberReturned: itemsXml.length,
        totalMatches: itemsXml.length,
      };
    }

    if (objectId.startsWith('playlist:')) {
      const playlistId = objectId.slice('playlist:'.length);
      const playlist = repos.playlists.getPlaylistById(playlistId);
      if (!playlist.isPublic) {
        throw new NotFoundError('Diese Playlist gibt es nicht mehr.');
      }
      const entries = repos.playlists.listEntries(playlistId);
      return singleContainer(
        renderContainerXml({
          id: objectId,
          parentId: 'playlists:app',
          title: playlist.name,
          upnpClass: 'object.container.playlistContainer',
          childCount: entries.length,
        }),
      );
    }

    if (objectId.startsWith('album:')) {
      const albumId = objectId.slice('album:'.length);
      const album = repos.catalog.getAlbumById(albumId);
      const artistName = album.albumArtistId
        ? repos.catalog
            .getArtistsByIds([album.albumArtistId])
            .get(album.albumArtistId)?.name
        : undefined;
      return singleContainer(
        renderAlbumContainer(
          album,
          objectId,
          'lossless:albums',
          repos.catalog.listTracksForAlbum(album.id).length,
          artistName,
          baseUrl,
        ),
      );
    }

    if (objectId.startsWith('artist:')) {
      const artistId = objectId.slice('artist:'.length);
      const artist = repos.catalog.getArtistById(artistId);
      const albums = repos.catalog.listAlbumsForArtist(artist.id);
      return singleContainer(
        renderContainerXml({
          id: objectId,
          parentId: 'lossless:artists',
          title: artist.name,
          upnpClass: 'object.container.person.musicArtist',
          childCount: albums.length,
        }),
      );
    }

    if (objectId.startsWith('collection:')) {
      const collectionId = objectId.slice('collection:'.length);
      const detail = repos.collections.getDetailById(collectionId, '');
      return singleContainer(
        renderContainerXml({
          id: objectId,
          parentId: '0',
          title: detail.collection.name,
          upnpClass: 'object.container.storageFolder',
          childCount: detail.items.length,
        }),
      );
    }

    if (objectId.startsWith('track:')) {
      const trackId = objectId.slice('track:'.length);
      const track = repos.catalog.getActiveEnabledTrackById(trackId);
      const itemsXml = renderTrackItemsXml(
        [track],
        track.albumId ? `lossless:album:${track.albumId}` : 'lossless:tracks',
        baseUrl,
      );
      return {
        containersXml: [],
        itemsXml,
        numberReturned: itemsXml.length,
        totalMatches: itemsXml.length,
      };
    }

    throw new NotFoundError(`Unknown DLNA objectId ${objectId}`);
  }

  function browseDirectChildren(
    objectId: string,
    offset: number,
    limit: number,
    baseUrl: string,
  ): DidlBrowseResult {
    if (objectId === '0') {
      return browseRootChildren(offset, limit);
    }

    // 1. Playlists branch
    if (objectId === 'root:playlists') {
      const subContainers = [
        renderContainerXml({
          id: 'playlists:app',
          parentId: 'root:playlists',
          title: 'Eigene App-Playlists',
          upnpClass: 'object.container.storageFolder',
          childCount: repos.playlists.listAccessibleForUser('').length,
        }),
        renderContainerXml({
          id: 'playlists:smart',
          parentId: 'root:playlists',
          title: 'Smart-Playlists',
          upnpClass: 'object.container.storageFolder',
          childCount:
            2 + repos.smartPlaylists.listAccessibleSmartPlaylists('').length,
        }),
      ];
      const sliced = subContainers.slice(offset, offset + limit);
      return {
        containersXml: sliced,
        itemsXml: [],
        numberReturned: sliced.length,
        totalMatches: subContainers.length,
      };
    }

    if (objectId === 'playlists:app') {
      const playlists = repos.playlists.listAccessibleForUser('');
      const sliced = playlists.slice(offset, offset + limit);
      const containersXml = sliced.map((pl) =>
        renderContainerXml({
          id: `playlist:${pl.id}`,
          parentId: 'playlists:app',
          title: pl.name,
          upnpClass: 'object.container.playlistContainer',
          childCount: repos.playlists.listEntries(pl.id).length,
        }),
      );
      return {
        containersXml,
        itemsXml: [],
        numberReturned: containersXml.length,
        totalMatches: playlists.length,
      };
    }

    if (objectId.startsWith('playlist:')) {
      const playlistId = objectId.slice('playlist:'.length);
      const playlist = repos.playlists.getPlaylistById(playlistId);
      if (!playlist.isPublic) {
        throw new NotFoundError('Diese Playlist gibt es nicht mehr.');
      }
      const entries = repos.playlists.listEntries(playlistId);
      const pageEntries = entries.slice(offset, offset + limit);
      const tracksById = repos.catalog.getActiveEnabledTracksByIds(
        pageEntries.map((e) => e.trackId),
      );
      const orderedTracks = pageEntries
        .map((e) => tracksById.get(e.trackId))
        .filter((t): t is Track => t !== undefined);
      const itemsXml = renderTrackItemsXml(orderedTracks, objectId, baseUrl);
      return {
        containersXml: [],
        itemsXml,
        numberReturned: itemsXml.length,
        totalMatches: entries.length,
      };
    }

    if (objectId === 'playlists:smart') {
      const trackCount = repos.catalog.countActiveTracks();
      const dbSmart = repos.smartPlaylists.listAccessibleSmartPlaylists('');
      const allSmartContainers = [
        renderContainerXml({
          id: 'smart:recent',
          parentId: 'playlists:smart',
          title: 'Zuletzt hinzugefügt',
          upnpClass: 'object.container.playlistContainer',
          childCount: trackCount,
        }),
        renderContainerXml({
          id: 'smart:most-played',
          parentId: 'playlists:smart',
          title: 'Meistgespielt',
          upnpClass: 'object.container.playlistContainer',
          childCount: trackCount,
        }),
        ...dbSmart.map((sp) =>
          renderContainerXml({
            id: `smartdb:${sp.id}`,
            parentId: 'playlists:smart',
            title: sp.name,
            upnpClass: 'object.container.playlistContainer',
            childCount: repos.smartPlaylists.evaluateRules(
              sp.ownerUserId,
              sp.rules,
            ).length,
          }),
        ),
      ];
      const sliced = allSmartContainers.slice(offset, offset + limit);
      return {
        containersXml: sliced,
        itemsXml: [],
        numberReturned: sliced.length,
        totalMatches: allSmartContainers.length,
      };
    }

    if (objectId === 'smart:recent' || objectId === 'smart:most-played') {
      const totalMatches = repos.catalog.countActiveTracks();
      const tracks =
        limit > 0
          ? repos.catalog.listActiveTracks({
              sortBy: objectId === 'smart:recent' ? 'recent' : 'most_played',
              limit,
              offset,
            })
          : [];
      const itemsXml = renderTrackItemsXml(tracks, objectId, baseUrl);
      return {
        containersXml: [],
        itemsXml,
        numberReturned: itemsXml.length,
        totalMatches,
      };
    }

    if (objectId.startsWith('smartdb:')) {
      const spId = objectId.slice('smartdb:'.length);
      const sp = repos.smartPlaylists
        .listAccessibleSmartPlaylists('')
        .find((entry) => entry.id === spId);
      if (!sp) {
        throw new NotFoundError('Diese Playlist gibt es nicht mehr.');
      }
      const allTracks = repos.smartPlaylists.evaluateRules(
        sp.ownerUserId,
        sp.rules,
      );
      const sliced = allTracks.slice(offset, offset + limit);
      const itemsXml = renderTrackItemsXml(sliced, objectId, baseUrl);
      return {
        containersXml: [],
        itemsXml,
        numberReturned: itemsXml.length,
        totalMatches: allTracks.length,
      };
    }

    // 2. Lossless Archiv branch (strict verified FLAC/WAV/ALAC/AIFF/DSD; excludes DJ remixes & upsampled suspects)
    if (objectId === 'root:lossless') {
      const subContainers = [
        renderContainerXml({
          id: 'lossless:albums',
          parentId: 'root:lossless',
          title: 'Alben',
          upnpClass: 'object.container.storageFolder',
          childCount: repos.catalog.countAlbums({ losslessVerifiedOnly: true }),
        }),
        renderContainerXml({
          id: 'lossless:artists',
          parentId: 'root:lossless',
          title: 'Interpreten',
          upnpClass: 'object.container.storageFolder',
          childCount: repos.catalog.countArtists({
            losslessVerifiedOnly: true,
          }),
        }),
        renderContainerXml({
          id: 'lossless:genres',
          parentId: 'root:lossless',
          title: 'Genres',
          upnpClass: 'object.container.storageFolder',
          childCount: repos.catalog.listGenresWithCounts(undefined, undefined, {
            losslessVerifiedOnly: true,
          }).length,
        }),
        renderContainerXml({
          id: 'lossless:tracks',
          parentId: 'root:lossless',
          title: 'Alle Tracks A–Z',
          upnpClass: 'object.container.playlistContainer',
          childCount: repos.catalog.countActiveTracks({
            losslessVerifiedOnly: true,
          }),
        }),
      ];
      const sliced = subContainers.slice(offset, offset + limit);
      return {
        containersXml: sliced,
        itemsXml: [],
        numberReturned: sliced.length,
        totalMatches: subContainers.length,
      };
    }

    if (objectId === 'lossless:albums') {
      const totalMatches = repos.catalog.countAlbums({
        losslessVerifiedOnly: true,
      });
      const albums =
        limit > 0
          ? repos.catalog.listAlbums({
              losslessVerifiedOnly: true,
              sortBy: 'alphabetical',
              limit,
              offset,
            })
          : [];
      const containersXml = renderAlbumContainersBatch(
        albums,
        'lossless:album:',
        objectId,
        baseUrl,
        { losslessVerifiedOnly: true },
      );
      return {
        containersXml,
        itemsXml: [],
        numberReturned: containersXml.length,
        totalMatches,
      };
    }

    if (objectId.startsWith('lossless:album:')) {
      const albumId = objectId.slice('lossless:album:'.length);
      repos.catalog.getAlbumById(albumId);
      const totalMatches = repos.catalog.countActiveTracks({
        albumId,
        losslessVerifiedOnly: true,
      });
      const tracks =
        limit > 0
          ? repos.catalog.listActiveTracks({
              albumId,
              losslessVerifiedOnly: true,
              sortBy: 'default',
              limit,
              offset,
            })
          : [];
      const itemsXml = renderTrackItemsXml(tracks, objectId, baseUrl);
      return {
        containersXml: [],
        itemsXml,
        numberReturned: itemsXml.length,
        totalMatches,
      };
    }

    if (objectId === 'lossless:artists') {
      const totalMatches = repos.catalog.countArtists({
        losslessVerifiedOnly: true,
      });
      const artists =
        limit > 0
          ? repos.catalog.listArtists({
              losslessVerifiedOnly: true,
              sortBy: 'alphabetical',
              limit,
              offset,
            })
          : [];
      const containersXml = artists.map((artist) =>
        renderContainerXml({
          id: `lossless:artist:${artist.id}`,
          parentId: 'lossless:artists',
          title: artist.name,
          upnpClass: 'object.container.person.musicArtist',
          childCount: repos.catalog.countAlbums({
            artistId: artist.id,
            losslessVerifiedOnly: true,
          }),
        }),
      );
      return {
        containersXml,
        itemsXml: [],
        numberReturned: containersXml.length,
        totalMatches,
      };
    }

    if (objectId.startsWith('lossless:artist:')) {
      const artistId = objectId.slice('lossless:artist:'.length);
      repos.catalog.getArtistById(artistId);
      const albums = repos.catalog.listAlbums({
        artistId,
        losslessVerifiedOnly: true,
        sortBy: 'alphabetical',
        limit: 1000,
      });
      const orphanTracks = repos.catalog
        .listActiveTracks({
          artistId,
          losslessVerifiedOnly: true,
          sortBy: 'alphabetical',
          limit: 1000,
        })
        .filter((t) => t.albumId === null);

      const totalMatches = albums.length + orphanTracks.length;
      const windowEnd = offset + limit;
      const albumSlice =
        offset < albums.length
          ? albums.slice(offset, Math.min(albums.length, windowEnd))
          : [];
      const containersXml = renderAlbumContainersBatch(
        albumSlice,
        'lossless:album:',
        objectId,
        baseUrl,
        { losslessVerifiedOnly: true },
      );

      const itemsXml: string[] = [];
      if (windowEnd > albums.length && orphanTracks.length > 0) {
        const trackStart = Math.max(0, offset - albums.length);
        const trackCount = Math.max(
          0,
          windowEnd - Math.max(offset, albums.length),
        );
        const trackSlice = orphanTracks.slice(
          trackStart,
          trackStart + trackCount,
        );
        itemsXml.push(...renderTrackItemsXml(trackSlice, objectId, baseUrl));
      }

      return {
        containersXml,
        itemsXml,
        numberReturned: containersXml.length + itemsXml.length,
        totalMatches,
      };
    }

    if (objectId === 'lossless:genres') {
      const genres = repos.catalog.listGenresWithCounts(undefined, undefined, {
        losslessVerifiedOnly: true,
      });
      const sliced = genres.slice(offset, offset + limit);
      const containersXml = sliced.map((genre) =>
        renderContainerXml({
          id: `lossless:genre:${genre.id}`,
          parentId: 'lossless:genres',
          title: genre.name,
          upnpClass: 'object.container.genre.musicGenre',
          childCount: genre.trackCount,
        }),
      );
      return {
        containersXml,
        itemsXml: [],
        numberReturned: containersXml.length,
        totalMatches: genres.length,
      };
    }

    if (objectId.startsWith('lossless:genre:')) {
      const genreId = objectId.slice('lossless:genre:'.length);
      const totalMatches = repos.catalog.countActiveTracks({
        genreId,
        losslessVerifiedOnly: true,
      });
      const tracks =
        limit > 0
          ? repos.catalog.listActiveTracks({
              genreId,
              losslessVerifiedOnly: true,
              sortBy: 'alphabetical',
              limit,
              offset,
            })
          : [];
      const itemsXml = renderTrackItemsXml(tracks, objectId, baseUrl);
      return {
        containersXml: [],
        itemsXml,
        numberReturned: itemsXml.length,
        totalMatches,
      };
    }

    if (objectId === 'lossless:tracks') {
      const totalMatches = repos.catalog.countActiveTracks({
        losslessVerifiedOnly: true,
      });
      const tracks =
        limit > 0
          ? repos.catalog.listActiveTracks({
              losslessVerifiedOnly: true,
              sortBy: 'alphabetical',
              limit,
              offset,
            })
          : [];
      const itemsXml = renderTrackItemsXml(tracks, objectId, baseUrl);
      return {
        containersXml: [],
        itemsXml,
        numberReturned: itemsXml.length,
        totalMatches,
      };
    }

    // 3. Nach Audio-Qualität branch
    if (objectId === 'root:quality') {
      const tiers: DlnaQualityTier[] = ['dsd', 'hires', 'cd', 'lossy'];
      const subContainers = tiers.map((tier) =>
        renderContainerXml({
          id: QUALITY_TIER_META[tier].id,
          parentId: 'root:quality',
          title: QUALITY_TIER_META[tier].title,
          upnpClass: 'object.container.playlistContainer',
          childCount: repos.catalog.countActiveTracks({ qualityTier: tier }),
        }),
      );
      const sliced = subContainers.slice(offset, offset + limit);
      return {
        containersXml: sliced,
        itemsXml: [],
        numberReturned: sliced.length,
        totalMatches: subContainers.length,
      };
    }

    if (objectId.startsWith('qual:')) {
      const tierKey = objectId.slice('qual:'.length) as DlnaQualityTier;
      if (!(tierKey in QUALITY_TIER_META)) {
        throw new NotFoundError(`Unknown quality container ${objectId}`);
      }
      const totalMatches = repos.catalog.countActiveTracks({
        qualityTier: tierKey,
      });
      const tracks =
        limit > 0
          ? repos.catalog.listActiveTracks({
              qualityTier: tierKey,
              sortBy: 'alphabetical',
              limit,
              offset,
            })
          : [];
      const itemsXml = renderTrackItemsXml(tracks, objectId, baseUrl);
      return {
        containersXml: [],
        itemsXml,
        numberReturned: itemsXml.length,
        totalMatches,
      };
    }

    // 4. Flags & Status branch
    if (objectId === 'root:flags') {
      const flags: DlnaFlagFilter[] = ['fav', 'unmatched', 'upsampled'];
      const subContainers = flags.map((flag) =>
        renderContainerXml({
          id: FLAG_FILTER_META[flag].id,
          parentId: 'root:flags',
          title: FLAG_FILTER_META[flag].title,
          upnpClass: 'object.container.playlistContainer',
          childCount: repos.catalog.countActiveTracks({ dlnaFlag: flag }),
        }),
      );
      const sliced = subContainers.slice(offset, offset + limit);
      return {
        containersXml: sliced,
        itemsXml: [],
        numberReturned: sliced.length,
        totalMatches: subContainers.length,
      };
    }

    if (objectId.startsWith('flag:')) {
      const flagKey = objectId.slice('flag:'.length) as DlnaFlagFilter;
      if (!(flagKey in FLAG_FILTER_META)) {
        throw new NotFoundError(`Unknown flag container ${objectId}`);
      }
      const totalMatches = repos.catalog.countActiveTracks({
        dlnaFlag: flagKey,
      });
      const tracks =
        limit > 0
          ? repos.catalog.listActiveTracks({
              dlnaFlag: flagKey,
              sortBy: 'alphabetical',
              limit,
              offset,
            })
          : [];
      const itemsXml = renderTrackItemsXml(tracks, objectId, baseUrl);
      return {
        containersXml: [],
        itemsXml,
        numberReturned: itemsXml.length,
        totalMatches,
      };
    }

    // 5. DJ-Remixe & Edits branch (separated from Hi-Fi archive)
    if (objectId === 'root:dj') {
      const djCount = repos.catalog.countActiveTracks({ djRemixOnly: true });
      const djSetTagCount = repos.catalog.listDjSetTagsWithCounts().length;
      const djGenreCount = repos.catalog.listGenresWithCounts(
        undefined,
        undefined,
        { djRemixOnly: true },
      ).length;
      const subContainers = [
        renderContainerXml({
          id: 'dj:bpm',
          parentId: 'root:dj',
          title: 'Nach BPM sortiert',
          upnpClass: 'object.container.playlistContainer',
          childCount: djCount,
        }),
        renderContainerXml({
          id: 'dj:genre',
          parentId: 'root:dj',
          title: 'Nach Genre / Set-Tag',
          upnpClass: 'object.container.storageFolder',
          childCount: djSetTagCount + djGenreCount,
        }),
        renderContainerXml({
          id: 'dj:all',
          parentId: 'root:dj',
          title: 'Alle Remixe',
          upnpClass: 'object.container.playlistContainer',
          childCount: djCount,
        }),
      ];
      const sliced = subContainers.slice(offset, offset + limit);
      return {
        containersXml: sliced,
        itemsXml: [],
        numberReturned: sliced.length,
        totalMatches: subContainers.length,
      };
    }

    if (objectId === 'dj:bpm' || objectId === 'dj:all') {
      const totalMatches = repos.catalog.countActiveTracks({
        djRemixOnly: true,
      });
      const tracks =
        limit > 0
          ? repos.catalog.listActiveTracks({
              djRemixOnly: true,
              sortBy: objectId === 'dj:bpm' ? 'bpm_asc' : 'alphabetical',
              limit,
              offset,
            })
          : [];
      const itemsXml = renderTrackItemsXml(tracks, objectId, baseUrl);
      return {
        containersXml: [],
        itemsXml,
        numberReturned: itemsXml.length,
        totalMatches,
      };
    }

    if (objectId === 'dj:genre') {
      const setTags = repos.catalog.listDjSetTagsWithCounts();
      const djGenres = repos.catalog.listGenresWithCounts(
        undefined,
        undefined,
        {
          djRemixOnly: true,
        },
      );
      const allContainers = [
        ...setTags.map((st) =>
          renderContainerXml({
            id: `dj:set:${Buffer.from(st.setTag, 'utf8').toString('base64url')}`,
            parentId: 'dj:genre',
            title: `Set-Tag: ${st.setTag}`,
            upnpClass: 'object.container.playlistContainer',
            childCount: st.trackCount,
          }),
        ),
        ...djGenres.map((g) =>
          renderContainerXml({
            id: `dj:genre:${g.id}`,
            parentId: 'dj:genre',
            title: g.name,
            upnpClass: 'object.container.genre.musicGenre',
            childCount: g.trackCount,
          }),
        ),
      ];
      const sliced = allContainers.slice(offset, offset + limit);
      return {
        containersXml: sliced,
        itemsXml: [],
        numberReturned: sliced.length,
        totalMatches: allContainers.length,
      };
    }

    if (objectId.startsWith('dj:set:')) {
      const encodedTag = objectId.slice('dj:set:'.length);
      const setTag = Buffer.from(encodedTag, 'base64url').toString('utf8');
      const totalMatches = repos.catalog.countActiveTracks({
        djRemixOnly: true,
        setTag,
      });
      const tracks =
        limit > 0
          ? repos.catalog.listActiveTracks({
              djRemixOnly: true,
              setTag,
              sortBy: 'bpm_asc',
              limit,
              offset,
            })
          : [];
      const itemsXml = renderTrackItemsXml(tracks, objectId, baseUrl);
      return {
        containersXml: [],
        itemsXml,
        numberReturned: itemsXml.length,
        totalMatches,
      };
    }

    if (objectId.startsWith('dj:genre:')) {
      const genreId = objectId.slice('dj:genre:'.length);
      const totalMatches = repos.catalog.countActiveTracks({
        djRemixOnly: true,
        genreId,
      });
      const tracks =
        limit > 0
          ? repos.catalog.listActiveTracks({
              djRemixOnly: true,
              genreId,
              sortBy: 'bpm_asc',
              limit,
              offset,
            })
          : [];
      const itemsXml = renderTrackItemsXml(tracks, objectId, baseUrl);
      return {
        containersXml: [],
        itemsXml,
        numberReturned: itemsXml.length,
        totalMatches,
      };
    }

    // 6. Ordnerstruktur branch (physical fallback)
    if (objectId === 'root:folders') {
      const libraries = repos.catalog.browseFolder({}).libraries;
      const sliced = libraries.slice(offset, offset + limit);
      const containersXml = sliced.map((lib) =>
        renderContainerXml({
          id: `folder:${lib.id}`,
          parentId: 'root:folders',
          title: lib.name,
          upnpClass: 'object.container.storageFolder',
          childCount: lib.trackCount,
        }),
      );
      return {
        containersXml,
        itemsXml: [],
        numberReturned: containersXml.length,
        totalMatches: libraries.length,
      };
    }

    if (objectId.startsWith('folder:')) {
      const rest = objectId.slice('folder:'.length);
      const sep = rest.indexOf(':');
      const libraryId = sep === -1 ? rest : rest.slice(0, sep);
      const encodedPath = sep === -1 ? '' : rest.slice(sep + 1);
      const relPath = encodedPath
        ? Buffer.from(encodedPath, 'base64url').toString('utf8')
        : '';
      const browseData = repos.catalog.browseFolder({
        libraryId,
        path: relPath,
      });

      const dirs = browseData.directories;
      const tracks = browseData.tracks;
      const totalMatches = dirs.length + tracks.length;
      const windowEnd = offset + limit;
      const containersXml: string[] = [];
      const itemsXml: string[] = [];

      if (offset < dirs.length) {
        for (const dir of dirs.slice(
          offset,
          Math.min(dirs.length, windowEnd),
        )) {
          const encodedChild = Buffer.from(dir.relativePath, 'utf8').toString(
            'base64url',
          );
          containersXml.push(
            renderContainerXml({
              id: `folder:${libraryId}:${encodedChild}`,
              parentId: objectId,
              title: dir.name,
              upnpClass: 'object.container.storageFolder',
              childCount: dir.trackCount + dir.subdirectoryCount,
            }),
          );
        }
      }

      if (windowEnd > dirs.length && tracks.length > 0) {
        const trackStart = Math.max(0, offset - dirs.length);
        const trackCount = Math.max(
          0,
          windowEnd - Math.max(offset, dirs.length),
        );
        const slicedTracks = tracks.slice(trackStart, trackStart + trackCount);
        itemsXml.push(...renderTrackItemsXml(slicedTracks, objectId, baseUrl));
      }

      return {
        containersXml,
        itemsXml,
        numberReturned: containersXml.length + itemsXml.length,
        totalMatches,
      };
    }

    // 7. Internet-Radio branch (Live UPnP audioBroadcast items)
    if (objectId === 'root:radio') {
      const subContainers = [
        renderContainerXml({
          id: 'radio:all',
          parentId: 'root:radio',
          title: 'Alle Sender',
          upnpClass: 'object.container.playlistContainer',
          childCount: repos.radioStations.count(),
        }),
        renderContainerXml({
          id: 'radio:favorites',
          parentId: 'root:radio',
          title: 'Favoriten',
          upnpClass: 'object.container.playlistContainer',
          childCount: repos.radioStations.count({ favoriteOnly: true }),
        }),
        renderContainerXml({
          id: 'radio:lossless',
          parentId: 'root:radio',
          title: 'Lossless / FLAC Radio',
          upnpClass: 'object.container.playlistContainer',
          childCount: repos.radioStations.count({ codec: 'flac' }),
        }),
        renderContainerXml({
          id: 'radio:genres',
          parentId: 'root:radio',
          title: 'Nach Genre',
          upnpClass: 'object.container.storageFolder',
          childCount: repos.radioStations.listGenresWithCounts().length,
        }),
      ];
      const sliced = subContainers.slice(offset, offset + limit);
      return {
        containersXml: sliced,
        itemsXml: [],
        numberReturned: sliced.length,
        totalMatches: subContainers.length,
      };
    }

    if (
      objectId === 'radio:all' ||
      objectId === 'radio:favorites' ||
      objectId === 'radio:lossless'
    ) {
      const filterOpts =
        objectId === 'radio:favorites'
          ? { favoriteOnly: true }
          : objectId === 'radio:lossless'
            ? { codec: 'flac' as const }
            : undefined;
      const totalMatches = repos.radioStations.count(filterOpts);
      const stations =
        limit > 0
          ? repos.radioStations.list({ ...filterOpts, limit, offset })
          : [];
      const itemsXml = renderRadioStationItemsXml(stations, objectId, baseUrl);
      return {
        containersXml: [],
        itemsXml,
        numberReturned: itemsXml.length,
        totalMatches,
      };
    }

    if (objectId === 'radio:genres') {
      const genres = repos.radioStations.listGenresWithCounts();
      const sliced = genres.slice(offset, offset + limit);
      const containersXml = sliced.map((g) =>
        renderContainerXml({
          id: `radio:genre:${Buffer.from(g.name, 'utf8').toString('base64url')}`,
          parentId: 'radio:genres',
          title: g.name,
          upnpClass: 'object.container.genre.musicGenre',
          childCount: g.stationCount,
        }),
      );
      return {
        containersXml,
        itemsXml: [],
        numberReturned: containersXml.length,
        totalMatches: genres.length,
      };
    }

    if (objectId.startsWith('radio:genre:')) {
      const encodedGenre = objectId.slice('radio:genre:'.length);
      const genreName = Buffer.from(encodedGenre, 'base64url')
        .toString('utf8')
        .trim();
      if (!genreName) {
        throw new NotFoundError(`Radio genre ${encodedGenre} not found`);
      }
      const totalMatches = repos.radioStations.count({ genre: genreName });
      const stations =
        limit > 0
          ? repos.radioStations.list({ genre: genreName, limit, offset })
          : [];
      const itemsXml = renderRadioStationItemsXml(stations, objectId, baseUrl);
      return {
        containersXml: [],
        itemsXml,
        numberReturned: itemsXml.length,
        totalMatches,
      };
    }

    // Direct entity IDs preserved for deep links / collection bookmarks
    if (objectId.startsWith('album:')) {
      const albumId = objectId.slice('album:'.length);
      repos.catalog.getAlbumById(albumId);
      const allTracks = repos.catalog.listTracksForAlbum(albumId);
      const sliced = allTracks.slice(offset, offset + limit);
      const itemsXml = renderTrackItemsXml(sliced, objectId, baseUrl);
      return {
        containersXml: [],
        itemsXml,
        numberReturned: itemsXml.length,
        totalMatches: allTracks.length,
      };
    }

    if (objectId.startsWith('artist:')) {
      const artistId = objectId.slice('artist:'.length);
      repos.catalog.getArtistById(artistId);
      const albums = repos.catalog.listAlbumsForArtist(artistId);
      const orphanTracks = repos.catalog
        .listTracksForArtist(artistId)
        .filter((t) => t.albumId === null);

      const totalMatches = albums.length + orphanTracks.length;
      const windowEnd = offset + limit;
      const albumSlice =
        offset < albums.length
          ? albums.slice(offset, Math.min(albums.length, windowEnd))
          : [];
      const containersXml = renderAlbumContainersBatch(
        albumSlice,
        'album:',
        objectId,
        baseUrl,
      );
      const itemsXml: string[] = [];

      if (windowEnd > albums.length && orphanTracks.length > 0) {
        const trackStart = Math.max(0, offset - albums.length);
        const trackCount = Math.max(
          0,
          windowEnd - Math.max(offset, albums.length),
        );
        const trackSlice = orphanTracks.slice(
          trackStart,
          trackStart + trackCount,
        );
        itemsXml.push(...renderTrackItemsXml(trackSlice, objectId, baseUrl));
      }

      return {
        containersXml,
        itemsXml,
        numberReturned: containersXml.length + itemsXml.length,
        totalMatches,
      };
    }

    if (objectId.startsWith('collection:')) {
      const collectionId = objectId.slice('collection:'.length);
      const detail = repos.collections.getDetailById(collectionId, '');
      const sliced = detail.items.slice(offset, offset + limit);
      const containersXml: string[] = [];
      const pageTracks: Track[] = [];

      for (const entry of sliced) {
        if (entry.album) {
          containersXml.push(
            renderAlbumContainer(
              entry.album,
              `album:${entry.album.id}`,
              objectId,
              repos.catalog.listTracksForAlbum(entry.album.id).length,
              undefined,
              baseUrl,
            ),
          );
        } else if (entry.artist) {
          containersXml.push(
            renderContainerXml({
              id: `artist:${entry.artist.id}`,
              parentId: objectId,
              title: entry.artist.name,
              upnpClass: 'object.container.person.musicArtist',
              childCount: repos.catalog.countAlbums({
                artistId: entry.artist.id,
              }),
            }),
          );
        } else if (entry.track) {
          pageTracks.push(entry.track);
        }
      }

      const itemsXml = renderTrackItemsXml(pageTracks, objectId, baseUrl);
      return {
        containersXml,
        itemsXml,
        numberReturned: containersXml.length + itemsXml.length,
        totalMatches: detail.items.length,
      };
    }

    throw new NotFoundError(`Unknown DLNA container ${objectId}`);
  }

  function sendSsdpPacket(
    message: string,
    targetAddress: string,
    targetPort: number,
  ): void {
    if (!ssdpSocket) {
      return;
    }
    const payload = Buffer.from(message, 'utf8');
    ssdpSocket.send(
      payload,
      0,
      payload.length,
      targetPort,
      targetAddress,
      () => {
        // Ignore transient UDP socket send errors during shutdown/interface changes
      },
    );
  }

  function buildLocationUrl(peerIp?: string, explicitIpv4?: string): string {
    const port = activePort > 0 ? activePort : config.PORT;
    const settings = getEffectiveSettings();
    if (settings.advertiseHost.length > 0) {
      return `${resolveBaseUrl()}/dlna/device.xml`;
    }
    const hostIp = explicitIpv4 ?? detectLanIpv4ForPeer(peerIp);
    return `http://${hostIp}:${String(port)}/dlna/device.xml`;
  }

  function listMulticastLanIpv4Interfaces(): RankedIpv4Interface[] {
    return listRankedLanIpv4Interfaces().filter(
      (iface) =>
        !iface.isVirtual && isPrivateOrReservedIpAddress(iface.address),
    );
  }

  function buildNotifyTargets(udn: string): Array<{ nt: string; usn: string }> {
    return [
      { nt: 'upnp:rootdevice', usn: `${udn}::upnp:rootdevice` },
      { nt: udn, usn: udn },
      {
        nt: 'urn:schemas-upnp-org:device:MediaServer:1',
        usn: `${udn}::urn:schemas-upnp-org:device:MediaServer:1`,
      },
      {
        nt: 'urn:schemas-upnp-org:service:ContentDirectory:1',
        usn: `${udn}::urn:schemas-upnp-org:service:ContentDirectory:1`,
      },
      {
        nt: 'urn:schemas-upnp-org:service:ConnectionManager:1',
        usn: `${udn}::urn:schemas-upnp-org:service:ConnectionManager:1`,
      },
    ];
  }

  function broadcastSsdpNotify(subtype: 'ssdp:alive' | 'ssdp:byebye'): void {
    if (!ssdpSocket) {
      return;
    }
    const ssdpPort = config.DLNA_SSDP_PORT;
    if (ssdpPort <= 0) {
      return;
    }
    const settings = getEffectiveSettings();
    const udn = getOrCreateUdn();
    const targets = buildNotifyTargets(udn);
    const lanInterfaces =
      settings.advertiseHost.length === 0
        ? listMulticastLanIpv4Interfaces()
        : [];
    const dispatchEntries =
      lanInterfaces.length > 0
        ? lanInterfaces.map((iface) => ({
            ifaceAddress: iface.address,
            location: buildLocationUrl(undefined, iface.address),
          }))
        : [
            {
              ifaceAddress: undefined,
              location: buildLocationUrl(),
            },
          ];

    for (const entry of dispatchEntries) {
      if (entry.ifaceAddress) {
        try {
          ssdpSocket.setMulticastInterface(entry.ifaceAddress);
        } catch {
          // Ignore interface selection failures on restricted host stacks
        }
      }
      for (const target of targets) {
        const lines = [
          'NOTIFY * HTTP/1.1',
          `HOST: ${SSDP_MULTICAST_ADDR}:${String(ssdpPort)}`,
          ...(subtype === 'ssdp:alive'
            ? ['CACHE-CONTROL: max-age=1800', `LOCATION: ${entry.location}`]
            : []),
          `NT: ${target.nt}`,
          `NTS: ${subtype}`,
          `SERVER: ${DLNA_SERVER_HEADER}`,
          `USN: ${target.usn}`,
          '',
          '',
        ];
        sendSsdpPacket(lines.join('\r\n'), SSDP_MULTICAST_ADDR, ssdpPort);
      }
    }
  }

  function handleSsdpSearch(message: string, rinfo: dgram.RemoteInfo): void {
    if (!ssdpSocket) {
      return;
    }
    if (/^NOTIFY\b/i.test(message) && options.onSsdpAliveRenderer) {
      const ntsMatch = /^NTS:\s*(.+)$/im.exec(message);
      const ntMatch = /^NT:\s*(.+)$/im.exec(message);
      const locMatch = /^LOCATION:\s*(.+)$/im.exec(message);
      const srvMatch = /^SERVER:\s*(.+)$/im.exec(message);
      const nts = ntsMatch?.[1]?.trim().toLowerCase() ?? '';
      const nt = ntMatch?.[1]?.trim() ?? '';
      const loc = locMatch?.[1]?.trim();
      if (
        nts === 'ssdp:alive' &&
        loc &&
        /MediaRenderer|AVTransport/i.test(nt) &&
        isAllowedLanClientIp(rinfo.address)
      ) {
        options.onSsdpAliveRenderer(loc, srvMatch?.[1]?.trim());
      }
      return;
    }
    if (!/^M-SEARCH\b/i.test(message)) {
      return;
    }
    const settings = getEffectiveSettings();
    if (!settings.enabled) {
      return;
    }
    if (settings.lanOnly && !isAllowedLanClientIp(rinfo.address)) {
      return;
    }
    const stMatch = /^ST:\s*(.+)$/im.exec(message);
    const st = stMatch?.[1]?.trim();
    if (!st) {
      return;
    }

    const udn = getOrCreateUdn();
    const location = buildLocationUrl(rinfo.address);
    const targets = buildNotifyTargets(udn);
    const matchingTargets =
      st === 'ssdp:all'
        ? targets
        : targets.filter((t) => t.nt.toLowerCase() === st.toLowerCase());

    if (matchingTargets.length === 0) {
      return;
    }

    const nowDate = new Date().toUTCString();
    for (const target of matchingTargets) {
      const responseLines = [
        'HTTP/1.1 200 OK',
        'CACHE-CONTROL: max-age=1800',
        `DATE: ${nowDate}`,
        'EXT:',
        `LOCATION: ${location}`,
        `SERVER: ${DLNA_SERVER_HEADER}`,
        `ST: ${target.nt}`,
        `USN: ${target.usn}`,
        '',
        '',
      ];
      sendSsdpPacket(responseLines.join('\r\n'), rinfo.address, rinfo.port);
    }
  }

  async function stopSsdp(): Promise<void> {
    if (notifyTimer) {
      clearInterval(notifyTimer);
      notifyTimer = null;
    }
    const currentSocket = ssdpSocket;
    if (!currentSocket) {
      ssdpActive = false;
      return;
    }

    try {
      broadcastSsdpNotify('ssdp:byebye');
    } catch {
      // Best-effort byebye notification
    }

    ssdpSocket = null;
    ssdpActive = false;

    await new Promise<void>((resolve) => {
      try {
        currentSocket.close(() => {
          resolve();
        });
      } catch {
        resolve();
      }
    });
  }

  async function startSsdp(): Promise<void> {
    await stopSsdp();
    ssdpError = null;

    const settings = getEffectiveSettings();
    if (
      !settings.enabled ||
      config.DLNA_SSDP_PORT === 0 ||
      process.env.NODE_ENV === 'test'
    ) {
      return;
    }

    const addressInfo = app.server.address();
    if (
      addressInfo &&
      typeof addressInfo !== 'string' &&
      addressInfo.port > 0
    ) {
      activePort = addressInfo.port;
    }

    await new Promise<void>((resolve) => {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      let settled = false;

      const finish = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      socket.on('error', (err) => {
        ssdpActive = false;
        ssdpError = err.message;
        logger?.warn(
          { err, port: config.DLNA_SSDP_PORT },
          'DLNA SSDP UDP listener failed (HTTP DLNA routes remain active)',
        );
        if (ssdpSocket === socket) {
          ssdpSocket = null;
        }
        try {
          socket.close();
        } catch {
          // Ignore close failures
        }
        finish();
      });

      socket.on('message', (msg, rinfo) => {
        handleSsdpSearch(msg.toString('utf8'), rinfo);
      });

      socket.bind(config.DLNA_SSDP_PORT, () => {
        try {
          socket.setBroadcast(true);
          socket.setMulticastTTL(4);
          const lanInterfaces = listMulticastLanIpv4Interfaces();
          let joinedCount = 0;
          for (const iface of lanInterfaces) {
            try {
              socket.addMembership(SSDP_MULTICAST_ADDR, iface.address);
              joinedCount += 1;
            } catch {
              // Skip individual interfaces that refuse multicast membership
            }
          }
          if (joinedCount === 0) {
            socket.addMembership(SSDP_MULTICAST_ADDR);
          }
          ssdpSocket = socket;
          ssdpActive = true;
          ssdpError = null;
          broadcastSsdpNotify('ssdp:alive');
          notifyTimer = setInterval(() => {
            broadcastSsdpNotify('ssdp:alive');
          }, SSDP_NOTIFY_INTERVAL_MS);
          notifyTimer.unref();
        } catch (err) {
          ssdpActive = false;
          ssdpError = err instanceof Error ? err.message : String(err);
          logger?.warn(
            { err },
            'DLNA SSDP multicast join failed (HTTP DLNA routes remain active)',
          );
          try {
            socket.close();
          } catch {
            // Ignore close failures
          }
          ssdpSocket = null;
        }
        finish();
      });
    });
  }

  interface GenaSubscription {
    sid: string;
    service: 'content-directory' | 'connection-manager';
    callbackUrl: string;
    expiresAtMs: number;
  }

  const genaSubscriptions = new Map<string, GenaSubscription>();

  function pruneExpiredGenaSubscriptions(nowMs: number): void {
    for (const [sid, sub] of genaSubscriptions) {
      if (sub.expiresAtMs <= nowMs) {
        genaSubscriptions.delete(sid);
      }
    }
    while (genaSubscriptions.size >= MAX_GENA_SUBSCRIPTIONS) {
      const oldestKey = genaSubscriptions.keys().next().value;
      if (typeof oldestKey !== 'string') {
        break;
      }
      genaSubscriptions.delete(oldestKey);
    }
  }

  function parseGenaTimeoutSeconds(
    rawHeader: string | string[] | undefined,
  ): number {
    const val = (Array.isArray(rawHeader) ? rawHeader[0] : rawHeader)?.trim();
    if (!val) {
      return DEFAULT_GENA_TIMEOUT_SECONDS;
    }
    const match = /^Second-(\d+)$/i.exec(val);
    if (!match?.[1]) {
      return DEFAULT_GENA_TIMEOUT_SECONDS;
    }
    const parsed = Number.parseInt(match[1], 10);
    if (!Number.isFinite(parsed)) {
      return DEFAULT_GENA_TIMEOUT_SECONDS;
    }
    return Math.max(60, Math.min(3600, parsed));
  }

  function parseGenaCallbackUrl(
    rawHeader: string | string[] | undefined,
  ): string | null {
    const val = (Array.isArray(rawHeader) ? rawHeader[0] : rawHeader)?.trim();
    if (!val) {
      return null;
    }
    const bracketMatches = val.matchAll(/<([^>]+)>/g);
    const candidates: string[] = [];
    for (const match of bracketMatches) {
      if (match[1]) {
        candidates.push(match[1].trim());
      }
    }
    if (candidates.length === 0) {
      candidates.push(val);
    }

    for (const candidate of candidates) {
      try {
        const parsed = new URL(candidate);
        if (
          (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
          parsed.hostname &&
          !isCloudMetadataHost(parsed.hostname)
        ) {
          return parsed.toString();
        }
      } catch {
        // Ignore malformed callback candidate
      }
    }
    return null;
  }

  function sendInitialGenaNotify(
    sub: GenaSubscription,
    lanOnly: boolean,
  ): void {
    if (process.env.NODE_ENV === 'test') {
      return;
    }
    let parsed: URL;
    try {
      parsed = new URL(sub.callbackUrl);
    } catch {
      return;
    }
    if (
      parsed.protocol !== 'http:' ||
      isCloudMetadataHost(parsed.hostname) ||
      (lanOnly && !isAllowedLanClientIp(parsed.hostname))
    ) {
      return;
    }

    const body =
      sub.service === 'content-directory'
        ? [
            '<?xml version="1.0" encoding="utf-8"?>',
            '<e:propertyset xmlns:e="urn:schemas-upnp-org:event-1-0">',
            '  <e:property><SystemUpdateID>1</SystemUpdateID></e:property>',
            '</e:propertyset>',
          ].join('\n')
        : [
            '<?xml version="1.0" encoding="utf-8"?>',
            '<e:propertyset xmlns:e="urn:schemas-upnp-org:event-1-0">',
            `  <e:property><SourceProtocolInfo>${escapeXml(PROTOCOL_INFO_SOURCE_LIST)}</SourceProtocolInfo></e:property>`,
            '  <e:property><SinkProtocolInfo></SinkProtocolInfo></e:property>',
            '  <e:property><CurrentConnectionIDs>0</CurrentConnectionIDs></e:property>',
            '</e:propertyset>',
          ].join('\n');

    const payload = Buffer.from(body, 'utf8');
    const req = http.request(
      {
        hostname: parsed.hostname,
        port: parsed.port ? Number.parseInt(parsed.port, 10) : 80,
        path: `${parsed.pathname}${parsed.search}`,
        method: 'NOTIFY',
        timeout: 1500,
        headers: {
          'Content-Type': 'text/xml; charset="utf-8"',
          'Content-Length': String(payload.length),
          NT: 'upnp:event',
          NTS: 'upnp:propchange',
          SID: sub.sid,
          SEQ: '0',
        },
      },
      (res) => {
        res.resume();
      },
    );
    req.on('timeout', () => {
      req.destroy();
    });
    req.on('error', () => {
      // Best-effort GENA initial notify; ignore unreachable subscriber callbacks
    });
    req.end(payload);
  }

  // Register HTTP/SOAP routes in an isolated Fastify plugin so XML parsing stays local to /dlna/*
  void app.register(async (dlnaScope) => {
    dlnaScope.addHttpMethod('SUBSCRIBE');
    dlnaScope.addHttpMethod('UNSUBSCRIBE');

    const parseXmlBody = (
      _req: FastifyRequest,
      body: string,
      done: (err: Error | null, value?: unknown) => void,
    ) => {
      done(null, body);
    };
    dlnaScope.addContentTypeParser(
      /^(?:text|application)\/(?:[a-z0-9.+-]*xml|plain)\b/i,
      { parseAs: 'string', bodyLimit: 1024 * 256 },
      parseXmlBody,
    );
    dlnaScope.addContentTypeParser(
      ['application/octet-stream', '*'],
      { parseAs: 'string', bodyLimit: 1024 * 256 },
      parseXmlBody,
    );

    dlnaScope.get('/dlna/icon.png', async (request, reply) => {
      assertDlnaRequestAllowed(request);
      reply.header('Content-Type', 'image/png');
      reply.header('Cache-Control', 'public, max-age=86400');
      reply.header('SERVER', DLNA_SERVER_HEADER);
      if (request.method === 'HEAD') {
        return reply.status(200).send();
      }
      return reply.status(200).send(resolveDlnaIconPngBuffer());
    });

    const handleDeviceXml = async (
      request: FastifyRequest,
      reply: FastifyReply,
    ) => {
      const settings = assertDlnaRequestAllowed(request);
      const udn = getOrCreateUdn();
      const origin = resolveRequestOrigin(request);
      const baseUrl = resolveBaseUrl(origin);

      const xml = [
        '<?xml version="1.0" encoding="utf-8"?>',
        '<root xmlns="urn:schemas-upnp-org:device-1-0" xmlns:dlna="urn:schemas-dlna-org:device-1-0">',
        '  <specVersion><major>1</major><minor>0</minor></specVersion>',
        `  <URLBase>${escapeXml(baseUrl)}/</URLBase>`,
        '  <device>',
        '    <deviceType>urn:schemas-upnp-org:device:MediaServer:1</deviceType>',
        `    <friendlyName>${escapeXml(settings.friendlyName)}</friendlyName>`,
        '    <manufacturer>Sonora</manufacturer>',
        '    <manufacturerURL>https://github.com/sonora-audio/sonora</manufacturerURL>',
        '    <modelDescription>Sonora Lossless Music &amp; Audio MediaServer</modelDescription>',
        '    <modelName>Sonora MediaServer</modelName>',
        '    <modelNumber>1.0</modelNumber>',
        `    <serialNumber>${escapeXml(udn.replace('uuid:', ''))}</serialNumber>`,
        `    <UDN>${escapeXml(udn)}</UDN>`,
        '    <dlna:X_DLNADOC>DMS-1.50</dlna:X_DLNADOC>',
        `    <presentationURL>${escapeXml(baseUrl)}/</presentationURL>`,
        '    <iconList>',
        '      <icon>',
        '        <mimetype>image/png</mimetype>',
        '        <width>192</width>',
        '        <height>192</height>',
        '        <depth>24</depth>',
        '        <url>/dlna/icon.png</url>',
        '      </icon>',
        '    </iconList>',
        '    <serviceList>',
        '      <service>',
        '        <serviceType>urn:schemas-upnp-org:service:ContentDirectory:1</serviceType>',
        '        <serviceId>urn:upnp-org:serviceId:ContentDirectory</serviceId>',
        '        <SCPDURL>/dlna/scpd/content-directory.xml</SCPDURL>',
        '        <controlURL>/dlna/control/content-directory</controlURL>',
        '        <eventSubURL>/dlna/event/content-directory</eventSubURL>',
        '      </service>',
        '      <service>',
        '        <serviceType>urn:schemas-upnp-org:service:ConnectionManager:1</serviceType>',
        '        <serviceId>urn:upnp-org:serviceId:ConnectionManager</serviceId>',
        '        <SCPDURL>/dlna/scpd/connection-manager.xml</SCPDURL>',
        '        <controlURL>/dlna/control/connection-manager</controlURL>',
        '        <eventSubURL>/dlna/event/connection-manager</eventSubURL>',
        '      </service>',
        '    </serviceList>',
        '  </device>',
        '</root>',
      ].join('\n');

      reply.header('Content-Type', 'text/xml; charset="utf-8"');
      reply.header('SERVER', DLNA_SERVER_HEADER);
      reply.header('Cache-Control', 'no-cache');
      if (request.method === 'HEAD') {
        return reply.status(200).send();
      }
      return reply.status(200).send(xml);
    };

    dlnaScope.get('/dlna/device.xml', handleDeviceXml);

    dlnaScope.get(
      '/dlna/scpd/content-directory.xml',
      async (request, reply) => {
        assertDlnaRequestAllowed(request);
        reply.header('Content-Type', 'text/xml; charset="utf-8"');
        reply.header('SERVER', DLNA_SERVER_HEADER);
        return reply.status(200).send(buildContentDirectoryScpdXml());
      },
    );

    dlnaScope.get(
      '/dlna/scpd/connection-manager.xml',
      async (request, reply) => {
        assertDlnaRequestAllowed(request);
        reply.header('Content-Type', 'text/xml; charset="utf-8"');
        reply.header('SERVER', DLNA_SERVER_HEADER);
        return reply.status(200).send(buildConnectionManagerScpdXml());
      },
    );

    const registerGenaEventRoutes = (
      service: 'content-directory' | 'connection-manager',
    ) => {
      const eventPath = `/dlna/event/${service}`;

      dlnaScope.route({
        method: 'SUBSCRIBE',
        url: eventPath,
        handler: async (request, reply) => {
          const settings = assertDlnaRequestAllowed(request);
          const nowMs = Date.now();
          pruneExpiredGenaSubscriptions(nowMs);
          reply.header('SERVER', DLNA_SERVER_HEADER);

          const rawSid = request.headers.sid;
          const sidHeader = (
            Array.isArray(rawSid) ? rawSid[0] : rawSid
          )?.trim();
          const rawNt = request.headers.nt;
          const ntHeader = (Array.isArray(rawNt) ? rawNt[0] : rawNt)?.trim();
          const callbackUrl = parseGenaCallbackUrl(request.headers.callback);
          const timeoutSec = parseGenaTimeoutSeconds(request.headers.timeout);

          // Subscription renewal (SID present without CALLBACK/NT)
          if (sidHeader) {
            if (callbackUrl || ntHeader) {
              return reply.status(400).send();
            }
            const existing = genaSubscriptions.get(sidHeader);
            if (!existing || existing.service !== service) {
              return reply.status(412).send();
            }
            existing.expiresAtMs = nowMs + timeoutSec * 1000;
            reply.header('SID', existing.sid);
            reply.header('TIMEOUT', `Second-${String(timeoutSec)}`);
            return reply.status(200).send();
          }

          // Initial subscription (requires NT: upnp:event + valid CALLBACK)
          if (
            !ntHeader ||
            ntHeader.toLowerCase() !== 'upnp:event' ||
            !callbackUrl
          ) {
            return reply.status(412).send();
          }

          const newSid = `uuid:${crypto.randomUUID()}`;
          const subscription: GenaSubscription = {
            sid: newSid,
            service,
            callbackUrl,
            expiresAtMs: nowMs + timeoutSec * 1000,
          };
          genaSubscriptions.set(newSid, subscription);
          sendInitialGenaNotify(subscription, settings.lanOnly);

          reply.header('SID', newSid);
          reply.header('TIMEOUT', `Second-${String(timeoutSec)}`);
          return reply.status(200).send();
        },
      });

      dlnaScope.route({
        method: 'UNSUBSCRIBE',
        url: eventPath,
        handler: async (request, reply) => {
          assertDlnaRequestAllowed(request);
          reply.header('SERVER', DLNA_SERVER_HEADER);
          const rawSid = request.headers.sid;
          const sidHeader = (
            Array.isArray(rawSid) ? rawSid[0] : rawSid
          )?.trim();
          if (!sidHeader) {
            return reply.status(412).send();
          }
          const existing = genaSubscriptions.get(sidHeader);
          if (existing && existing.service === service) {
            genaSubscriptions.delete(sidHeader);
          }
          return reply.status(200).send();
        },
      });
    };

    registerGenaEventRoutes('content-directory');
    registerGenaEventRoutes('connection-manager');

    dlnaScope.post(
      '/dlna/control/connection-manager',
      async (request, reply) => {
        assertDlnaRequestAllowed(request);
        const xmlBody = typeof request.body === 'string' ? request.body : '';
        const action = extractSoapAction(request.headers.soapaction, xmlBody);
        const serviceType = 'urn:schemas-upnp-org:service:ConnectionManager:1';

        reply.header('Content-Type', 'text/xml; charset="utf-8"');
        reply.header('EXT', '');
        reply.header('SERVER', DLNA_SERVER_HEADER);

        if (action === 'GetProtocolInfo') {
          return reply
            .status(200)
            .send(
              wrapSoapEnvelope(
                serviceType,
                'GetProtocolInfo',
                `      <Source>${escapeXml(PROTOCOL_INFO_SOURCE_LIST)}</Source>\n      <Sink></Sink>`,
              ),
            );
        }

        if (action === 'GetCurrentConnectionIDs') {
          return reply
            .status(200)
            .send(
              wrapSoapEnvelope(
                serviceType,
                'GetCurrentConnectionIDs',
                '      <ConnectionIDs>0</ConnectionIDs>',
              ),
            );
        }

        if (action === 'GetCurrentConnectionInfo') {
          return reply
            .status(200)
            .send(
              wrapSoapEnvelope(
                serviceType,
                'GetCurrentConnectionInfo',
                [
                  '      <RcsID>-1</RcsID>',
                  '      <AVTransportID>-1</AVTransportID>',
                  '      <ProtocolInfo></ProtocolInfo>',
                  '      <PeerConnectionManager></PeerConnectionManager>',
                  '      <PeerConnectionID>-1</PeerConnectionID>',
                  '      <Direction>Output</Direction>',
                  '      <Status>OK</Status>',
                ].join('\n'),
              ),
            );
        }

        return reply
          .status(500)
          .send(
            wrapSoapFault(
              's:Client',
              `Unsupported ConnectionManager action: ${action}`,
              401,
            ),
          );
      },
    );

    dlnaScope.post(
      '/dlna/control/content-directory',
      async (request, reply) => {
        const settings = assertDlnaRequestAllowed(request);
        const xmlBody = typeof request.body === 'string' ? request.body : '';
        const action = extractSoapAction(request.headers.soapaction, xmlBody);
        const serviceType = 'urn:schemas-upnp-org:service:ContentDirectory:1';
        const baseUrl = resolveBaseUrl(resolveRequestOrigin(request));

        reply.header('Content-Type', 'text/xml; charset="utf-8"');
        reply.header('EXT', '');
        reply.header('SERVER', DLNA_SERVER_HEADER);

        if (action === 'GetSearchCapabilities') {
          return reply
            .status(200)
            .send(
              wrapSoapEnvelope(
                serviceType,
                'GetSearchCapabilities',
                '      <SearchCaps>dc:title,upnp:artist,upnp:album,upnp:genre,res@protocolInfo</SearchCaps>',
              ),
            );
        }

        if (action === 'GetSortCapabilities') {
          return reply
            .status(200)
            .send(
              wrapSoapEnvelope(
                serviceType,
                'GetSortCapabilities',
                '      <SortCaps>dc:title,upnp:artist,upnp:album,upnp:originalTrackNumber</SortCaps>',
              ),
            );
        }

        if (action === 'GetSystemUpdateID') {
          return reply
            .status(200)
            .send(
              wrapSoapEnvelope(
                serviceType,
                'GetSystemUpdateID',
                '      <Id>1</Id>',
              ),
            );
        }

        if (action === 'Browse') {
          const rawObjectId = extractSoapTagValue(xmlBody, 'ObjectID');
          const objectId =
            rawObjectId && rawObjectId.length > 0 ? rawObjectId : '0';
          const browseFlag =
            extractSoapTagValue(xmlBody, 'BrowseFlag') ??
            'BrowseDirectChildren';
          const isMetadata = browseFlag.toLowerCase() === 'browsemetadata';
          const rawStart = Number.parseInt(
            extractSoapTagValue(xmlBody, 'StartingIndex') ?? '0',
            10,
          );
          const rawCount = Number.parseInt(
            extractSoapTagValue(xmlBody, 'RequestedCount') ?? '100',
            10,
          );
          const offset =
            Number.isFinite(rawStart) && rawStart >= 0 ? rawStart : 0;
          const requestedLimit =
            Number.isFinite(rawCount) && rawCount > 0 ? rawCount : 500;
          const limit = Math.min(500, requestedLimit);

          const runBrowse = (targetId: string): DidlBrowseResult =>
            isMetadata
              ? browseMetadata(targetId, baseUrl, settings.friendlyName)
              : browseDirectChildren(targetId, offset, limit, baseUrl);

          try {
            let result: DidlBrowseResult;
            try {
              result = runBrowse(objectId);
            } catch (primaryErr) {
              if (
                primaryErr instanceof NotFoundError &&
                objectId.includes('%')
              ) {
                let decodedId = objectId;
                try {
                  decodedId = decodeURIComponent(objectId);
                } catch {
                  decodedId = objectId;
                }
                if (decodedId !== objectId) {
                  result = runBrowse(decodedId);
                } else {
                  throw primaryErr;
                }
              } else {
                throw primaryErr;
              }
            }
            const didlXml = wrapDidlLite(result.containersXml, result.itemsXml);
            return reply
              .status(200)
              .send(
                wrapSoapEnvelope(
                  serviceType,
                  'Browse',
                  [
                    `      <Result>${escapeXmlText(didlXml)}</Result>`,
                    `      <NumberReturned>${String(result.numberReturned)}</NumberReturned>`,
                    `      <TotalMatches>${String(result.totalMatches)}</TotalMatches>`,
                    '      <UpdateID>1</UpdateID>',
                  ].join('\n'),
                ),
              );
          } catch (err) {
            if (err instanceof NotFoundError || err instanceof ForbiddenError) {
              return reply
                .status(500)
                .send(wrapSoapFault('s:Client', err.message, 701));
            }
            throw err;
          }
        }

        if (action === 'Search') {
          const rawContainerId = extractSoapTagValue(xmlBody, 'ContainerID');
          const containerId =
            rawContainerId && rawContainerId.length > 0 ? rawContainerId : '0';
          const searchCriteria =
            extractSoapTagValue(xmlBody, 'SearchCriteria') ?? '*';
          const rawStart = Number.parseInt(
            extractSoapTagValue(xmlBody, 'StartingIndex') ?? '0',
            10,
          );
          const rawCount = Number.parseInt(
            extractSoapTagValue(xmlBody, 'RequestedCount') ?? '100',
            10,
          );
          const offset =
            Number.isFinite(rawStart) && rawStart >= 0 ? rawStart : 0;
          const limit = Math.min(
            500,
            Number.isFinite(rawCount) && rawCount > 0 ? rawCount : 100,
          );

          const containerScope = resolveSearchScopeFromContainerId(containerId);
          const parsedSearch = parseSearchCriteria(searchCriteria);
          const filterOpts = {
            ...containerScope,
            ...(parsedSearch.codec !== undefined
              ? { codec: parsedSearch.codec }
              : {}),
            ...(parsedSearch.q !== undefined ? { q: parsedSearch.q } : {}),
          };

          const totalMatches = repos.catalog.countActiveTracks(filterOpts);
          const tracks = repos.catalog.listActiveTracks({
            ...filterOpts,
            sortBy: 'alphabetical',
            limit,
            offset,
          });
          const itemsXml = renderTrackItemsXml(
            tracks,
            containerId || '0',
            baseUrl,
          );
          const didlXml = wrapDidlLite([], itemsXml);

          return reply
            .status(200)
            .send(
              wrapSoapEnvelope(
                serviceType,
                'Search',
                [
                  `      <Result>${escapeXmlText(didlXml)}</Result>`,
                  `      <NumberReturned>${String(itemsXml.length)}</NumberReturned>`,
                  `      <TotalMatches>${String(totalMatches)}</TotalMatches>`,
                  '      <UpdateID>1</UpdateID>',
                ].join('\n'),
              ),
            );
        }

        return reply
          .status(500)
          .send(
            wrapSoapFault(
              's:Client',
              `Unsupported ContentDirectory action: ${action}`,
              401,
            ),
          );
      },
    );

    const handleDlnaStream = async (
      request: FastifyRequest<{
        Params: { trackIdOrFile: string };
        Querystring: { format?: string; download?: string };
      }>,
      reply: FastifyReply,
    ) => {
      assertDlnaRequestAllowed(request);
      const trackId = stripKnownExtension(
        request.params.trackIdOrFile,
        KNOWN_STREAM_EXTENSIONS,
      );
      if (!trackId) {
        throw new ValidationError('Track ID is required');
      }

      const track = repos.catalog.getActiveEnabledTrackById(trackId);
      const library = repos.libraries.getLibraryById(track.libraryId);
      const safeFilePath = verifySafeLibraryFilePath(
        track.filePath,
        library.rootPath,
      );

      const requestedFormat =
        typeof request.query?.format === 'string' && request.query.format
          ? request.query.format
          : 'raw';
      const download =
        request.query?.download === '1' || request.query?.download === 'true';

      const requestedTransferMode = String(
        request.headers['transfermode.dlna.org'] ?? '',
      ).trim();
      reply.header('SERVER', 'Sonora/1.0 UPnP/1.0 DLNADOC/1.50');
      reply.header(
        'transferMode.dlna.org',
        requestedTransferMode.toLowerCase() === 'background'
          ? 'Background'
          : 'Streaming',
      );
      if (requestedFormat !== 'raw') {
        reply.header(
          'contentFeatures.dlna.org',
          `DLNA.ORG_PN=MP3;DLNA.ORG_OP=00;DLNA.ORG_CI=1;DLNA.ORG_FLAGS=${DLNA_ORG_FLAGS}`,
        );
      } else {
        reply.header(
          'contentFeatures.dlna.org',
          resolveContentFeaturesValue(track.codec, track.container),
        );
        reply.header('Accept-Ranges', 'bytes');
      }

      return serveTrackStream({
        request,
        reply,
        track,
        safeFilePath,
        requestedFormat,
        download,
        transcodeCache,
        transcodeSemaphore,
        ffmpegBinary,
        activeLiveTranscodes,
        enrichmentManager,
      });
    };

    dlnaScope.get(
      '/dlna/stream/:trackIdOrFile',
      { exposeHeadRoute: false },
      handleDlnaStream,
    );
    dlnaScope.head('/dlna/stream/:trackIdOrFile', handleDlnaStream);

    const handleDlnaCover = async (
      request: FastifyRequest<{ Params: { entityId: string } }>,
      reply: FastifyReply,
    ) => {
      assertDlnaRequestAllowed(request);
      const entityId = stripKnownExtension(
        request.params.entityId,
        KNOWN_COVER_EXTENSIONS,
      );
      if (!entityId) {
        throw new ValidationError('Cover entity ID is required');
      }

      reply.header('SERVER', 'Sonora/1.0 UPnP/1.0 DLNADOC/1.50');
      reply.header('transferMode.dlna.org', 'Interactive');
      reply.header(
        'contentFeatures.dlna.org',
        `DLNA.ORG_PN=JPEG_MED;DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=00f00000000000000000000000000000`,
      );

      return serveCoverArtReply({
        request,
        reply,
        repos,
        coverCacheDir: config.COVER_CACHE_DIR,
        entityId,
        size: '512',
      });
    };

    dlnaScope.get(
      '/dlna/cover/:entityId',
      { exposeHeadRoute: false },
      handleDlnaCover,
    );
    dlnaScope.head('/dlna/cover/:entityId', handleDlnaCover);

    const handleDlnaRadio = async (
      request: FastifyRequest<{ Params: { stationIdOrFile: string } }>,
      reply: FastifyReply,
    ) => {
      assertDlnaRequestAllowed(request);
      const stationId = stripKnownExtension(
        request.params.stationIdOrFile,
        KNOWN_RADIO_EXTENSIONS,
      );
      if (!stationId) {
        throw new ValidationError('Radio station ID is required');
      }
      const station = repos.radioStations.getById(stationId);
      return radioRelayManager.streamRadioStation({
        request,
        reply,
        station,
        includeDlnaHeaders: true,
      });
    };

    dlnaScope.get(
      '/dlna/radio/:stationIdOrFile',
      { exposeHeadRoute: false },
      handleDlnaRadio,
    );
    dlnaScope.head('/dlna/radio/:stationIdOrFile', handleDlnaRadio);
  });

  return {
    start: startSsdp,
    stop: stopSsdp,
    isEnabled(): boolean {
      return getEffectiveSettings().enabled;
    },
    getStatus(requestOrigin?: string): DlnaStatusResponse {
      const settings = getEffectiveSettings();
      const udn = getOrCreateUdn();
      const baseUrl = resolveBaseUrl(requestOrigin);
      return {
        enabled: settings.enabled,
        lanOnly: settings.lanOnly,
        friendlyName: settings.friendlyName,
        udn,
        deviceDescriptionUrl: `${baseUrl}/dlna/device.xml`,
        ssdpActive,
        ssdpError,
        advertiseHost: settings.advertiseHost,
        codecSummaries: repos.catalog.listCodecSummaries(),
      };
    },
    async updateSettings(
      input: UpdateDlnaSettingsRequest,
      actorUserId?: string | null,
    ): Promise<DlnaStatusResponse> {
      const actor = actorUserId ?? null;
      if (input.enabled !== undefined) {
        repos.settings.setSetting(SETTING_DLNA_ENABLED, input.enabled, actor);
      }
      if (input.lanOnly !== undefined) {
        repos.settings.setSetting(SETTING_DLNA_LAN_ONLY, input.lanOnly, actor);
      }
      if (input.friendlyName !== undefined) {
        repos.settings.setSetting(
          SETTING_DLNA_FRIENDLY_NAME,
          input.friendlyName.trim(),
          actor,
        );
      }
      if (input.advertiseHost !== undefined) {
        repos.settings.setSetting(
          SETTING_DLNA_ADVERTISE_HOST,
          input.advertiseHost.trim(),
          actor,
        );
      }

      if (getEffectiveSettings().enabled) {
        await startSsdp();
      } else {
        await stopSsdp();
      }

      return this.getStatus();
    },
  };
}
