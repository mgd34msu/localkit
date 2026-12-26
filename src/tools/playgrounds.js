import { text, field, files, choice, tool, download, pretty, asSecret } from './schema.js';
import { needFiles, ofEngine, workerProblem } from '../shared/loading.js';
import { workerJob } from '../shared/worker-job.js';
import { tableText } from '../shared/tables.js';
import { addressHasLogin, requestHasLogin, textHasLogin } from '../shared/logins.js';

// These parts load with the first run that uses them, because every page loads this file.
let createLines;
const needConsoleText = async () => { ({ createLines } = await import('../shared/console-text.js')); };

export const tools = {};
const cssSource = 'body { font-family: system-ui; padding: 2rem; }\nh1 { color: #416c20; }';
tools['javascript-playground'] = tool('Run JavaScript in a separate offline engine and see its console output. Promises, await and timers work. Web pages, network and files are out of reach.', [text('input', 'JavaScript', 'const values = [2, 3, 5];\nconsole.log(values.map(x => x ** 2));')], async ({ input }, { signal } = {}) => {
  await needConsoleText();
  const worker = new Worker(new URL('./script-worker.js', import.meta.url), { type: 'module' });
  // The worker ends the script by itself when its time is over. Where the engine is inside a slow function and cannot,
  // it is ended here, with the lines that it sent until then.
  const lines = createLines();
  let timer = null, some = false;
  const onPart = (part, stop) => {
    if (part.lines) { some = part.some; for (const line of part.lines) lines.add(line); return; }
    clearTimeout(timer);
    if (part.left === null) return;
    // A message that waits on a busy page gets another moment to arrive.
    timer = setTimeout(() => { timer = setTimeout(() => stop({ logs: [...lines.list(), ...some ? ['… the lines printed last may be missing …'] : []], error: part.late }), 500); }, part.left + 1000);
  };
  const { logs, value, error, note } = await workerJob(worker, { code: input }, { signal, raw: true, onPart, seconds: 45, late: 'The script did not end and was stopped.', name: 'The JavaScript runtime' }).finally(() => clearTimeout(timer));
  if (error) throw Object.assign(new Error(error), { printed: logs.join('\n') });
  return { text: logs.concat(value === undefined ? [] : ['→ ' + value]).join('\n'), note };
}, { action: 'Run JavaScript' });
for (const [id, snippet, description] of [
  ['html-playground', '<h1>Hello from LocalKit</h1>\n<p id="message">Edit this preview.</p>', 'Try out a web page. HTML, CSS and JavaScript run as in a browser, in a separate frame without network access. Console output appears below the page.'],
  ['css-playground', '<h1>LocalKit</h1>\n<p>Preview styles on this sample markup.</p>', 'Preview HTML and CSS in a separate frame without network access.'],
]) {
  tools[id] = tool(description, [text('html', 'HTML', snippet), text('css', 'CSS', cssSource), ...(id === 'html-playground' ? [text('script', 'JavaScript (optional)', '', 'document.querySelector("#message").textContent = "New text";')] : [])], async (values, { signal, stage } = {}) => {
    const { previewPages, runPreview } = await import('../shared/live-preview.js');
    const { page, file } = await previewPages(values);
    const { element, lines, follow } = await runPreview(page, { signal, stage });
    return {
      preview: element, ...(lines.length ? { text: lines.join('\n') } : {}), files: [download('preview.html', file, 'text/html')],
      follow: change => follow(printed => change(printed.join('\n'))),
    };
  }, { action: 'Run preview' });
}

tools['http-client'] = tool('Send a request to a LAN or loopback IP address and inspect its response.', [
  field('url', 'LAN URL', typeof location === 'undefined' ? 'http://127.0.0.1:8080/' : location.origin + '/', 'text', { secretWhen: addressHasLogin }),
  choice('method', 'Method', ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']),
  asSecret(text('headers', 'Headers (one per line)')), { ...text('body', 'Request body'), secretWhen: textHasLogin },
], (values, { signal, progress }) => new Promise((resolve, reject) => {
  const worker = new Worker('/lan-request.js');
  const unsent = values.body && ['GET', 'HEAD'].includes(values.method) && `Browsers cannot send a body with ${values.method}, so it was left out. Choose POST or another method to send it.`;
  const timeout = setTimeout(() => end(new Error('The LAN request timed out.')), 12000);
  const abort = () => end(new Error('The request was cancelled.'));
  function end(error, data) {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
    worker.terminate();
    if (error) { reject(error); return; }
    resolve({ stats: { Status: `${data.status} ${data.statusText}`, URL: data.url }, table: { headers: ['Header', 'Value'], rows: data.headers }, text: data.body, notes: [unsent, data.truncated && 'Response output was limited to the first 1 MB.'].filter(Boolean), secret: requestHasLogin(data) });
  }
  signal.addEventListener('abort', abort, { once: true });
  worker.onerror = event => end(workerProblem(event, 'The part that sends requests'));
  worker.onmessage = ({ data }) => end(data.error && new Error(data.error), data);
  progress('Contacting the LAN address…');
  worker.postMessage(values);
}), { action: 'Send request' });

const lateQuery = 'The query was still running after 2 minutes and was stopped. Look for a WITH RECURSIVE without a limit or a join without a condition.';
tools['sql-playground'] = tool('Run SQL over uploaded CSV and JSON files in a local in-memory SQLite database. Each file becomes a table named after it, and the first one is also called data.', [files('.csv,.tsv,.json,.jsonl', true, 'Data files (CSV or JSON arrays)'), text('query', 'SQL query', 'SELECT * FROM data LIMIT 5')], async ({ files: chosen, query }, { signal } = {}) => {
  if (!chosen?.length) throw new Error('Choose a data file to continue.');
  const { default: wasmUrl } = await ofEngine('SQLite', import('sql.js/dist/sql-wasm.wasm?url'));
  await needFiles('SQLite', [wasmUrl]);
  const worker = new Worker(new URL('./sql-worker.js', import.meta.url), { type: 'module' });
  // The worker gets copies of the files, which know nothing about them.
  const { chosenEncoding, noteReading } = await import('../shared/decode.js');
  const { names, results, notes, csv, error, readings } = await workerJob(worker, { files: [...chosen], encodings: chosen.map(chosenEncoding), query, wasmUrl: new URL(wasmUrl, location.href).href }, { signal, seconds: 120, late: lateQuery, name: 'The SQL engine', raw: true });
  readings?.forEach((reading, i) => { if (reading) noteReading(chosen[i], reading); });
  if (error) throw new Error(error);
  const [first] = results;
  // A long result is only shown as a table. The next tool of a chain gets all of it either way.
  const all = first?.rows.length > 2000 && results.length === 1 ? undefined : results.map(result => tableText(result.columns, result.rows)).join('\n\n') || 'Statement executed.';
  return {
    stats: { Tables: names.join(', '), 'Result rows': first?.rows.length || 0 }, table: first && { headers: first.columns, rows: first.rows },
    text: first && !first.rows.length ? '(query returned no rows)' : all, files: csv ? [download('query-result.csv', csv, 'text/csv')] : [], notes,
  };
});
tools['duckdb-explorer'] = tool('Query CSV, TSV, JSON and Parquet files with DuckDB SQL in a local WASM engine. Each file becomes a table named after it, and the first one is also called data.', [files('.csv,.tsv,.json,.jsonl,.ndjson,.parquet,.pq', true, 'Data files (CSV, TSV, JSON or Parquet)'), text('query', 'SQL query', 'SELECT * FROM data LIMIT 100')], async ({ files: chosen, query }, { signal, progress } = {}) => {
  if (!chosen?.length) throw new Error('Choose a data file to continue.');
  progress?.('Loading the DuckDB engine…');
  const [{ cellText, duckProblem, loadFiles, withDuckDB }, { default: Papa }] = await Promise.all([import('../shared/duck-tables.js'), import('papaparse')]);
  const limit = 1000000;
  const { names, notes, results } = await withDuckDB(async engine => {
    const loaded = await loadFiles(engine, [...chosen]);
    progress?.('Running query…');
    try { return { ...loaded, ...await engine.read(query.trim() || 'SELECT * FROM data LIMIT 100', limit) }; }
    catch (error) { throw new Error('DuckDB error: ' + duckProblem(error.message)); }
  }, { signal, seconds: 600, late: 'The query was still running after 10 minutes and was stopped.' });
  const tables = results.map(({ headers, rows }) => ({ headers, rows: rows.map(row => row.map(cellText)) })), { headers, rows: cells } = tables[0] || { headers: [], rows: [] };
  if (results.some(({ more }) => more)) notes.push('Only the first 1,000,000 rows of the result were read. Add LIMIT to the query to choose others.');
  if (tables.length > 1) notes.push(`The query gave ${tables.length} results. The table and the file hold the first one, and the text holds all of them.`);
  return {
    stats: { Engine: 'DuckDB (WASM)', Tables: names.join(', '), 'Result rows': cells.length, Columns: headers.length },
    table: headers.length ? { headers, rows: cells } : undefined, text: tables.length > 1 ? tables.map(({ headers, rows }) => tableText(headers, rows)).join('\n\n') : headers.length ? undefined : 'Statement executed with no result columns.',
    files: cells.length ? [download('duckdb-result.csv', Papa.unparse([headers, ...cells], { newline: '\n' }) + '\n', 'text/csv')] : [], notes,
  };
});
const sampleOpenApi = JSON.stringify({ openapi: '3.0.3', info: { title: 'Items API', version: '1.2.0' }, servers: [{ url: 'http://127.0.0.1:8080' }], paths: {
  '/items': { get: { summary: 'List items', operationId: 'listItems', responses: { 200: { description: 'OK' } } }, post: { summary: 'Create an item', operationId: 'createItem', requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } } } }, responses: { 201: { description: 'Created' } } } },
  '/items/{id}': { get: { summary: 'Get one item', operationId: 'getItem', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }], responses: { 200: { description: 'OK' } } } },
} }, null, 2);
tools['openapi-explorer'] = tool('Explore an OpenAPI document as endpoint tables, docs, cURL snippets, or a Postman collection.', [text('input', 'OpenAPI JSON or YAML', sampleOpenApi), files('.json,.yaml,.yml', false, 'Open OpenAPI file'), choice('mode', 'Output', ['Endpoints table', 'Markdown docs', 'cURL snippets', 'Postman collection'])], async ({ input, mode, files: chosen }) => {
  const file = chosen?.[0];
  const [{ curlCommands, openApiEndpoints, postmanBody, postmanUrl }, { encodingNote, readFileText }] = await Promise.all([import('../shared/openapi.js'), import('../shared/decode.js')]);
  const read = file && await readFileText(file), source = read ? read.text : input;
  const { parseJSON, parseYAML, valueText } = await import('../shared/numbers.js');
  const { repeatedNote } = await import('../shared/repeated-keys.js');
  let spec, repeated = '';
  try { spec = parseJSON(source); repeated = repeatedNote(source); } catch {
    try { spec = await parseYAML(source, { maxAliasCount: 100 }); } catch (error) { throw new Error('Could not parse the OpenAPI document: ' + error.message); }
  }
  if (!spec || typeof spec !== 'object' || !spec.paths || typeof spec.paths !== 'object') throw new Error('This does not look like an OpenAPI document (no paths object).');
  const { endpoints, notes: found } = openApiEndpoints(spec), notes = [read && encodingNote(read), repeated, ...found].filter(Boolean), title = valueText(spec.info?.title || ''), version = valueText(spec.info?.version || '');
  const rows = endpoints.map(endpoint => [endpoint.method, endpoint.path, endpoint.summary, endpoint.operationId || '—']);
  if (mode === 'Endpoints table') {
    return { stats: { Title: title || '—', Version: version || '—', Endpoints: endpoints.length }, notes, table: { headers: ['Method', 'Path', 'Summary', 'Operation ID'], rows } };
  }
  if (mode === 'Markdown docs') {
    const doc = `# ${title || 'API'}${version ? ' ' + version : ''}\n\n` + endpoints.map(endpoint => `## ${endpoint.method} ${endpoint.path}\n\n${endpoint.summary || '_No summary._'}${endpoint.parameters.length ? '\n\nParameters: ' + endpoint.parameters.map(param => '`' + param.name + '` (' + param.in + (param.required ? ', required' : '') + ')').join(', ') : ''}\n`).join('\n');
    return { text: doc, files: [download('api-docs.md', doc, 'text/markdown')], stats: { Endpoints: endpoints.length }, notes };
  }
  const secret = endpoints.some(({ url }) => addressHasLogin(url));
  if (mode === 'cURL snippets') {
    const text = curlCommands(endpoints);
    return { text, secret, files: [download('requests.sh', '#!/bin/sh\n# Generated from the OpenAPI document. Replace <placeholders>.\n' + text, 'text/plain')], stats: { Endpoints: endpoints.length }, notes };
  }
  const collection = {
    info: { name: title || 'API', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
    item: endpoints.map(endpoint => ({
      name: endpoint.summary || endpoint.operationId || endpoint.path,
      request: {
        method: endpoint.method,
        ...postmanBody(endpoint),
        url: postmanUrl(endpoint.url, endpoint.parameters),
      },
    })),
  };
  const out = pretty(collection);
  return { text: out, secret, files: [download('collection.postman_collection.json', out, 'application/json')], stats: { Endpoints: endpoints.length }, notes };
});
// Shows a drawing and offers it as an SVG file, and as a PNG on request.
async function drawingResult(markup, { name, output, sheet, finish }) {
  const { cleanDrawing, drawingPicture } = await import('../shared/diagram.js');
  const clean = await cleanDrawing(markup, { sheet, finish }), svg = download(name + '.svg', clean, 'image/svg+xml');
  if (output !== 'PNG download') return { html: clean, files: [svg] };
  const { canvas, blob } = await drawingPicture(clean, { sheet });
  return { canvas, html: clean, files: [download(name + '.png', blob, 'image/png'), svg] };
}
tools['mermaid-studio'] = tool('Draw flowcharts, sequence, Gantt and other diagrams from Mermaid code and save them as SVG or PNG.', [text('input', 'Mermaid diagram', 'flowchart LR\n  A[Files] --> B{Valid?}\n  B -->|yes| C[Process]\n  B -->|no| D[Report error]'), choice('output', 'Output', ['SVG preview', 'PNG download'])], async ({ input, output }) => {
  const [{ default: mermaid }, { finishMermaid, leanDiagram, plainBrackets }] = await Promise.all([import('mermaid'), import('../shared/diagram.js')]);
  // HTML labels are not part of SVG files and get lost in them. "secure" keeps settings inside a diagram from turning them on again.
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'default', htmlLabels: false, flowchart: { htmlLabels: false }, secure: ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'suppressErrorRendering', 'maxEdges', 'htmlLabels'] });
  const id = 'localkit-' + Math.random().toString(36).slice(2);
  const lean = leanDiagram(input), { source, restore } = plainBrackets(lean.source);
  let rendered;
  try { rendered = await mermaid.render(id, source); } catch (error) { throw new Error('Mermaid render error: ' + restore(lean.restore(error))); }
  finally { document.getElementById('d' + id)?.remove(); }
  const { background = '#ffffff', textColor } = mermaid.mermaidAPI.getConfig().themeVariables || {};
  const result = await drawingResult(rendered.svg, { name: 'diagram', output, sheet: background, finish: root => finishMermaid(root, textColor, restore) });
  return /\$\$|\bfa[bklrs]?:fa-/.test(input) ? { ...result, note: 'Formulas between $$ and icons such as fa:fa-car need parts that SVG files cannot hold, so they are shown as typed.' } : result;
});
tools['dot-diagram'] = tool('Render a Graphviz DOT graph to SVG, preview it, and optionally download a PNG.', [text('input', 'DOT graph', 'digraph G {\n  rankdir=LR;\n  "files" -> "validate" -> "process";\n  "validate" -> "report" [label="errors"];\n}'), choice('output', 'Output', ['SVG preview', 'PNG download'])], async ({ input, output }) => {
  const { instance } = await import('@viz-js/viz');
  const viz = await instance();
  let element;
  try { element = viz.renderSVGElement(input); } catch (error) { throw new Error('DOT render error: ' + error.message); }
  return drawingResult(new XMLSerializer().serializeToString(element), { name: 'graph', output });
});
