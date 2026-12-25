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

export const cannotLoad = (name = 'This part of LocalKit', leftOut = []) => leftOut.includes(name)
  ? `${name} is not included in this slim build of LocalKit, so this does not work here. A full build has it.`
  : `${name} could not be loaded. Check that the LocalKit server is running and that this device reaches it, then try again.`;

// A readable sentence for an error that says a script could not be loaded, or '' for any other error.
export function loadProblem(error, leftOut) {
  const message = String(error?.message ?? error ?? '');
  // The last two are how Firefox and Safari report a missing script in a worker. Their whole words are asked for, because a
  // script of the user can have an error of its own with the name NetworkError.
  if (!/dynamically imported module|Importing a module script failed|execute 'importScripts'|Unable to preload CSS|Failed to load worker script|^(Uncaught )?NetworkError: A network error occurred\.$/i.test(message)) return '';
  const path = message.match(/https?:\/\/[^/\s]+(\/[^\s'"]*)/)?.[1] || '';
  return cannotLoad(engineOf(path), leftOut);
}
// Whether an error says that a part could not be loaded, in the words of the browser or of cannotLoad(). It has nothing to do
// with the file that a tool was working on, so a loop over files ends there and passes the error on as it is.
export const isMissingPart = error => Boolean(loadProblem(error)) || / could not be loaded\. Check that the LocalKit server | is not included in this slim build of LocalKit,/.test(error?.message);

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
