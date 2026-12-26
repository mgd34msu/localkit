// Opens one tool after another in a browser, runs it with sample input and checks the result.
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { fillText, firstPage, hasEnded, isHarmless, launchBrowser, openSession, readResult, slower } from './browser.mjs';
import { checkResult, exact } from './check-result.mjs';
import { deviceClock } from './compare.mjs';
import { anotherPlace, damage, shownParts, valueChanges } from './damage.mjs';
import { knownFault, openFaults } from './open-faults.mjs';
import { engine, onDevice } from './other-browsers.mjs';
import { unseenFailure } from './schedule.mjs';
import { runWidget } from './widgets.mjs';

// How long the page of a tool may be busy after its result or a failure
const patienceAfter = 30000;
const slow = new Set(['latex-editor', 'duckdb-explorer', 'hls-ladder', 'video-compare']);
// How long a tool may take for its result. Encoding a film takes long on a busy computer.
const patience = (id, category) => slower * (slow.has(id) || category === 'media' ? 200000 : 90000);

// What the checks of a tool did not notice. A tool may run several times, with other input each time. Then a statistic
// counts as checked when one run compares it, a table, text or file when one run compares all of it.
function unnoticed(runs) {
  const found = [];
  const noticed = new Set(runs.flatMap((tried) => tried.stats?.noticed ?? []));
  for (const name of new Set(runs.flatMap((tried) => tried.stats?.missed ?? []))) if (!noticed.has(name)) found.push(name);
  for (const part of new Set(runs.flatMap(Object.keys)))
    if (part !== 'stats') found.push(...runs.flatMap((tried) => tried[part] ?? []).reduce((best, { missed }) => (missed.length < best.length ? missed : best), { length: Infinity }).map((name) => (name === 'BROKEN' ? part : `${part}: ${name}`)));
  return found;
}

export async function toolRunner({ origin, credentials, localServer, output, fixture, selfTest, definitions, catalog, valuesFor, expected }) {
  let browser;
  let external = new Set();
  let errors = [];
  const open = async (options = {}) => {
    const session = await openSession(browser, origin, options);
    // Some browsers open LocalKit at another address of this computer.
    const allowed = new Set([origin, session.origin, localServer?.origin, localServer?.closed]);
    if (!onDevice) await session.context.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (!['http:', 'https:'].includes(url.protocol) || allowed.has(url.origin)) return route.continue();
      external.add(url.origin);
      return route.abort();
    });
    await session.context.addInitScript(() => {
      if (navigator.mediaDevices)
        navigator.mediaDevices.getDisplayMedia = async () => {
          const canvas = document.createElement('canvas');
          canvas.width = 320;
          canvas.height = 200;
          const ctx = canvas.getContext('2d');
          // Safari sends a picture of a canvas only when something was drawn. A screen sends its first one in any case.
          const draw = () => { ctx.fillStyle = '#145577'; ctx.fillRect(0, 0, 320, 200); };
          draw();
          setInterval(draw, 50);
          return canvas.captureStream(20);
        };
    });
    session.page.on('pageerror', (error) => { if (!isHarmless(error.message, origin)) errors.push(error.message + (onDevice && error.stack ? ' ' + error.stack.slice(0, 500) : '')); });
    session.page.on('console', (message) => {
      // Chromium reports a request that the page policy stops only here. Firefox writes the words with hyphens.
      if (message.type() === 'error' && /Content[- ]Security[- ]Policy/i.test(message.text()))
        errors.push('Stopped by the page policy: ' + message.text().split('\n')[0]);
    });
    return session;
  };
  const categoryOf = (id) => catalog.find((row) => row[0] === id)[2];
  // One page shows the tools with a form one after another. Every other tool gets a profile of its own.
  const formPage = () => open({ context: { permissions: ['camera', 'microphone'] } });
  const start = async () => (browser = await launchBrowser({ origin, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }));
  const { page, origin: address } = await firstPage(start, formPage);
  // The last tool, and the last one in the page for the tools with a form
  let last, lastForm;

  // Says why the page can no longer be used, or nothing, also when the whole browser has ended. An endless loop in a tool
  // blocks its page for good. A new copy with a new browser does the next tool then.
  async function pageProblem() {
    // While a page changes its address, one question can fail, although the page works.
    const ask = () => page.evaluate(() => true);
    const reply = await Promise.race([ask().catch(ask).catch(() => 'gone'), new Promise((resolve) => setTimeout(resolve, patienceAfter, false))]);
    if (reply === true || (reply && (await hasEnded(browser, 'crashed')))) return;
    return reply ? 'The tab of the browser crashed or was closed.' : 'The page does not answer any more.';
  }

  // Waits for `work`, but not when the page can no longer be used. The time limits of Playwright do not end a wait for
  // something in the page while that is blocked.
  async function whileUsable(work) {
    let over = false;
    const watch = async () => {
      while (!over) {
        const problem = await pageProblem();
        if (problem && !over) throw Object.assign(new Error('The tool did not open.'), { problem });
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    };
    try {
      return await Promise.race([work, watch()]);
    } finally {
      over = true;
    }
  }

  async function fill(tool, values) {
    const fields = Object.fromEntries(tool.fields.map((field) => [field.id, field]));
    const filled = Object.fromEntries(tool.fields.map((field) => [field.id, field.value]));
    for (const [key, given] of Object.entries(values)) {
      const field = fields[key];
      if (!field)
        throw new Error(`The check fills an unknown field ${key} (${tool.fields.map((item) => item.id).join(',')})`);
      const control = page.locator(`#tool-form [name="${key}"]`);
      // undefined empties a field.
      const value = given ?? (field.type === 'files' ? [] : '');
      filled[key] = value;
      if (field.type === 'files') {
        const paths = (Array.isArray(value) ? value : [value]).map((name) => join(fixture, name));
        const directory = field.directory && paths.length ? await readdir(paths[0]).then(() => paths[0], () => fixture) : null;
        await control.setInputFiles(directory ?? paths);
      } else if (field.type === 'checkbox') await control.setChecked(value);
      else if (field.type === 'select') await control.selectOption(String(value));
      else await fillText(control, value);
    }
    return filled;
  }

  async function runForm(id, tool, wanted, since) {
    // A device has a clock of its own, and LocalKit has another address there than the server under test.
    if (onDevice) {
      const asked = Date.now(), there = await page.evaluate(() => Date.now());
      deviceClock.ahead = there - (asked + Date.now()) / 2;
    }
    const here = (value) => (onDevice && typeof value === 'string' ? value.replaceAll(origin, address) : value);
    const values = await fill(tool, Object.fromEntries(Object.entries({ ...valuesFor(id, tool), ...wanted?.input }).map(([key, value]) => [key, here(value)])));
    // Click the real button. The result of a run that followed the filling does not count, also when it comes just before the press.
    await page.locator('#tool-form').evaluate((form) => {
      delete form.dataset.pressed;
      const press = (event) => {
        if (!event.target.closest('#run')) return;
        removeEventListener('click', press, true);
        for (const part of document.querySelector('#result').children) part.dataset.earlier = '';
        form.dataset.pressed = '';
      };
      // Before every other part of the page hears of it
      addEventListener('click', press, true);
    });
    await page.locator('#tool-form #run').click();
    await page.waitForFunction(
      () => {
        const form = document.querySelector('#tool-form');
        const part = document.querySelector('#result')?.firstElementChild;
        return form?.matches('[data-pressed]:not([aria-busy])') && part && !part.matches('[data-earlier], .result-empty');
      },
      null,
      { timeout: patience(id, categoryOf(id)) },
    );
    const shown = await readResult(page, { canvases: true });
    const tools = { values, page, output, fixture, origin: address, localServer, wanted, since, expected: expected[id] };
    const summary = {
      status: (await checkResult(id, shown, tools)) ? 'pass' : 'loads only',
      content: shown.content.slice(0, 350),
      text: shown.text?.slice(0, 350),
      stats: shown.stats,
      table: shown.table,
      files: shown.files.map((file) => ({ name: file.name, n: file.bytes.length, type: file.type })),
    };
    if (id === 'pdf-presentation') await presentPages();
    if (selfTest && summary.status === 'pass') {
      const notices = async (changed) => checkResult(id, changed, tools).then(() => false, () => true);
      const present = shownParts(shown);
      const broken = { ...(await damage(shown, present)), content: (await readResult(page, { broken: true })).content };
      if (!(await notices(broken))) throw new Error('The check passes although every shown value is BROKEN.');
      summary.tried = {};
      const skipped = (part, name) =>
        (wanted?.varies ?? []).some((entry) => (entry.test ? entry.test(name) : [part, name].includes(entry) || (entry === 'place' && name.endsWith(anotherPlace))));
      const tryPart = async (part, name, change) => {
        if (skipped(part, name)) return;
        const tried = (summary.tried[part] ??= { noticed: [], missed: [] });
        tried[(await notices({ ...shown, ...change })) ? 'noticed' : 'missed'].push(name);
      };
      if (present.length > 1)
        for (const part of present.filter((part) => part !== 'note')) await tryPart(part, 'BROKEN', await damage(shown, [part]));
      const costly = ['images', 'media', 'pdf', 'social'].includes(categoryOf(id));
      for await (const [part, name, change] of valueChanges(shown, costly ? 6 : 30)) await tryPart(part, name, change);
    }
    return summary;
  }

  async function presentPages() {
    const controls = page.getByRole('group', { name: 'PDF presentation controls' });
    await controls.getByRole('button', { name: 'Full screen', exact: true }).click();
    // On an iPhone, and in the Safari of GitHub's Macs, which have no real screen, the page fills the window instead.
    await page.waitForFunction(() => document.fullscreenElement || document.querySelector('.fills-window'));
    await page.keyboard.press('ArrowRight');
    await controls.getByText('Page 2 of 3').waitFor();
    await page.keyboard.press('End');
    await controls.getByText('Page 3 of 3').waitFor();
    await controls.getByRole('button', { name: 'Exit full screen' }).click();
    await page.waitForFunction(() => !document.fullscreenElement && !document.querySelector('.fills-window'));
  }

  async function runOwnPage(id) {
    const sessions = [];
    const openOwn = async (options) => {
      const session = await open(options);
      sessions.push(session);
      return session;
    };
    try {
      return await runWidget(id, { open: openOwn, origin, output, fixture, selfTest });
    } catch (error) {
      const shown = sessions.at(-1)?.page.locator('#tool-widget').textContent({ timeout: 500 });
      throw Object.assign(error, { visible: (await shown?.catch(() => '')) ?? '' });
    } finally {
      await Promise.all(sessions.map((session) => session.close().catch(() => {})));
    }
  }

  // An error that comes after the result belongs to the tool before. Without an id the last tool gets its time. The page for
  // the tools with a form can also end while another tool runs in a page of its own. So it is asked before every tool as
  // soon as it was used, and the tool named with it is the one that ran at that time.
  async function run(id, tell) {
    if (!id) await new Promise((resolve) => setTimeout(resolve, 500));
    const problem = (!id || lastForm || definitions[id].run) && (await pageProblem());
    if (problem && last === lastForm) errors.push(problem);
    else if (problem && lastForm) tell({ id: lastForm, error: `After the result, while ${last} ran: ${problem}` });
    if (errors.length && last) tell({ id: last, error: 'After the result: ' + errors[0].slice(0, 400) });
    errors = [];
    external = new Set();
    const before = definitions[last]?.run ? last : undefined;
    last = id;
    if (definitions[id]?.run) lastForm = id;
    if (!id) return {};
    if (problem || !browser.isConnected()) return { undone: true };
    const [, name] = catalog.find((row) => row[0] === id);
    const started = Date.now();
    const row = { id, category: categoryOf(id) };
    // What the page does wrong at the start of a tool may still come from the one before.
    const whose = definitions[id].run && before ? ` (this tool or ${before}, which ran before it)` : '';
    try {
      const tool = definitions[id];
      if (tool.run) {
        const opened = async () => {
          await page.goto(`${address}/#/tool/${id}`, { waitUntil: 'domcontentloaded' });
          await page.waitForFunction((name) => document.querySelector('main h1')?.textContent === name, name);
        };
        await whileUsable(opened());
        const runs = [];
        for (const wanted of [exact[id]].flat()) {
          // Every run starts with an empty form and the values that the tool begins with.
          const since = runs.length ? Date.now() : started;
          if (runs.length) await page.locator('#main [data-action="reset-tool"]').first().click();
          Object.assign(row, await runForm(id, tool, wanted, since));
          runs.push(row.tried);
        }
        delete row.tried;
        if (selfTest) row.unchecked = unnoticed(runs.filter(Boolean));
      } else Object.assign(row, await runOwnPage(id));
      const unseen = await unseenFailure();
      if (unseen) throw new Error('Something failed that the check did not wait for: ' + unseen);
      if (errors.length) throw new Error(errors[0] + whose);
      if (openFaults[id] && row.status === 'pass') row.fixed = true;
    } catch (error) {
      row.ended = await hasEnded(browser, error.message);
      const problem = !row.ended && definitions[id].run && (error.problem ?? (await pageProblem()));
      row.ended ||= !browser.isConnected();
      row.renew = row.ended || Boolean(problem);
      row.fault = row.ended ? undefined : knownFault(id, error.message);
      row.status = row.fault ? 'known fault' : 'fail';
      row.error = stripVTControlCharacters(String(error.message)).replaceAll('\n', ' ').slice(0, 420);
      row.visible = (error.visible ?? (await page.locator('#result').textContent({ timeout: 500 }).catch(() => ''))).slice(0, 200);
      if (problem) Object.assign(row, { status: 'fail', fault: undefined, error: `${problem}${whose} ${row.error}` });
    }
    errors = [];
    return { ...row, ms: Date.now() - started, external: [...external] };
  }
  return { run, close: () => browser.close() };
}
