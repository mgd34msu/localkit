// Requests to addresses outside LocalKit. The page policy lets the page itself contact only its own
// server, so these run in the worker public/lan-request.js, which the server sends with its own policy.
import { workerProblem } from './loading.js';

// The version keeps a copy that an older service worker stored from answering.
const WORKER = '/lan-request.js?v=2';

function ask(jobs, seconds, { signal, onAnswer } = {}) {
  return new Promise((resolve, reject) => {
    const answers = new Array(jobs.length);
    let open = jobs.length;
    const worker = new Worker(WORKER);
    const end = error => {
      signal?.removeEventListener('abort', cancel);
      worker.terminate();
      if (error) reject(error); else resolve(answers);
    };
    const cancel = () => end(new DOMException('The request was cancelled.', 'AbortError'));
    worker.onerror = event => end(workerProblem(event, 'The part that sends requests'));
    worker.onmessage = ({ data }) => { answers[data.id] = data; onAnswer?.(data); if (!--open) end(); };
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
    else jobs.forEach((job, id) => worker.postMessage({ ...job, id, seconds }));
  });
}

// Says why the browser cannot check an address, or returns an empty string. `pageProtocol` is
// location.protocol: from an HTTPS page, browsers block http:// addresses of other machines.
export function addressProblem(address, pageProtocol = 'http:') {
  let url;
  try { url = new URL(address); } catch { return 'Not a full address with http:// or https://'; }
  if (!['http:', 'https:'].includes(url.protocol)) return 'Not a full address with http:// or https://';
  if (url.username || url.password) return 'Not checked: remove the user name and password from the address';
  const ownMachine = /^(127\.\d+\.\d+\.\d+|\[::1\]|(.+\.)?localhost)$/.test(url.hostname);
  if (pageProtocol === 'https:' && url.protocol === 'http:' && !ownMachine) return 'Not checked: this page uses HTTPS, and browsers block http:// addresses from it';
  return '';
}

// Checks many addresses at the same time, but at most six of one server. Each answer has `problem` (see above), `reached`,
// `status` (null when the browser hides it) and `ms`. onAnswer(answer, index) gets each one as it arrives.
export async function checkAddresses(addresses, { seconds = 8, signal, onAnswer } = {}) {
  const answers = addresses.map(address => ({ problem: addressProblem(address, location.protocol), reached: false, status: null, ms: 0 }));
  const usable = addresses.map((_, i) => i).filter(i => !answers[i].problem);
  answers.forEach((answer, i) => { if (answer.problem) onAnswer?.(answer, i); });
  if (usable.length) await ask(usable.map(i => ({ kind: 'check', url: addresses[i] })), seconds, {
    signal,
    onAnswer({ id, reached, status, ms }) {
      const i = usable[id];
      Object.assign(answers[i], { reached, status, ms });
      onAnswer?.(answers[i], i);
    },
  });
  return answers;
}

// Asks GitHub for the newest LocalKit release: { reached, status, tag, url }.
export async function latestRelease({ seconds = 15 } = {}) {
  const [answer] = await ask([{ kind: 'release' }], seconds);
  return answer;
}

// True when version `next` ("1.2.0" or "v1.2.0") is newer than `current`.
export function isNewer(next, current) {
  const parts = value => String(value).replace(/^v/i, '').split(/[-+]/)[0].split('.').map(part => Number.parseInt(part, 10) || 0);
  const [a, b] = [parts(next), parts(current)];
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  return false;
}
