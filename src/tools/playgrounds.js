import { text, field, choice, tool, download } from './schema.js';

export const tools = {};
const cssSource = 'body { font-family: system-ui; padding: 2rem; }\nh1 { color: #416c20; }';
function javascriptRun(input) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./script-worker.js', import.meta.url), { type: 'module' });
    const timer = setTimeout(() => done(new Error('The JavaScript runner timed out.')), 5000);
    function done(error, result) {
      clearTimeout(timer); worker.terminate();
      if (error) reject(error);
      else resolve(result);
    }
    worker.onmessage = ({ data }) => done(data.error && new Error(data.error), data.result);
    worker.onerror = () => done(new Error('The JavaScript runtime could not start.'));
    worker.postMessage(input);
  });
}
tools['javascript-playground'] = tool('Evaluate JavaScript in an isolated offline runtime and capture console output.', [text('input', 'JavaScript', 'const values = [2, 3, 5];\nconsole.log(values.map(x => x ** 2));')], async ({ input }) => {
  const result = await javascriptRun({ code: input });
  return result.logs.concat(result.value === undefined ? [] : ['→ ' + result.value]).join('\n');
}, { action: 'Run JavaScript' });
for (const [id, snippet] of [['html-playground', '<h1>Hello from LocalKit</h1>\n<p id="message">Edit this preview.</p>'], ['css-playground', '<h1>LocalKit</h1>\n<p>Preview styles on this sample markup.</p>']]) {
  tools[id] = tool('Preview HTML and CSS in a network-isolated frame.', [text('html', 'HTML', snippet), text('css', 'CSS', cssSource), ...(id === 'html-playground' ? [text('script', 'JavaScript (optional)', '', 'document.querySelector("#message").textContent = "New text";')] : [])], async ({ html, css, script }) => {
    const { default: purifier } = await import('dompurify');
    const cleaned = purifier.sanitize(html, { FORBID_TAGS: ['style', 'script', 'form', 'iframe', 'object', 'base', 'meta', 'link'], FORBID_ATTR: ['href', 'src', 'srcset', 'action', 'formaction', 'ping'] });
    const parsed = new DOMParser().parseFromString(cleaned, 'text/html');
    let logs = [];
    if (script?.trim()) {
      const snapshot = [...parsed.body.querySelectorAll('*')].slice(0, 500);
      const nodes = snapshot.map(element => ({ tagName: element.tagName, id: element.id, className: element.className, textContent: element.textContent }));
      const result = await javascriptRun({ code: script, nodes });
      logs = result.logs;
      result.nodes?.forEach((entry, index) => {
        const node = snapshot[index];
        if (!node || !entry) return;
        if (entry.id !== nodes[index].id) node.id = String(entry.id);
        if (entry.className !== nodes[index].className) node.className = String(entry.className);
        if (entry.textContent !== nodes[index].textContent) node.textContent = String(entry.textContent);
      });
    }
    const safeStyle = css.replace(/<\/?style\b[^>]*>/gi, '').replace(/@import\b[^;]*;/gi, '').replace(/url\([^)]*\)/gi, 'none');
    const preview = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><style>${safeStyle}</style>${parsed.body.innerHTML}`;
    return { preview, ...(logs.length ? { text: logs.join('\n') } : {}), files: [download('preview.html', preview, 'text/html')] };
  }, { action: 'Run preview' });
}

tools['http-client'] = tool('Send a request to a LAN or loopback IP address and inspect its response.', [
  field('url', 'LAN URL', typeof location === 'undefined' ? 'http://127.0.0.1:8080/' : location.origin + '/'),
  choice('method', 'Method', ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']),
  text('headers', 'Headers (one per line)'), text('body', 'Request body'),
], (values, { signal, progress }) => new Promise((resolve, reject) => {
  const worker = new Worker('/lan-request.js');
  const timeout = setTimeout(() => end(new Error('The LAN request timed out.')), 12000);
  const abort = () => end(new Error('The request was cancelled.'));
  function end(error, data) {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
    worker.terminate();
    if (error) { reject(error); return; }
    resolve({ stats: { Status: `${data.status} ${data.statusText}`, URL: data.url }, table: { headers: ['Header', 'Value'], rows: data.headers }, text: data.body, ...(data.truncated ? { note: 'Response output was limited to the first 1 MB.' } : {}) });
  }
  signal.addEventListener('abort', abort, { once: true });
  worker.onerror = () => end(new Error('The LAN request worker could not start.'));
  worker.onmessage = ({ data }) => end(data.error && new Error(data.error), data);
  progress('Contacting the LAN address…');
  worker.postMessage(values);
}), { action: 'Send request' });
