export const SUBSONIC_API_VERSION = '1.16.1' as const;
export const SUBSONIC_XML_NAMESPACE = 'http://subsonic.org/restapi' as const;

export type SubsonicFormat = 'xml' | 'json' | 'jsonp';

export type SubsonicErrorCode = 0 | 10 | 20 | 30 | 40 | 41 | 50 | 60 | 70;

export class SubsonicProtocolError extends Error {
  public readonly subsonicCode: SubsonicErrorCode;

  public constructor(subsonicCode: SubsonicErrorCode, message: string) {
    super(message);
    this.name = 'SubsonicProtocolError';
    this.subsonicCode = subsonicCode;
  }
}

/**
 * Decodes an OpenSubsonic password parameter (`p`).
 * Supports plain text or `enc:<hex>` UTF-8 hex-encoded passwords.
 */
export function decodeSubsonicPassword(raw: string): string {
  if (!raw.startsWith('enc:')) {
    return raw;
  }
  const hexPayload = raw.slice('enc:'.length).trim();
  if (hexPayload.length === 0) {
    return '';
  }
  if (hexPayload.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hexPayload)) {
    throw new SubsonicProtocolError(
      40,
      'Malformed hex-encoded password parameter (enc:...)',
    );
  }
  return Buffer.from(hexPayload, 'hex').toString('utf8');
}

export function normalizeSubsonicFormat(raw?: string): SubsonicFormat {
  const cleaned = raw?.trim().toLowerCase();
  if (cleaned === 'json') return 'json';
  if (cleaned === 'jsonp') return 'jsonp';
  return 'xml';
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

type PrimitiveValue = string | number | boolean;

function isPrimitive(val: unknown): val is PrimitiveValue {
  return (
    typeof val === 'string' ||
    typeof val === 'number' ||
    typeof val === 'boolean'
  );
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function renderXmlElement(tagName: string, node: unknown): string {
  if (node === null || node === undefined) {
    return '';
  }

  if (isPrimitive(node)) {
    return `<${tagName}>${escapeXml(String(node))}</${tagName}>`;
  }

  if (Array.isArray(node)) {
    return node.map((item) => renderXmlElement(tagName, item)).join('');
  }

  if (!isPlainRecord(node)) {
    return '';
  }

  const attributes: string[] = [];
  const children: string[] = [];
  let textContent = '';

  for (const [key, value] of Object.entries(node)) {
    if (value === undefined || value === null) {
      continue;
    }
    if (key === '_value' && isPrimitive(value)) {
      textContent = escapeXml(String(value));
      continue;
    }
    if (isPrimitive(value)) {
      attributes.push(`${key}="${escapeXml(String(value))}"`);
    } else if (Array.isArray(value)) {
      for (const item of value) {
        const rendered = renderXmlElement(key, item);
        if (rendered) {
          children.push(rendered);
        }
      }
    } else if (isPlainRecord(value)) {
      const rendered = renderXmlElement(key, value);
      if (rendered) {
        children.push(rendered);
      }
    }
  }

  const attrPart = attributes.length > 0 ? ` ${attributes.join(' ')}` : '';
  const inner = `${textContent}${children.join('')}`;
  if (inner.length === 0) {
    return `<${tagName}${attrPart}/>`;
  }
  return `<${tagName}${attrPart}>${inner}</${tagName}>`;
}

export interface SubsonicEnvelopeOptions {
  format: SubsonicFormat;
  callback?: string | undefined;
  serverName?: string | undefined;
  serverVersion?: string | undefined;
}

export interface SerializedSubsonicPayload {
  contentType: string;
  body: string;
}

export function serializeSubsonicResponse(
  bodyFields: Record<string, unknown>,
  options: SubsonicEnvelopeOptions,
): SerializedSubsonicPayload {
  const serverName = (options.serverName ?? 'sonora').toLowerCase();
  const serverVersion = options.serverVersion ?? '1.2.0';

  const rootObject: Record<string, unknown> = {
    status: 'ok',
    version: SUBSONIC_API_VERSION,
    type: serverName,
    serverVersion,
    openSubsonic: true,
    ...bodyFields,
  };

  if (options.format === 'json' || options.format === 'jsonp') {
    const jsonEnvelope = JSON.stringify({
      'subsonic-response': rootObject,
    });

    if (options.format === 'jsonp') {
      const safeCallback =
        options.callback && /^[a-zA-Z0-9_$.]+$/.test(options.callback)
          ? options.callback
          : 'callback';
      return {
        contentType: 'application/javascript; charset=utf-8',
        body: `${safeCallback}(${jsonEnvelope});`,
      };
    }

    return {
      contentType: 'application/json; charset=utf-8',
      body: jsonEnvelope,
    };
  }

  const xmlRoot: Record<string, unknown> = {
    xmlns: SUBSONIC_XML_NAMESPACE,
    ...rootObject,
  };
  const xmlElement = renderXmlElement('subsonic-response', xmlRoot);
  return {
    contentType: 'application/xml; charset=utf-8',
    body: `<?xml version="1.0" encoding="UTF-8"?>\n${xmlElement}`,
  };
}

export function serializeSubsonicError(
  code: SubsonicErrorCode,
  message: string,
  options: SubsonicEnvelopeOptions,
): SerializedSubsonicPayload {
  const serverName = (options.serverName ?? 'sonora').toLowerCase();
  const serverVersion = options.serverVersion ?? '1.2.0';

  const rootObject: Record<string, unknown> = {
    status: 'failed',
    version: SUBSONIC_API_VERSION,
    type: serverName,
    serverVersion,
    openSubsonic: true,
    error: {
      code,
      message,
    },
  };

  if (options.format === 'json' || options.format === 'jsonp') {
    const jsonEnvelope = JSON.stringify({
      'subsonic-response': rootObject,
    });

    if (options.format === 'jsonp') {
      const safeCallback =
        options.callback && /^[a-zA-Z0-9_$.]+$/.test(options.callback)
          ? options.callback
          : 'callback';
      return {
        contentType: 'application/javascript; charset=utf-8',
        body: `${safeCallback}(${jsonEnvelope});`,
      };
    }

    return {
      contentType: 'application/json; charset=utf-8',
      body: jsonEnvelope,
    };
  }

  const xmlRoot: Record<string, unknown> = {
    xmlns: SUBSONIC_XML_NAMESPACE,
    ...rootObject,
  };
  const xmlElement = renderXmlElement('subsonic-response', xmlRoot);
  return {
    contentType: 'application/xml; charset=utf-8',
    body: `<?xml version="1.0" encoding="UTF-8"?>\n${xmlElement}`,
  };
}
