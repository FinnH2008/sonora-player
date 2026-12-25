/**
 * Farbflut beim Filterwechsel: Vom angetippten Filter breitet sich seine
 * Farbe als kurzer Lichtkreis aus, während sich Cover und Hintergrund
 * verwandeln. Er bleibt in der Nähe: Eine Welle über den ganzen Bildschirm
 * sah aus, als würde die Seite neu geladen. Entfällt bei „Bewegung reduzieren“.
 */
const REACH_PX = 190;

export function launchWorldFlood(source: Element, tint: string): void {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (typeof document.body.animate !== 'function') return;
  const rect = source.getBoundingClientRect();
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  const wave = document.createElement('div');
  wave.setAttribute('aria-hidden', 'true');
  Object.assign(wave.style, {
    position: 'fixed',
    left: `${String(x - REACH_PX)}px`,
    top: `${String(y - REACH_PX)}px`,
    width: `${String(REACH_PX * 2)}px`,
    height: `${String(REACH_PX * 2)}px`,
    borderRadius: '50%',
    pointerEvents: 'none',
    zIndex: '72',
    mixBlendMode: 'screen',
    background: `radial-gradient(circle, transparent 48%, ${tint} 66%, transparent 71%)`,
  });
  document.body.append(wave);
  const flood = wave.animate(
    [
      { transform: 'scale(0.04)', opacity: 0.6 },
      { transform: 'scale(1.35)', opacity: 0 },
    ],
    { duration: 620, easing: 'cubic-bezier(.2,.7,.25,1)' },
  );
  const remove = () => {
    wave.remove();
  };
  flood.addEventListener('finish', remove);
  flood.addEventListener('cancel', remove);
}
