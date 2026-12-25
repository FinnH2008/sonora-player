const LOSSY_FORMATS = new Set(['aac', 'mp3', 'opus']);

/** Verlangt einen Titel, den die WebView nicht öffnen kann, umgewandelt. */
export function playable(url: string): string {
  const [route = '', query] = url.split('?');
  const params = new URLSearchParams(query);
  if (LOSSY_FORMATS.has(params.get('format') ?? '')) return url;
  params.set('format', 'mp3');
  params.set('maxBitrate', '320');
  return `${route}?${params.toString()}`;
}
