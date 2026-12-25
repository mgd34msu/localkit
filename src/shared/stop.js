// Ending work that the user has stopped.

export class Stopped extends Error { constructor() { super('Stopped.'); } }

// For work in steps, such as one file after the other: call this before each of them.
export function checkStop(signal) { if (signal?.aborted) throw new Stopped(); }

// The result of `work`, a promise. When `signal` is aborted before that, it fails with Stopped at once and no longer
// waits for the work, which many tools and engines cannot interrupt.
export function untilStopped(work, signal) {
  if (!signal) return Promise.resolve(work);
  return new Promise((resolve, reject) => {
    const stop = () => reject(new Stopped());
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) stop();
    Promise.resolve(work).then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}
