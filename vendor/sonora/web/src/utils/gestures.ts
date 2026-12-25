/**
 * Shared mobile touch gesture primitives for Sonora PWA:
 * axis locking, elastic damping, edge-swipe detection, flick threshold, and safe haptics.
 */

export type SwipeAxis = 'horizontal' | 'vertical';
export type EdgeSwipeDirection = 'back' | 'forward';

export function triggerHapticFeedback(durationMs = 10): void {
  try {
    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.vibrate === 'function'
    ) {
      navigator.vibrate(durationMs);
    }
  } catch {
    // Ignore unsupported or restricted vibration environments
  }
}

/**
 * Locks a touch gesture to either horizontal or vertical movement once the user
 * moves past `thresholdPx`, preventing accidental horizontal triggers during vertical scrolls.
 */
export function resolveSwipeAxis(
  dx: number,
  dy: number,
  thresholdPx = 10,
): SwipeAxis | null {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX < thresholdPx && absY < thresholdPx) {
    return null;
  }
  if (absY >= absX) {
    return 'vertical';
  }
  return absX > absY * 1.35 ? 'horizontal' : null;
}

/**
 * Detects whether a touch began near the left or right viewport edge for native
 * iOS-style back/forward navigation swipes.
 */
export function resolveEdgeSwipeDirection(
  startX: number,
  viewportWidth: number,
  edgeThresholdPx = 28,
): EdgeSwipeDirection | null {
  if (!Number.isFinite(startX) || !Number.isFinite(viewportWidth)) {
    return null;
  }
  if (startX <= edgeThresholdPx) {
    return 'back';
  }
  if (
    viewportWidth > edgeThresholdPx * 4 &&
    startX >= viewportWidth - edgeThresholdPx
  ) {
    return 'forward';
  }
  return null;
}

/**
 * Applies smooth elastic clamping for drag-to-dismiss and swipe-reveal animations.
 */
export function clampElasticOffset(
  rawPx: number,
  maxPx: number,
  damping = 0.85,
): number {
  const scaled = rawPx * damping;
  return Math.max(-maxPx, Math.min(maxPx, scaled));
}

/**
 * Returns true if either the travel distance exceeded `distanceThresholdPx` or
 * a fast flick exceeded `velocityThresholdPxPerMs` with at least 24px of movement.
 */
export function shouldTriggerSwipe(
  offsetPx: number,
  elapsedMs: number,
  distanceThresholdPx: number,
  velocityThresholdPxPerMs = 0.45,
): boolean {
  const absOffset = Math.abs(offsetPx);
  if (absOffset >= distanceThresholdPx) {
    return true;
  }
  if (absOffset >= 24 && elapsedMs > 0) {
    const velocity = absOffset / elapsedMs;
    return velocity >= velocityThresholdPxPerMs;
  }
  return false;
}
