// Long work on the page in short turns, so that the page can respond in between. No page access, so Node can test it.

// Waits until the page has handled what is waiting. Timers would wait a second each in a tab in the background.
export const nextTurn = () => new Promise(resolve => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => { port1.close(); resolve(); };
  port2.postMessage(null);
});
// Works off a function* and returns its value. After `length` milliseconds the page gets a turn at the next yield.
export async function inTurns(steps, { length = 40, signal } = {}) {
  for (let from = performance.now(); ;) {
    const { done, value } = steps.next();
    if (done) return value;
    if (performance.now() - from < length) continue;
    await nextTurn();
    signal?.throwIfAborted();
    from = performance.now();
  }
}
