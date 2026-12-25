/**
 * Waagerechte Reihen mit gedrückter Maustaste ziehen. Auf Touch-Geräten macht
 * das der Browser, eine Maus mit einfachem Rad kommt sonst nicht durch sie
 * hindurch. Gilt für jede Reihe der App, ohne dass sie etwas dafür tun muss.
 */

const DRAG_FROM_PX = 6;
const FRICTION = 0.94;
const STOP_BELOW = 0.02;

/** Ab wann aus einem Klick ein Ziehen zur Seite wird. */
export function isRowDrag(dx: number, dy: number): boolean {
  return Math.abs(dx) >= DRAG_FROM_PX && Math.abs(dx) > Math.abs(dy);
}

/** Geschwindigkeit nach einer Frame-Dauer Ausrollen, 0 sobald es steht. */
export function coast(speed: number, frameMs: number): number {
  const next = speed * FRICTION ** (frameMs / 16.7);
  return Math.abs(next) < STOP_BELOW ? 0 : next;
}

function findRow(start: Element): HTMLElement | null {
  for (
    let node: Element | null = start;
    node && node !== document.body;
    node = node.parentElement
  ) {
    if (node.matches('input, textarea, select, [data-no-drag-scroll]')) {
      return null;
    }
    if (
      node instanceof HTMLElement &&
      node.scrollWidth > node.clientWidth + 1 &&
      /auto|scroll/.test(getComputedStyle(node).overflowX)
    ) {
      return node;
    }
  }
  return null;
}

/** Einmal für die ganze App einschalten; gibt das Aufräumen zurück. */
export function installDragScroll(): () => void {
  let row: HTMLElement | null = null;
  let isDragging = false;
  let from = { x: 0, y: 0, left: 0 };
  let last = { x: 0, at: 0 };
  let speed = 0;
  let frame = 0;
  let rolling: HTMLElement | null = null;

  const settle = () => {
    cancelAnimationFrame(frame);
    if (rolling) rolling.style.scrollSnapType = '';
    rolling = null;
  };
  const roll = (el: HTMLElement) => {
    let before = performance.now();
    const step = (now: number) => {
      const passed = Math.min(50, now - before);
      before = now;
      speed = coast(speed, passed);
      const left = el.scrollLeft;
      el.scrollLeft -= speed * passed;
      if (speed === 0 || el.scrollLeft === left) settle();
      else frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };

  const onDown = (event: PointerEvent) => {
    settle();
    isDragging = false;
    row = null;
    if (event.pointerType !== 'mouse' || event.button !== 0) return;
    if (!(event.target instanceof Element)) return;
    row = findRow(event.target);
    if (!row) return;
    from = { x: event.clientX, y: event.clientY, left: row.scrollLeft };
    last = { x: event.clientX, at: event.timeStamp };
    speed = 0;
  };
  const onMove = (event: PointerEvent) => {
    if (!row) return;
    const dx = event.clientX - from.x;
    if (!isDragging) {
      if (!isRowDrag(dx, event.clientY - from.y)) return;
      isDragging = true;
      rolling = row;
      row.style.scrollSnapType = 'none';
      document.documentElement.style.cursor = 'grabbing';
      window.getSelection()?.removeAllRanges();
    }
    row.scrollLeft = from.left - dx;
    const passed = event.timeStamp - last.at;
    if (passed > 0) {
      speed = speed * 0.4 + ((event.clientX - last.x) / passed) * 0.6;
      last = { x: event.clientX, at: event.timeStamp };
    }
  };
  const onUp = (event: PointerEvent) => {
    const el = row;
    row = null;
    document.documentElement.style.cursor = '';
    if (!el || !isDragging) return;
    const isCalm = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches;
    if (isCalm || event.timeStamp - last.at > 80) settle();
    else roll(el);
    // Der Klick folgt sofort; danach darf wieder alles angetippt werden.
    setTimeout(() => {
      isDragging = false;
    }, 0);
  };
  const onClick = (event: MouseEvent) => {
    if (!isDragging) return;
    event.preventDefault();
    event.stopPropagation();
  };
  // Cover und Links bleiben, wo sie sind, statt an der Maus zu hängen.
  const onDragStart = (event: DragEvent) => {
    if (event.target instanceof Element) event.preventDefault();
  };
  const onSelect = (event: Event) => {
    if (isDragging) event.preventDefault();
  };

  document.addEventListener('pointerdown', onDown, true);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  document.addEventListener('click', onClick, true);
  document.addEventListener('dragstart', onDragStart);
  document.addEventListener('selectstart', onSelect);
  return () => {
    settle();
    document.removeEventListener('pointerdown', onDown, true);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('dragstart', onDragStart);
    document.removeEventListener('selectstart', onSelect);
  };
}
