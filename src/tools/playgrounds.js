import { text, field, files, number, choice, toggle, tool, download, pretty, requireFile, lines } from './schema.js';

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

function sanitizeIdentifier(name, fallback) {
  const cleaned = String(name || '').replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_]/g, '_').replace(/^(\d)/, '_$1');
  return cleaned && !/^_+$/.test(cleaned) ? cleaned : fallback;
}
const sqlCell = value => value === null || value === undefined ? '' : String(value);
tools['sql-playground'] = tool('Run SQL over uploaded CSV and JSON files in a local in-memory database.', [files('.csv,.tsv,.json,.jsonl', true, 'Data files (CSV or JSON arrays)'), text('query', 'SQL query', 'SELECT * FROM data LIMIT 5')], async ({ files: chosen, query }) => {
  if (!chosen?.length) throw new Error('Choose a data file to continue.');
  const items = chosen;
  const [{ default: initSqlJs }, { default: wasmUrl }, papaModule] = await Promise.all([import('sql.js'), import('sql.js/dist/sql-wasm.wasm?url'), import('papaparse')]);
  const Papa = papaModule.default || papaModule;
  const SQL = await initSqlJs({ locateFile: () => wasmUrl });
  const db = new SQL.Database();
  try {
    const tableNames = [];
    for (const [index, file] of items.entries()) {
      const source = await file.text();
      let headers, rows;
      if (/\.jsonl?$/i.test(file.name)) {
        const records = source.split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line));
        const list = Array.isArray(records) ? records : [records];
        headers = [];
        for (const record of list) for (const key of Object.keys(record)) if (!headers.includes(key)) headers.push(key);
        rows = list.map(record => headers.map(header => record[header] ?? ''));
      } else {
        const parsed = Papa.parse(source, { header: false, skipEmptyLines: 'greedy' });
        headers = parsed.data[0] || [];
        rows = parsed.data.slice(1);
      }
      if (!headers.length) throw new Error(`"${file.name}" has no header row or records.`);
      const numericColumns = new Set(headers.map((_, column) => column).filter(column => {
        const values = rows.map(row => row[column]).filter(value => value !== '' && value !== undefined && value !== null);
        return values.length > 0 && values.every(value => Number.isFinite(Number(value)));
      }));
      const tableName = sanitizeIdentifier(file.name, 'data' + (index ? index : ''));
      const definitions = headers.map((header, column) => `"${sanitizeIdentifier(header, 'col' + (column + 1)).replaceAll('"', '""')}" ${numericColumns.has(column) ? 'REAL' : 'TEXT'}`).join(', ');
      db.run(`CREATE TABLE "${tableName}" (${definitions})`);
      const placeholders = headers.map(() => '?').join(', ');
      const statement = db.prepare(`INSERT INTO "${tableName}" VALUES (${placeholders})`);
      for (const row of rows) {
        statement.run(headers.map((_, column) => {
          const value = row[column] ?? '';
          return numericColumns.has(column) && value !== '' ? Number(value) : String(value);
        }));
      }
      statement.free();
      tableNames.push(tableName);
    }
    try { db.run('CREATE VIEW IF NOT EXISTS data AS SELECT * FROM "' + tableNames[0] + '"'); } catch { /* A file may already create a table named data. */ }
    let results;
    try { results = db.exec(query); } catch (error) { throw new Error('SQL error: ' + error.message); }
    const first = results[0];
    const rows = (first?.values || []).map(row => row.map(sqlCell));
    const csv = first ? Papa.unparse([first.columns, ...rows]) : '';
    const allText = results.map(result => result.columns.join('\t') + '\n' + result.values.map(row => row.map(sqlCell).join('\t')).join('\n')).join('\n\n');
    return { stats: { Tables: tableNames.join(', '), 'Result rows': rows.length }, table: first ? { headers: first.columns, rows } : undefined, text: first && !rows.length ? '(query returned no rows)' : allText || 'Statement executed.', files: first && rows.length ? [download('query-result.csv', csv, 'text/csv')] : [] };
  } finally { db.close(); }
});
tools['duckdb-explorer'] = tool('Query CSV, TSV, JSON and Parquet files with DuckDB SQL in a local WASM engine. Each file becomes a view named after it; the first file is also aliased as data.', [files('.csv,.tsv,.json,.jsonl,.ndjson,.parquet,.pq', true, 'Data files (CSV, TSV, JSON or Parquet)'), text('query', 'SQL query', 'SELECT * FROM data LIMIT 100')], async ({ files: chosen, query }, { signal, progress }) => {
  if (!chosen?.length) throw new Error('Choose a data file to continue.');
  const [{ AsyncDuckDB, ConsoleLogger, selectBundle, createWorker }, { default: wasmUrl }, { default: workerUrl }, { default: ehWasmUrl }, { default: ehWorkerUrl }] = await Promise.all([
    import('@duckdb/duckdb-wasm'),
    import('@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url'),
    import('@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url'),
    import('@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url'),
    import('@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url'),
  ]);
  if (signal?.aborted) throw new Error('Cancelled.');
  progress?.('Loading the DuckDB engine…');
  const bundle = await selectBundle({
    mvp: { mainModule: new URL(wasmUrl, location.href).href, mainWorker: new URL(workerUrl, location.href).href },
    eh: { mainModule: new URL(ehWasmUrl, location.href).href, mainWorker: new URL(ehWorkerUrl, location.href).href },
  });
  const worker = await createWorker(bundle.mainWorker);
  const db = new AsyncDuckDB(new ConsoleLogger(), worker);
  try {
    await db.instantiate(bundle.mainModule);
    if (signal?.aborted) throw new Error('Cancelled.');
    await db.open({});
    const conn = await db.connect();
    try {
      const tableNames = [];
      const usedNames = new Set();
      for (const file of chosen) {
        const baseName = sanitizeIdentifier(file.name, 'data');
        let name = baseName;
        let suffix = 2;
        while (usedNames.has(name)) name = baseName + '_' + suffix++;
        usedNames.add(name);
        await db.registerFileBuffer(file.name, new Uint8Array(await file.arrayBuffer()));
        const escaped = file.name.replaceAll("'", "''");
        const reader = /\.parquet$|\.pq$/i.test(file.name) ? `read_parquet('${escaped}')`
          : /\.jsonl?$|\.ndjson$/i.test(file.name) ? `read_json_auto('${escaped}')`
          : `read_csv_auto('${escaped}')`;
        try { await conn.query(`CREATE OR REPLACE VIEW "${name}" AS SELECT * FROM ${reader}`); }
        catch (error) { throw new Error(`DuckDB could not read ${file.name} (${reader}): ` + error.message); }
        tableNames.push(name);
      }
      if (tableNames[0] !== 'data') {
        try { await conn.query(`CREATE OR REPLACE VIEW data AS SELECT * FROM "${tableNames[0]}"`); } catch { /* keep the per-file view only */ }
      }
      progress?.('Running query…');
      let table;
      try { table = await conn.query(query.trim() || 'SELECT * FROM data LIMIT 100'); }
      catch (error) { throw new Error('DuckDB error: ' + error.message); }
      if (signal?.aborted) throw new Error('Cancelled.');
      const columns = table.schema.fields.map(field => field.name);
      const cell = value => value === null || value === undefined ? '' : typeof value === 'bigint' ? value.toString() : value instanceof Date ? value.toISOString() : value instanceof Uint8Array ? '0x' + [...value].map(byte => byte.toString(16).padStart(2, '0')).join('') : typeof value === 'object' ? JSON.stringify(value) : String(value);
      const rows = table.toArray().map(row => columns.map(column => cell(row[column])));
      const escapeCsv = value => /[",\n]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;
      const csv = [columns, ...rows].map(row => row.map(escapeCsv).join(',')).join('\n') + '\n';
      return { stats: { Engine: 'DuckDB (WASM)', Tables: tableNames.join(', '), 'Result rows': rows.length, Columns: columns.length }, table: columns.length ? { headers: columns, rows } : undefined, text: columns.length ? undefined : 'Statement executed with no result columns.', files: columns.length && rows.length ? [download('duckdb-result.csv', csv, 'text/csv')] : [] };
    } finally { await conn.close().catch(() => {}); }
  } finally { worker.terminate(); }
});
const sampleOpenApi = JSON.stringify({ openapi: '3.0.3', info: { title: 'Items API', version: '1.2.0' }, servers: [{ url: 'http://127.0.0.1:8080' }], paths: {
  '/items': { get: { summary: 'List items', operationId: 'listItems', responses: { 200: { description: 'OK' } } }, post: { summary: 'Create an item', operationId: 'createItem', requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } } } }, responses: { 201: { description: 'Created' } } } },
  '/items/{id}': { get: { summary: 'Get one item', operationId: 'getItem', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }], responses: { 200: { description: 'OK' } } } },
} }, null, 2);
function openApiEndpoints(spec) {
  const endpoints = [];
  for (const [path, item] of Object.entries(spec.paths || {})) {
    for (const method of ['get', 'post', 'put', 'patch', 'delete', 'head', 'options']) {
      const operation = item?.[method];
      if (operation) endpoints.push({ method: method.toUpperCase(), path, summary: operation.summary || '', operationId: operation.operationId || '', parameters: operation.parameters || [], hasBody: Boolean(operation.requestBody) });
    }
  }
  return endpoints;
}
function curlFor(endpoint, baseUrl) {
  const base = (baseUrl || 'http://127.0.0.1:8080').replace(/\/$/, '');
  const path = endpoint.path.replace(/\{(\w+)\}/g, '<$1>');
  const parts = [`curl -X ${endpoint.method}`, `"${base}${path}"`];
  if (endpoint.hasBody) parts.push(`-H "Content-Type: application/json"`, `-d '{"example": true}'`);
  return parts.join(' \\\n  ');
}
tools['openapi-explorer'] = tool('Explore an OpenAPI document as endpoint tables, docs, cURL snippets, or a Postman collection.', [text('input', 'OpenAPI JSON or YAML', sampleOpenApi), files('.json,.yaml,.yml', false, 'Open OpenAPI file'), choice('mode', 'Output', ['Endpoints table', 'Markdown docs', 'cURL snippets', 'Postman collection'])], async ({ input, mode, files: chosen }) => {
  const file = chosen?.[0];
  const source = file ? await file.text() : input;
  let spec;
  try { spec = JSON.parse(source); } catch {
    const yaml = await import('yaml');
    try { spec = yaml.parse(source, { maxAliasCount: 100 }); } catch (error) { throw new Error('Could not parse the OpenAPI document: ' + error.message); }
  }
  if (!spec || typeof spec !== 'object' || !spec.paths) throw new Error('This does not look like an OpenAPI document (no paths object).');
  const endpoints = openApiEndpoints(spec);
  const baseUrl = spec.servers?.[0]?.url || '';
  const rows = endpoints.map(endpoint => [endpoint.method, endpoint.path, endpoint.summary, endpoint.operationId || '—']);
  if (mode === 'Endpoints table') {
    return { stats: { Title: spec.info?.title || '—', Version: spec.info?.version || '—', Endpoints: endpoints.length }, table: { headers: ['Method', 'Path', 'Summary', 'Operation ID'], rows } };
  }
  if (mode === 'Markdown docs') {
    const doc = `# ${spec.info?.title || 'API'}${spec.info?.version ? ' ' + spec.info.version : ''}\n\n` + endpoints.map(endpoint => `## ${endpoint.method} ${endpoint.path}\n\n${endpoint.summary || '_No summary._'}${endpoint.parameters.length ? '\n\nParameters: ' + endpoint.parameters.map(param => '`' + param.name + '` (' + (param.in || 'query') + (param.required ? ', required' : '') + ')').join(', ') : ''}\n`).join('\n');
    return { text: doc, files: [download('api-docs.md', doc, 'text/markdown')], stats: { Endpoints: endpoints.length } };
  }
  if (mode === 'cURL snippets') {
    const text = endpoints.slice(0, 25).map(endpoint => `# ${endpoint.summary || endpoint.operationId || endpoint.path}\n${curlFor(endpoint, baseUrl)}\n`).join('\n');
    return { text, files: [download('requests.sh', '#!/bin/sh\n# Generated from the OpenAPI document. Replace <placeholders>.\n' + text, 'text/plain')], stats: { Endpoints: endpoints.length } };
  }
  const collection = {
    info: { name: spec.info?.title || 'API', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
    item: endpoints.map(endpoint => ({
      name: endpoint.summary || endpoint.operationId || endpoint.path,
      request: {
        method: endpoint.method,
        header: endpoint.hasBody ? [{ key: 'Content-Type', value: 'application/json' }] : [],
        ...(endpoint.hasBody ? { body: { mode: 'raw', raw: JSON.stringify({ example: true }, null, 2) } } : {}),
        url: { raw: (baseUrl.replace(/\/$/, '') + endpoint.path), host: baseUrl ? [baseUrl.replace(/^https?:\/\//, '').split('/')[0]] : ['localhost'], path: endpoint.path.split('/').filter(Boolean) },
      },
    })),
  };
  const out = pretty(collection);
  return { text: out, files: [download('collection.postman_collection.json', out, 'application/json')], stats: { Endpoints: endpoints.length } };
});
const rasterizeSvg = async (svgText, width = 1400) => {
  const { default: purifier } = await import('dompurify');
  const clean = purifier.sanitize(svgText, { USE_PROFILES: { svg: true, svgFilters: true } });
  const url = URL.createObjectURL(new Blob([clean], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = reject; image.src = url; });
    const scale = width / (image.naturalWidth || width);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = Math.max(1, Math.round((image.naturalHeight || 600) * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    return { clean, canvas, blob };
  } finally { URL.revokeObjectURL(url); }
};
tools['mermaid-studio'] = tool('Render a Mermaid diagram to SVG, preview it, and optionally download a PNG.', [text('input', 'Mermaid diagram', 'flowchart LR\n  A[Files] --> B{Valid?}\n  B -->|yes| C[Process]\n  B -->|no| D[Report error]'), choice('output', 'Output', ['SVG preview', 'PNG download'])], async ({ input, output }) => {
  const { default: mermaid } = await import('mermaid');
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'default' });
  let rendered;
  try {
    rendered = await mermaid.render('localkit-' + Math.random().toString(36).slice(2), input);
  } catch (error) { throw new Error('Mermaid render error: ' + error.message); }
  if (output === 'PNG download') {
    const { canvas, blob, clean } = await rasterizeSvg(rendered.svg);
    return { canvas, html: clean, files: [download('diagram.png', blob, 'image/png'), download('diagram.svg', clean, 'image/svg+xml')] };
  }
  const { default: purifier } = await import('dompurify');
  const clean = purifier.sanitize(rendered.svg, { USE_PROFILES: { svg: true, svgFilters: true } });
  return { html: clean, files: [download('diagram.svg', clean, 'image/svg+xml')] };
});
tools['dot-diagram'] = tool('Render a Graphviz DOT graph to SVG, preview it, and optionally download a PNG.', [text('input', 'DOT graph', 'digraph G {\n  rankdir=LR;\n  "files" -> "validate" -> "process";\n  "validate" -> "report" [label="errors"];\n}'), choice('output', 'Output', ['SVG preview', 'PNG download'])], async ({ input, output }) => {
  const { instance } = await import('@viz-js/viz');
  const viz = await instance();
  let element;
  try { element = viz.renderSVGElement(input); } catch (error) { throw new Error('DOT render error: ' + error.message); }
  const svgText = new XMLSerializer().serializeToString(element);
  if (output === 'PNG download') {
    const { canvas, blob, clean } = await rasterizeSvg(svgText);
    return { canvas, html: clean, files: [download('graph.png', blob, 'image/png'), download('graph.svg', clean, 'image/svg+xml')] };
  }
  const { default: purifier } = await import('dompurify');
  const clean = purifier.sanitize(svgText, { USE_PROFILES: { svg: true, svgFilters: true } });
  return { html: clean, files: [download('graph.svg', clean, 'image/svg+xml')] };
});
