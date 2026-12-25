export interface LatestValueSender<T> {
  push(value: T): void;
}

/**
 * Sends only the newest value while a request is in flight. Keyboard or wheel
 * volume steps therefore never get lost or pile up on slow LAN devices.
 */
export function createLatestValueSender<T>(
  /** `hasNewer()` tells whether a newer value is waiting, so stale replies can be ignored. */
  send: (value: T, hasNewer: () => boolean) => Promise<unknown>,
  onError: (err: unknown) => void,
): LatestValueSender<T> {
  let inFlight = false;
  let pending: { value: T } | null = null;

  const run = (value: T): void => {
    inFlight = true;
    send(value, () => pending !== null)
      .catch(onError)
      .finally(() => {
        inFlight = false;
        if (pending) {
          const next = pending.value;
          pending = null;
          run(next);
        }
      });
  };

  return {
    push(value) {
      if (inFlight) {
        pending = { value };
        return;
      }
      run(value);
    },
  };
}
