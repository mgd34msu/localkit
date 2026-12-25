// One piece of work in a worker of its own, which ends with the answer, an error, the time limit or the abort signal.
import { workerProblem } from './loading.js';

/**
 * Sends `message` to the worker and resolves with its first answer. { error } in the answer rejects unless `raw` is set.
 * `name` says what the worker is, for the message that it could not be loaded or started.
 * What the worker sends as { part } along the way goes to onPart(part, stop). stop(answer) ends the worker with that answer.
 */
export function workerJob(worker, message, { signal, seconds, late, name, raw = false, onPart } = {}) {
  return new Promise((resolve, reject) => {
    const timer = seconds ? setTimeout(() => done(new Error(late)), seconds * 1000) : null;
    const abort = () => done(new Error('Stopped.'));
    function done(error, answer) {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      worker.terminate();
      if (error) reject(error); else resolve(answer);
    }
    signal?.addEventListener('abort', abort, { once: true });
    worker.onmessage = ({ data }) => data.part ? onPart?.(data.part, answer => done(null, answer)) : done(!raw && data.error ? new Error(data.error) : null, data);
    worker.onerror = event => { event.preventDefault?.(); done(workerProblem(event, name)); };
    // It throws when the message holds something that cannot be copied.
    try { worker.postMessage(message); } catch (error) { done(error); return; }
    if (signal?.aborted) abort();
  });
}
