// Parts of LocalKit that load when they are first used: the names of the large engines, what to say
// when a part cannot be loaded, and which build the server offers.

// The files of each engine, by their address. The slim build leaves these out.
export const engines = {
  TeX: /^\/busytex\//,
  OCR: /^\/ocr\//,
  FFmpeg: /^\/assets\/ffmpeg-core/,
  DuckDB: /^\/assets\/duckdb/,
  SQLite: /^\/assets\/sql-wasm/,
};
export const engineOf = path => Object.keys(engines).find(name => engines[name].test(path));

// Some browsers remember a file that they could not load until the page is loaded again. `again` is for its second failure.
export const cannotLoad = (name = 'This part of LocalKit', leftOut = [], again = false) => leftOut.includes(name)
  ? `${name} is not included in this slim build of LocalKit, so this does not work here. A full build has it.`
  : `${name} could not be loaded. Check that the LocalKit server is running and that this device reaches it, then try again.${again ? ' If that does not help, reload the page.' : ''}`;

// A readable sentence for an error that says a script could not be loaded, or '' for any other error.
// Every catch around code that loads a part asks this first. Otherwise it would say that a file is damaged or a password
// is wrong, although nobody has looked at them.
const SAID = /(?<![^.:!?\n])[^.:!?\n]*(?: could not be loaded\. Check that the LocalKit server is running and that this device reaches it, then try again(?:\. If that does not help, reload the page)?| is not included in this slim build of LocalKit, so this does not work here\. A full build has it)\./;
export function loadProblem(error, leftOut, again) {
  const message = String(error?.message ?? error ?? ''), said = message.match(SAID);
  // The words of cannotLoad() are there already: src/main.js puts them into every import that fails in the page.
  if (said) return said[0].trim();
  // The last three are how Firefox and Safari report a missing script in a worker. Their whole words are asked for, because a
  // script of the user can have an error of its own with the name NetworkError. It is reported with its line.
  if (!/dynamically imported module|Importing a module script failed|execute 'importScripts'|Unable to preload CSS|Failed to load worker script|^(Uncaught )?NetworkError: (A network error occurred\.|Load failed)$/i.test(message)) return '';
  const path = message.match(/https?:\/\/[^/\s]+(\/[^\s'"]*)/)?.[1] || '';
  return cannotLoad(engineOf(path), leftOut, again);
}

// The error for the `error` event of a worker. Browsers send the event without a message when a file of the worker could not
// be loaded. `name` says what the worker is. src/main.js hears of it in the way in which Vite reports a failed import, and
// offers to load the page again when an update has replaced the files.
export function workerProblem({ message } = {}, name) {
  const problem = message ? loadProblem(message) : cannotLoad(name), error = new Error(problem || `${name} stopped with an error. ${message}`);
  if (problem) globalThis.dispatchEvent?.(Object.assign(new Event('vite:preloadError'), { payload: error }));
  return error;
}

// Whether an error says that a part could not be loaded, in the words of the browser or of cannotLoad(). It has nothing to do
// with the file that a tool was working on, so a loop over files ends there and passes the error on as it is.
export const isMissingPart = error => Boolean(loadProblem(error));

// The build this page belongs to, as scripts/offline.mjs wrote it into the page.
export function pageBuild() {
  const { content = '', dataset } = document.querySelector('meta[name="localkit-build"]') || {};
  return { version: content, leftOut: dataset?.leftOut?.split(',').filter(Boolean) || [] };
}
// The build that the server offers now, or null when it does not answer.
export async function serverBuild() {
  try {
    const response = await fetch('/build-profile.json', { cache: 'no-store' });
    return response.ok ? await response.json() : null;
  } catch { return null; }
}
// For engines that do not report a missing file themselves.
export async function needFiles(name, paths) {
  await Promise.all(paths.map(async path => {
    const response = await fetch(path).catch(() => null);
    response?.body?.cancel().catch(() => {});
    if (!response?.ok) throw new Error(cannotLoad(name, pageBuild().leftOut));
  }));
}
// For the import or the start of an engine. Safari does not say which file is missing, so `name` tells the user which engine
// it was. Any other error is passed on as it is.
export const ofEngine = (name, loading) => loading.catch(error => {
  const problem = loadProblem(error);
  throw problem ? new Error(cannotLoad(name, pageBuild().leftOut, problem.endsWith('reload the page.'))) : error;
});
// The same for large files. Only their heads are asked for, because some have hundreds of megabytes. A file that this does
// not find may still be kept in the browser, and only a full request tells. While the server is silent, no answer comes.
export const lookForFiles = (name, paths) => Promise.all(paths.map(async path => {
  const response = await fetch(path, { method: 'HEAD' }).catch(() => null);
  if (!response?.ok) await needFiles(name, [path]);
}));
// For engines that wait forever, or stop with words of their own, when one of their files is missing. `starting` is the
// promise of the start. The files are looked for meanwhile.
export function startEngine(name, paths, starting, signal) {
  const looking = lookForFiles(name, paths);
  const started = ofEngine(name, starting).catch(async error => { if (!signal?.aborted) await looking; throw error; });
  return Promise.race([started, looking.then(() => started)]);
}
// Fills the place of a Studio or widget while its code is on the way, unless something is there already.
export function showLoading(host) {
  if (!host.firstElementChild) host.innerHTML = '<div class="widget-panel" data-studio-wait><p role="status">Loading…</p></div>';
}
// Puts the reason and a button into the empty place of a Studio or widget. `retry` loads it again.
// Some browsers remember a failed script until the page is loaded again, so a second try does that,
// but only while the server answers. Otherwise the browser would replace LocalKit with its own error page.
// If that fails too, the new button takes the focus of the one that was pressed.
export function showLoadProblem(host, error, retry) {
  const tries = Number(host.dataset.loadTries || 0);
  const alert = document.createElement('p');
  alert.setAttribute('role', 'alert');
  alert.textContent = loadProblem(error, pageBuild().leftOut) || String(error?.message || error);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'button secondary-button';
  button.textContent = 'Try again';
  button.onclick = async () => {
    host.toggleAttribute('data-load-focus', document.activeElement === button);
    button.disabled = true;
    host.dataset.loadTries = tries + 1;
    if (tries && await serverBuild()) location.reload();
    else retry();
  };
  const controls = document.createElement('div');
  controls.className = 'widget-controls';
  controls.append(button);
  const panel = document.createElement('div');
  panel.className = 'widget-panel';
  panel.dataset.loadProblem = '';
  panel.append(alert, controls);
  const { activeElement } = document;
  const free = !activeElement || activeElement === document.body || host.contains(activeElement);
  host.replaceChildren(panel);
  if (free && host.hasAttribute('data-load-focus')) button.focus();
  host.removeAttribute('data-load-focus');
}
