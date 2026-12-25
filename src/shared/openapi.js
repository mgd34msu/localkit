// Reads the endpoints of an OpenAPI 3 or Swagger 2 document and writes them as curl commands. No page access.
import { valueText } from './numbers.js';
import { shellSingle } from './quote.js';

const methods = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace', 'query'];
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
/** The address that stands in when the document names no host. */
export const placeholderHost = 'http://127.0.0.1:8080';

// Follows references such as #/components/parameters/limit. A reference that leads nowhere gives { missing: reference }.
function follow(spec, value) {
  const seen = new Set();
  while (isObject(value) && typeof value.$ref === 'string') {
    const reference = value.$ref;
    if (seen.has(reference) || !/^#(?:\/|$)/.test(reference)) return { missing: reference };
    seen.add(reference);
    value = reference.slice(2).split('/').reduce((from, part) => {
      let key = part;
      try { key = decodeURIComponent(part); } catch { /* A plain percent sign. */ }
      key = key.replace(/~1/g, '/').replace(/~0/g, '~');
      return from !== null && typeof from === 'object' && Object.hasOwn(from, key) ? from[key] : undefined;
    }, spec);
    if (value === undefined) return { missing: reference };
  }
  return value;
}
// The first server address with its variables filled in and a host in front.
function serverAddress(servers, notes) {
  const server = Array.isArray(servers) ? servers.find(isObject) : undefined;
  if (typeof server?.url !== 'string') return '';
  const url = server.url.trim().replace(/\{([^}]+)\}/g, (_, name) => valueText(server.variables?.[name]?.default ?? `<${name}>`));
  if (/^[\w+.<>-]+:\/\//.test(url)) return url.replace(/\/+$/, '');
  notes.add(`The server address "${url}" has no host. ${placeholderHost} stands in for it.`);
  if (url.startsWith('//')) return 'http:' + url.replace(/\/+$/, '');
  const parts = [];
  for (const part of url.split('/')) if (part === '..') parts.pop(); else if (part && part !== '.') parts.push(part);
  return [placeholderHost, ...parts].join('/');
}
function swaggerAddress({ host, basePath, schemes }) {
  if (!host && !basePath) return '';
  const scheme = !Array.isArray(schemes) || !schemes.length ? 'http' : schemes.includes('https') ? 'https' : schemes[0];
  return (host ? `${scheme}://${host}` : placeholderHost) + `/${basePath || ''}`.replace(/\/{2,}/g, '/').replace(/\/$/, '');
}
/**
 * Returns { endpoints: [{ method, path, url, summary, operationId, parameters: [{ name, in, required }], hasBody }], notes }.
 * Parameters of a path count for all its operations, unless an operation has its own of that name and place.
 */
export function openApiEndpoints(spec) {
  const endpoints = [], notes = new Set(), missing = new Set(), text = value => value === undefined || value === null ? '' : valueText(value);
  const shared = spec.swagger ? swaggerAddress(spec) : serverAddress(spec.servers, notes);
  const parametersOf = list => (Array.isArray(list) ? list : []).flatMap(entry => {
    const found = follow(spec, entry);
    if (isObject(found) && found.missing) {
      missing.add(found.missing);
      return [{ name: found.missing.split(/[/#]/).filter(Boolean).at(-1) || found.missing, in: 'not found: ' + found.missing }];
    }
    return isObject(found) && found.name !== undefined ? [{ name: text(found.name), in: text(found.in) || 'query', required: Boolean(found.required) }] : [];
  });
  for (const [path, entry] of Object.entries(spec.paths)) {
    const item = follow(spec, entry);
    if (!isObject(item)) continue;
    if (item.missing) { missing.add(item.missing); continue; }
    for (const method of methods) {
      const operation = follow(spec, item[method]);
      if (!isObject(operation) || operation.missing) continue;
      const parameters = new Map();
      for (const parameter of [...parametersOf(item.parameters), ...parametersOf(operation.parameters)]) parameters.set(parameter.in + ' ' + parameter.name, parameter);
      const base = serverAddress(operation.servers, notes) || serverAddress(item.servers, notes) || shared || placeholderHost;
      endpoints.push({
        method: method.toUpperCase(), path, url: base + (path.startsWith('/') ? '' : '/') + path,
        summary: text(operation.summary), operationId: text(operation.operationId), parameters: [...parameters.values()],
        hasBody: Boolean(operation.requestBody) || [...parameters.values()].some(parameter => ['body', 'formData'].includes(parameter.in)),
      });
    }
  }
  if (missing.size) notes.add(`Some references point outside of this document or to nothing: ${[...missing].slice(0, 10).join(', ')}${missing.size > 10 ? ' and others' : ''}.`);
  return { endpoints, notes: [...notes] };
}
/** The curl command for an endpoint. {id} in the address becomes <id>. */
export function curlFor({ method, url, hasBody }) {
  const address = url.replace(/\{([^}]+)\}/g, (_, name) => `<${name.trim()}>`).replace(/[\s\x00-\x1f\x7f]/g, encodeURIComponent);
  // With -X HEAD curl would wait for a body that never comes. Without --globoff it gives [ ] { } a meaning of their own.
  const parts = [`curl${/[[\]{}]/.test(address) ? ' --globoff' : ''} ${method === 'HEAD' ? '--head' : '-X ' + method}`, shellSingle(address)];
  if (hasBody) parts.push('-H "Content-Type: application/json"', `-d '{"example": true}'`);
  return parts.join(' \\\n  ');
}
/** All endpoints as commands, each below a comment of one line. */
export const curlCommands = endpoints => endpoints.map(endpoint => `# ${(endpoint.summary || endpoint.operationId || endpoint.path).replace(/[\s\x00-\x1f\x7f-\x9f]+/g, ' ').trim()}\n${curlFor(endpoint)}\n`).join('\n');
/** An address in the parts that Postman reads. */
export function postmanUrl(url) {
  const [, protocol = 'http', host = '', port, path = ''] = /^(?:([^:/]+):\/\/)?([^/]*?)(?::(\d+))?(\/.*)?$/s.exec(url) || [];
  return { raw: url, protocol, host: [host], ...(port ? { port } : {}), path: path.split('/').filter(Boolean) };
}
