export type SingleFlightResult<T> =
  { started: true; value: T } | { started: false };

/**
 * Runs at most one task at a time. Unlike React state (e.g. a mutation's isPending),
 * the lock is taken synchronously, so two events fired in the same tick cannot both start.
 */
export function createSingleFlight() {
  let running = false;

  return {
    isRunning: () => running,
    async run<T>(task: () => Promise<T>): Promise<SingleFlightResult<T>> {
      if (running) return { started: false };
      running = true;
      try {
        return { started: true, value: await task() };
      } finally {
        running = false;
      }
    },
  };
}
