// Reads the endpoints of an OpenAPI 3 or Swagger 2 document and writes them as curl commands. No page access.
import { parseJSON, stringifyJSON, valueText } from './numbers.js';
import { curlStart, shellSingle } from './quote.js';

const methods = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace', 'query'];
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
/** The address that stands in when the document names no host. */
const placeholderHost = 'http://127.0.0.1:8080';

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
  const url = server.url.trim().replace(/\{(?<!\{[^}]*?\{)([^}]+)\}/g, (_, name) => valueText(server.variables?.[name]?.default ?? `<${name}>`));
  if (/^[\w+.<>-]+:\/\//.test(url)) return url.replace(/(?<!\/)\/+$/, '');
  notes.add(`The server address "${url}" has no host. ${placeholderHost} stands in for it.`);
  if (url.startsWith('//')) return 'http:' + url.replace(/(?<!\/)\/+$/, '');
  const parts = [];
  for (const part of url.split('/')) if (part === '..') parts.pop(); else if (part && part !== '.') parts.push(part);
  return [placeholderHost, ...parts].join('/');
}
function swaggerAddress({ host, basePath, schemes }) {
  if (!host && !basePath) return '';
  const scheme = !Array.isArray(schemes) || !schemes.length ? 'http' : schemes.includes('https') ? 'https' : schemes[0];
  return (host ? `${scheme}://${host}` : placeholderHost) + `/${basePath || ''}`.replace(/\/{2,}/g, '/').replace(/\/$/, '');
}
const isJSON = type => /[/+]json\s*(?:;|$)/i.test(type), isForm = type => /^(?:multipart\/form-data|application\/x-www-form-urlencoded)\b/i.test(type);
// Of the types that an operation takes, the one to show: JSON, a form, or whatever comes first.
const mainType = types => types.find(isJSON) ?? types.find(isForm) ?? types.find(type => !type.includes('*')) ?? 'application/json';
// The value that a media type, a schema or a Swagger 2 parameter gives as an example, or undefined. Schemas without one are
// filled in from their properties, with <name> for text.
function exampleOf(spec, media) {
  if (!isObject(media)) return undefined;
  if (media.example !== undefined) return media.example;
  for (const entry of Object.values(isObject(media.examples) ? media.examples : {})) {
    const { value } = follow(spec, entry) ?? {};
    if (value !== undefined) return value;
  }
  let left = 300;
  const read = (reference, name, above) => {
    const schema = follow(spec, reference);
    if (!isObject(schema) || schema.missing || above.includes(schema) || left-- <= 0) return undefined;
    const given = [schema.example, schema['x-example'], Array.isArray(schema.examples) ? schema.examples[0] : undefined, schema.const, schema.default, Array.isArray(schema.enum) ? schema.enum[0] : undefined].find(value => value !== undefined);
    if (given !== undefined) return given;
    const inside = [...above, schema], parts = [schema.allOf, [[schema.oneOf, schema.anyOf].find(Array.isArray)?.[0]]].flatMap(list => Array.isArray(list) ? list : []).filter(isObject);
    const [type = isObject(schema.properties) ? 'object' : schema.items ? 'array' : undefined] = [schema.type].flat().filter(value => value !== 'null');
    if (type === 'array') { const item = read(schema.items, name, inside); return item === undefined ? [] : [item]; }
    if (type === 'object' || type === undefined && parts.length) {
      const values = parts.map(part => read(part, name, inside)).filter(value => value !== undefined);
      if (values.length && !values.every(isObject)) return values[0];
      const own = Object.entries(isObject(schema.properties) ? schema.properties : {}).filter(([, property]) => !follow(spec, property)?.readOnly).map(([key, property]) => [key, read(property, key, inside)]).filter(([, value]) => value !== undefined);
      const all = Object.assign(Object.create(null), ...values);
      for (const [key, value] of own) all[key] = value;
      return own.length || values.length ? all : undefined;
    }
    return { string: `<${name}>`, integer: 0, number: 0, boolean: true }[type];
  };
  return read(media.schema, 'value', []);
}
/**
 * Returns { endpoints: [{ method, path, url, summary, operationId, parameters: [{ name, in, required }], hasBody, body }], notes }.
 * `body` is { type, fields: [{ name, file }], example } with the content type of the request, the fields when it is a form,
 * and otherwise the example of the document, if there is one.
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
    return isObject(found) && found.name !== undefined ? [{ name: text(found.name), in: text(found.in) || 'query', required: Boolean(found.required), ...(found.type === 'file' ? { file: true } : {}), ...(found.in === 'body' ? { example: exampleOf(spec, { example: found['x-example'], schema: found.schema }) } : {}) }] : [];
  });
  const isFile = ({ format, contentMediaType, contentEncoding } = {}) => format === 'binary' || contentMediaType !== undefined && contentEncoding === undefined && !isJSON(contentMediaType);
  // The request body of OpenAPI 3.
  const bodyOf = value => {
    const content = follow(spec, value)?.content, type = mainType(isObject(content) ? Object.keys(content) : []);
    const properties = isForm(type) && follow(spec, content[type]?.schema)?.properties;
    return { type, ...(content && !isForm(type) ? { example: exampleOf(spec, follow(spec, content[type])) } : {}), fields: Object.entries(isObject(properties) ? properties : {}).map(([name, property]) => {
      const schema = follow(spec, property), item = schema?.type === 'array' ? follow(spec, schema.items) : schema;
      return { name, file: isObject(item) && isFile(item) };
    }) };
  };
  // Swagger 2 lists the fields of a form among the parameters.
  const swaggerBody = (parameters, consumes) => {
    const fields = parameters.filter(parameter => parameter.in === 'formData').map(({ name, file = false }) => ({ name, file })), types = Array.isArray(consumes) ? consumes.map(text) : [];
    if (!fields.length) return { type: mainType(types), fields, example: parameters.find(parameter => parameter.in === 'body')?.example };
    return { type: fields.some(({ file }) => file) ? 'multipart/form-data' : types.find(isForm) ?? 'application/x-www-form-urlencoded', fields };
  };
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
      const all = [...parameters.values()], hasBody = Boolean(operation.requestBody) || all.some(parameter => ['body', 'formData'].includes(parameter.in));
      endpoints.push({
        method: method.toUpperCase(), path, url: base + (path.startsWith('/') ? '' : '/') + path,
        summary: text(operation.summary), operationId: text(operation.operationId), parameters: all,
        hasBody, body: !hasBody ? null : operation.requestBody ? bodyOf(operation.requestBody) : swaggerBody(all, operation.consumes ?? spec.consumes),
      });
    }
  }
  if (missing.size) notes.add(`Some references point outside of this document or to nothing: ${[...missing].slice(0, 10).join(', ')}${missing.size > 10 ? ' and others' : ''}.`);
  return { endpoints, notes: [...notes] };
}
// The parameters to send. The header of the content type is left to the body.
const sent = ({ parameters = [], body }, place) => parameters.filter(({ name, in: found }) => found === place && !(place === 'header' && body && /^content-type$/i.test(name)));
const placeholder = ({ name }) => `<${name.trim()}>`;
const cookies = list => list.map(parameter => `${parameter.name}=${placeholder(parameter)}`).join('; ');
/** The curl command for an endpoint. {id} in the address becomes <id>, and so do the values of required parameters. */
function curlFor({ method, url, body, parameters }) {
  const required = place => sent({ parameters, body }, place).filter(parameter => parameter.required);
  const query = [...required('query').map(parameter => encodeURIComponent(parameter.name) + '=' + placeholder(parameter).replace(/[&#+%]/g, encodeURIComponent)), ...required('querystring').map(placeholder)].join('&');
  const address = url.replace(/\{(?<!\{[^}]*?\{)([^}]+)\}/g, (_, name) => placeholder({ name })) + (query ? (url.includes('?') ? '&' : '?') + query : '');
  const parts = curlStart(method, address);
  for (const parameter of required('header')) parts.push('-H ' + shellSingle(`${parameter.name}: ${placeholder(parameter)}`));
  if (required('cookie').length) parts.push('-b ' + shellSingle(cookies(required('cookie'))));
  if (body && method !== 'HEAD') parts.push(...curlBody(body));
  return parts.join(' \\\n  ');
}
const formFields = ({ fields }) => fields.length ? fields : [{ name: '<name>', file: false }];
// The text of a JSON body. Some documents hold the example as JSON text.
function jsonBody(example, indent) {
  if (example === undefined) return indent ? '{\n  "example": true\n}' : '{"example": true}';
  if (typeof example === 'string' && /^\s*[[{]/.test(example)) {
    try { example = parseJSON(example); } catch { /* Ordinary text that begins with a bracket. */ }
  }
  return stringifyJSON(example, indent);
}
const isText = type => /^text\/|[/+]xml\b/i.test(type);
function curlBody({ type, fields, example }) {
  if (isJSON(type)) return [type === 'application/json' ? '-H "Content-Type: application/json"' : '-H ' + shellSingle('Content-Type: ' + type), '-d ' + shellSingle(jsonBody(example))];
  const value = name => name === '<name>' ? '<value>' : `<${name}>`;
  // --form-string, because after -F a value that starts with < or @ is the name of a file.
  if (/^multipart/i.test(type) && isForm(type)) return formFields({ fields }).map(({ name, file }) => file ? '-F ' + shellSingle(`${name}=@<${name}>`) : '--form-string ' + shellSingle(`${name}=${value(name)}`));
  if (isForm(type)) return formFields({ fields }).map(({ name }) => '--data-urlencode ' + shellSingle(`${name.replace(/[=@&%+\s]/g, encodeURIComponent)}=${value(name)}`));
  return ['-H ' + shellSingle('Content-Type: ' + type), isText(type) ? '--data-raw ' + shellSingle(typeof example === 'string' ? example : '<body>') : "--data-binary '@<file>'"];
}
// Postman keeps parameters that are switched off, so the optional ones are there to be chosen.
const postmanEntry = parameter => ({ key: parameter.name, value: placeholder(parameter), ...(parameter.required ? {} : { disabled: true }) });
/** The headers and body of a request in a Postman collection. Postman writes the header of a form by itself. */
export function postmanBody({ body, parameters }) {
  const jar = sent({ parameters, body }, 'cookie').filter(parameter => parameter.required);
  const given = [...sent({ parameters, body }, 'header').map(postmanEntry), ...(jar.length ? [{ key: 'Cookie', value: cookies(jar) }] : [])];
  if (!body) return { header: given };
  const { type, example } = body, header = [{ key: 'Content-Type', value: type }, ...given];
  if (isJSON(type)) return { header, body: { mode: 'raw', raw: jsonBody(example, 2) } };
  if (!isForm(type)) return { header, body: isText(type) ? { mode: 'raw', raw: typeof example === 'string' ? example : '' } : { mode: 'file', file: {} } };
  const mode = /^multipart/i.test(type) ? 'formdata' : 'urlencoded';
  return { header: given, body: { mode, [mode]: body.fields.map(({ name, file }) => mode === 'formdata' && file ? { key: name, type: 'file', src: [] } : { key: name, value: '', type: 'text' }) } };
}
/** All endpoints as commands, each below a comment of one line. */
export const curlCommands = endpoints => endpoints.map(endpoint => `# ${(endpoint.summary || endpoint.operationId || endpoint.path).replace(/[\s\x00-\x1f\x7f-\x9f]+/g, ' ').trim()}\n${curlFor(endpoint)}\n`).join('\n');
/**
 * An address in the parts that Postman reads. A part {id} of the path becomes the path variable :id. Postman has none for
 * a piece of a part, such as {name}.json, so there it becomes {{name}}, which Postman asks for as well.
 */
export function postmanUrl(url, parameters) {
  const [, protocol = 'http', host = '', port, rest = ''] = /^(?:([^:/]+):\/\/)?([^/]*?)(?::(\d+))?(\/.*)?$/s.exec(url) || [], [path, ...typed] = rest.split('?');
  const names = new Set(), parts = path.split('/').filter(Boolean).map(part => {
    const [, name] = /^\{([^{}]+)\}$/.exec(part) || [];
    if (name) names.add(name.trim());
    return name ? ':' + name.trim() : part.replace(/\{([^{}]+)\}/g, (_, piece) => `{{${piece.trim()}}}`);
  });
  const query = [...new URLSearchParams(typed.join('?'))].map(([key, value]) => ({ key, value })).concat(sent({ parameters }, 'query').map(postmanEntry));
  const active = query.filter(entry => !entry.disabled).map(({ key, value }) => encodeURIComponent(key) + (value && '=' + encodeURIComponent(value).replace(/%3C/g, '<').replace(/%3E/g, '>'))).join('&');
  return {
    raw: url.slice(0, url.length - rest.length) + (parts.length ? '/' + parts.join('/') : '') + (path.length > 1 && path.endsWith('/') ? '/' : '') + (active && '?' + active), protocol, host: [host], ...(port ? { port } : {}), path: parts,
    ...(query.length ? { query } : {}), ...(names.size ? { variable: Array.from(names, name => ({ key: name, value: `<${name}>` })) } : {}),
  };
}
