import { isStandalone } from './app-features.js';

/** Ersetzt `utils/server-origin`: Unter 127.0.0.1 findet kein anderes Gerät dieses Handy. */
export function serverOrigin(): string {
  return isStandalone() ? '' : window.location.origin;
}
