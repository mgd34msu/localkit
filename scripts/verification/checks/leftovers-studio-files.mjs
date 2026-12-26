// Data, Vector, Audio, Video and Vault Studio with files: links to files that are no longer current, unusual drawings and
// tables, and what the Vault and the drafts keep when a tab closes.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCipheriv, createDecipheriv, createHash, pbkdf2Sync, randomBytes } from 'node:crypto';
import { toolCommand } from '../fixtures.mjs';
import { editor, png } from '../image-editor-page.mjs';
import { gifFile, picture, wavFile } from './autosave.mjs';
import { driver } from './data-studio-grid.mjs';
import { withoutSmoothing } from './leftovers-pictures.mjs';

const statusOf = (page) => page.locator('#tool-widget [role=status]').first().textContent();
const says = (page, pattern, timeout = 60000) =>
  page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#tool-widget [role=status]')?.textContent || ''), pattern.source, { timeout })
    .catch(async () => assert.fail(`The status line says "${await statusOf(page)}" instead of ${pattern}`));
const errors = (session) => session.log.filter((line) => line.startsWith('pageerror'));
const press = (page, action) => page.evaluate((name) => document.querySelector(`#tool-widget [data-menu-action="${name}"]`).click(), action);
const set = (page, selector, value) => page.locator('#tool-widget ' + selector).evaluate((field, next) => {
  field.value = next;
  for (const type of ['input', 'change']) field.dispatchEvent(new Event(type, { bubbles: true }));
}, String(value));

// ---- Links to finished files
const links = (page) => page.locator('#tool-widget a[download]').evaluateAll((nodes) => nodes.map((node) => node.download));
// Exports a file, looks for its link, makes a change and expects that the link is gone.
const offered = async (page, make, name, changes) => {
  for (const [what, change] of Object.entries(changes)) {
    await make();
    await page.waitForFunction((wanted) => [...document.querySelectorAll('#tool-widget a[download]')].some((node) => node.download === wanted), name, { timeout: 60000 });
    await change();
    await page.waitForFunction(() => !document.querySelector('#tool-widget a[download]'), null, { timeout: 30000 })
      .catch(async () => assert.fail(`After ${what} there is still a link to ${await links(page)}`));
  }
};

// A table with three columns, and one more cell in the last column that Excel has.
const farCell = (count) => [`No,Name,Amount${','.repeat(16381)}far`, ...Array.from({ length: count }, (_, i) => `${i + 1},Name ${i + 1},${(i + 1) * 1.5}`)].join('\n') + '\n';

// For pages: a browser that skips pixels when it makes a picture or a frame of a video smaller. Chromium does not with videos.
function skippingVideo() {
  const { drawImage } = CanvasRenderingContext2D.prototype;
  Object.defineProperty(CanvasRenderingContext2D.prototype, 'imageSmoothingQuality', { get: () => 'low', set() {} });
  CanvasRenderingContext2D.prototype.drawImage = function (image, ...area) {
    if (image instanceof HTMLVideoElement) {
      const frame = Object.assign(document.createElement('canvas'), { width: image.videoWidth, height: image.videoHeight });
      drawImage.call(frame.getContext('2d'), image, 0, 0);
      image = frame;
    }
    return drawImage.call(this, image, ...area);
  };
}

// For pages with ?ended in their address: a tab on a very busy computer that the browser ends. Nothing that is planned for
// later runs any more, and the page does not hear that it closes.
function endedTab() {
  if (!location.search.includes('ended')) return;
  const { setTimeout } = window;
  window.setTimeout = (run, wait = 0, ...values) => setTimeout(run, wait < 250 || wait > 900 && wait !== 1200 ? wait : 1e9, ...values);
  for (const type of ['pagehide', 'beforeunload', 'visibilitychange']) for (const target of [window, document]) target.addEventListener(type, (event) => event.stopImmediatePropagation(), true);
}

// ---- Vault
const MASTER = 'correct horse', BLOB = 'localkit:vault-suite-blob';
const keyFor = (salt) => pbkdf2Sync(MASTER, Buffer.from(salt, 'base64'), 150000, 32, 'sha256');
const openSealed = ({ salt, iv, data }) => {
  const bytes = Buffer.from(data, 'base64'), cipher = createDecipheriv('aes-256-gcm', keyFor(salt), Buffer.from(iv, 'base64'));
  cipher.setAuthTag(bytes.subarray(-16));
  return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(0, -16)), cipher.final()]).toString());
};
// Version 1.1.0 reads a vault once, keeps these four parts, and stores them with a new key after each of its own changes.
const oldTab = async (page) => {
  const { label, entries, files, keys } = openSealed(JSON.parse(await page.evaluate((name) => localStorage.getItem(name), BLOB)));
  return { label, entries, files, keys, async store() {
    const salt = randomBytes(16).toString('base64'), iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', keyFor(salt), iv);
    const data = Buffer.concat([cipher.update(JSON.stringify({ label: this.label, entries: this.entries, files: this.files, keys: this.keys })), cipher.final(), cipher.getAuthTag()]).toString('base64');
    await page.evaluate(([name, text]) => { localStorage.setItem(name, text); new BroadcastChannel('localkit-state').postMessage({ key: 'vault-suite-blob', profile: 'main' }); }, [BLOB, JSON.stringify({ app: 'localkit-backup', v: 1, salt, iv: iv.toString('base64'), data })]);
  } };
};
const unlock = async (page) => {
  await page.fill('[data-master]', MASTER);
  await page.click('[data-unlock]');
  await page.waitForSelector('[data-vault-layout]:not([hidden])');
};
const createVault = async (page) => {
  await page.click('[data-create-open]');
  await page.fill('[data-new-master]', MASTER);
  await page.fill('[data-confirm-master]', MASTER);
  await page.click('[data-create]');
  await says(page, /unlocked/);
};
// Another tab with the vault, and one without LocalKit's page for reading and writing what is stored.
const otherTab = async (session) => {
  const page = await session.context.newPage();
  await page.goto(session.origin + '/#/tool/vault-suite');
  await page.waitForSelector('[data-master]:visible');
  await unlock(page);
  return page;
};
const plainTab = async (session) => {
  const page = await session.context.newPage();
  await page.goto(session.origin + '/healthz');
  return page;
};
const addEntry = async (page, title) => {
  const count = await page.locator('[data-entry]').count();
  await page.click('[data-add-entry]');
  await page.waitForFunction((before) => document.querySelectorAll('[data-entry]').length > before, count);
  await page.locator('[data-entry] [data-f=title]').first().fill(title);
  await page.locator('[data-entry] [data-f=title]').first().blur();
};
const entriesOf = (page) => page.locator('[data-entry]').evaluateAll((cards) => Object.fromEntries(cards.map((card) => [card.querySelector('[data-f=title]').value, `${card.querySelector('[data-f=password]').value}|${card.querySelector('[data-f=notes]').value}`])));
const shows = (page, wanted, timeout = 15000) =>
  page.waitForFunction((expected) => {
    const found = [...document.querySelectorAll('[data-entry]')].map((card) => [card.querySelector('[data-f=title]').value, `${card.querySelector('[data-f=password]').value}|${card.querySelector('[data-f=notes]').value}`]);
    return found.length === expected.length && expected.every(([title, rest]) => found.some((entry) => entry[0] === title && entry[1] === rest));
  }, Object.entries(wanted), { timeout }).catch(async () => assert.deepEqual(await entriesOf(page), wanted));
const holdsStored = async (page, titles) => {
  for (let tries = 0; ; tries++) {
    const { entries } = openSealed(JSON.parse(await page.evaluate((name) => localStorage.getItem(name), BLOB))), found = entries.map(({ title }) => title).sort();
    if (tries > 50 || String(found) === String([...titles].sort())) { assert.deepEqual(found, [...titles].sort()); return entries; }
    await page.waitForTimeout(100);
  }
};
const notes = (page) => page.evaluate(() => [...Object.keys(localStorage).filter((key) => key.startsWith('localkit-left:')), ...Object.keys(sessionStorage).filter((key) => key === 'localkit-vault-left')]);

// ---- Drawings, compared with what the browser shows for the file
const drawing = (body, attributes = '') => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 200 200" width="200" height="200" ${attributes}>${body}</svg>`;
const shapes = '<path d="M20 20h100v60z" fill="#c00"/><circle cx="150" cy="150" r="15" fill="#080"/>';
const wide = '<rect x="-50" y="-50" width="400" height="400" fill="#9cf"/><rect width="200" height="200" fill="none" stroke="#000" stroke-width="4"/>' + shapes;
const framedDrawings = {
  'padding and border': drawing(wide, 'style="padding:20px;border:5px solid red;background:#eee"'),
  'four different sides': drawing(shapes, 'style="padding:5px 10px 20px 30px;border-style:solid;border-width:4px 8px 12px 16px;border-color:red green blue orange;background:#eee"'),
  'a border from a rule, larger': drawing(shapes, '').replace('width="200" height="200" >', 'width="400" height="400"><style>svg{padding:12px;border:3px solid #00f}</style>'),
  'dashes': drawing(shapes, 'style="border:8px dashed #00f;padding:4px"'),
  'round corners': drawing(shapes, 'style="border:10px solid #00f;background:#ff0;border-radius:40px"'),
  'turned': drawing(shapes, 'style="transform:rotate(20deg);padding:20px;background:#eee"'),
  'percent': drawing('<rect width="50%" height="50%" fill="#c00"/>', 'style="padding:10%"'),
};
// What a web page shows for it. As a picture, Chromium and Firefox paint the background outside of round corners too, and no
// browser has room for the border at the right and at the bottom.
const inPage = { 'round corners': drawing(`<rect width="220" height="220" rx="40" fill="#ff0"/><rect x="5" y="5" width="210" height="210" rx="35" fill="none" stroke="#00f" stroke-width="10"/><g transform="translate(10 10)">${shapes}</g>`).replace('viewBox="0 0 200 200" width="200" height="200"', 'viewBox="0 0 220 220" width="220" height="220"') };
const reusedDrawings = {
  'defs around': drawing('<style>.x{fill:red}#d .x{fill:blue}</style><defs id="d"><g id="a"><rect class="x" width="40" height="40"/></g></defs><use href="#a" x="20" y="20"/><g class="x"><use href="#a" x="100" y="20" style="fill:green"/></g>'),
  'shown in place too': drawing('<style>.x{fill:red}.box > g .x{fill:blue}g g:first-child .x{stroke:lime;stroke-width:4}</style><g class="box"><g id="a"><rect class="x" x="5" y="5" width="40" height="40"/><use xlink:href="#b" x="60"/></g><g id="b"><rect class="x" y="60" width="30" height="30"/></g></g><use href="#a" x="90" y="100"/>'),
  'rules that end in a use': drawing('<style>use .x{fill:lime}#b .x{fill:orange}.x{fill:navy}</style><defs><g id="b"><g id="a"><circle class="x" cx="20" cy="20" r="18"/></g></g></defs><use href="#a"/><use href="#b" x="60"/>'),
  'a value from around': drawing('<g fill="#00e"><g fill="#00e" id="a"><circle cx="22" cy="25" r="17"/><rect id="b" x="50" width="30" height="30" stroke="#444" stroke-width="4"/><path d="M90 0h20v20z" stroke="#444" stroke-width="4"/></g></g><use href="#b" x="20" y="90" fill="#e00"/><use href="#a" x="50" y="140" fill="#0a0"/>'),
  'a weaker rule for screens': drawing('<style>#a{stroke:red}.z{fill:blue}@media (min-width:1px){.y{stroke:lime}}</style><rect id="a" class="y z" x="20" y="20" width="60" height="60" stroke-width="20"/><rect class="y z" x="110" y="20" width="60" height="60" stroke-width="20"/>'),
  'a group in parts': drawing('<style>@media (min-width:1px){.y{stroke:#fff}}</style><g id="a"><rect x="5" y="5" width="30" height="30"/><rect class="y" x="50" y="5" width="30" height="30" stroke-width="6"/></g><g class="y"><use href="#a" x="80" y="90"/></g>'),
};
// Firefox lays the svg element out at the size at which a picture is drawn, so a padding of 20 pixels is another one there at
// another size. Both are drawn at the size of the file in Firefox, and at 400 by 400 pixels in the others.
const differing = (page, first, second) => page.evaluate(async (texts) => {
  const images = await Promise.all(texts.map(async (text) => {
    const image = new Image();
    await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error('No picture: ' + text)); image.src = 'data:image/svg+xml,' + encodeURIComponent(text); });
    return image;
  }));
  const [width, height] = /Firefox/.test(navigator.userAgent) ? [images[0].naturalWidth, images[0].naturalHeight] : [400, 400];
  const [a, b] = images.map((image) => {
    const canvas = Object.assign(document.createElement('canvas'), { width, height }), context = canvas.getContext('2d', { willReadFrequently: true });
    context.fillStyle = '#7f9fbf';
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    return context.getImageData(0, 0, width, height).data;
  });
  let count = 0;
  for (let i = 0; i < a.length; i += 4) if ([0, 1, 2].some((part) => Math.abs(a[i + part] - b[i + part]) > 60)) count++;
  return Math.round(count * 160000 / width / height);
}, [first, second]);
const inVector = (drawings) => async ({ open }) => {
  const session = await open(), page = await session.openTool('vector-suite'), wrong = [];
  for (const [name, text] of Object.entries(drawings)) {
    await page.evaluate(() => { document.querySelector('#tool-widget [role=status]').textContent = ''; document.querySelector('[data-export-link]').replaceChildren(); });
    await page.locator('[data-open]').setInputFiles({ name: 'a.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(text) });
    await says(page, /^Imported/);
    await press(page, 'exp:svg');
    await page.waitForSelector('[data-export-link] a', { state: 'attached' });
    const made = await page.evaluate(async () => (await fetch(document.querySelector('[data-export-link] a').href)).text());
    const count = await differing(page, inPage[name] ?? text, made);
    if (count > 160) wrong.push(`${name}: ${count} pixels`);
  }
  assert.deepEqual(wrong, []);
  assert.deepEqual(errors(session), []);
};

export const checks = [
  {
    tool: 'audio-suite',
    name: 'The link to an exported mix goes when the mix is changed, and a mix that was changed meanwhile is saved at once',
    async run({ open }) {
      const session = await open(), page = await session.openTool('audio-suite');
      await press(page, 'create');
      await page.click('[data-template-preset="groove"]');
      await page.fill('[data-create-name]', 'mixdown');
      await page.click('[data-create-go]');
      await says(page, /^Created project/);
      await offered(page, () => press(page, 'exp:wav'), 'mixdown.wav', {
        'muting a track': () => press(page, 'mute'),
        Undo: () => press(page, 'undo'),
        'another level of the mix': () => set(page, '[data-master-volume]', 0.5),
        'another file name': async () => { await set(page, '[data-export-name]', 'other'); await set(page, '[data-export-name]', 'mixdown'); },
      });
      const saved = page.waitForEvent('download');
      await page.evaluate(() => { for (const action of ['exp:wav', 'mute']) document.querySelector(`[data-menu-action="${action}"]`).click(); });
      assert.equal((await saved).suggestedFilename(), 'mixdown.wav');
      await says(page, /^Downloaded mixdown\.wav\. It is the mix from before your last changes/);
      assert.deepEqual(await links(page), []);
      await offered(page, () => press(page, 'exp:wav'), 'mixdown.wav', { 'clearing the tracks': () => press(page, 'clear') });
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'video-suite',
    name: 'The link to an exported video or frame goes when the timeline or an export setting is changed',
    timeout: 150000,
    async run({ open }) {
      const session = await open(), page = await session.openTool('video-suite');
      const clip = toolCommand('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=160x120:r=10:d=1', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', '-']);
      await page.locator('[data-add-clips]').setInputFiles({ name: 'clip.mp4', mimeType: 'video/mp4', buffer: clip });
      await says(page, /^Added/);
      await offered(page, () => press(page, 'frame'), 'frame.png', {
        'turning the clip': () => press(page, 'rotr'),
        Undo: () => press(page, 'undo'),
        'burning in subtitles': () => press(page, 'burn-subs'),
      });
      await offered(page, () => press(page, 'export'), 'video-studio.mp4', {
        'another format': async () => { await set(page, '[data-format]', 'webm'); await set(page, '[data-format]', 'mp4'); },
        'another frame rate': async () => { await set(page, '[data-fps]', '25'); await set(page, '[data-fps]', 'auto'); },
      });
      const saved = page.waitForEvent('download', { timeout: 60000 });
      await page.evaluate(() => { for (const action of ['export', 'fliph']) document.querySelector(`[data-menu-action="${action}"]`).click(); });
      assert.equal((await saved).suggestedFilename(), 'video-studio.mp4');
      await says(page, /^Downloaded video-studio\.mp4\. It is the video from before your last changes/);
      const sound = page.waitForEvent('download', { timeout: 60000 });
      await page.evaluate(() => { for (const action of ['export-audio', 'fliph']) document.querySelector(`[data-menu-action="${action}"]`).click(); });
      assert.match((await sound).suggestedFilename(), /\.mp3$/);
      await says(page, /^Downloaded [\w-]+\.mp3\. It is the sound from before your last changes/);
      assert.deepEqual(await links(page), []);
      await offered(page, () => press(page, 'frame'), 'frame.png', { 'clearing the timeline': () => press(page, 'clear') });
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'audio-suite',
    name: 'A long mix is exported without waiting for timers, which are slow in a tab in the background',
    async run({ open }) {
      const session = await open(), page = await session.openTool('audio-suite');
      await page.locator('[data-add-tracks]').setInputFiles(wavFile('long.wav', 240));
      await says(page, /^Added/);
      await page.evaluate(() => {
        const { setTimeout } = window;
        window.setTimeout = (run, wait = 0, ...values) => setTimeout(run, wait || 600000, ...values);
      });
      await press(page, 'exp:wav');
      await says(page, /^Export ready/);
      assert.deepEqual(errors(session), []);
    },
  },
  ...[
    ['video-suite', '[data-add-clips]', 'mine.mp4', /^mine\.mp4 can no longer be read, because it was changed, moved or deleted\. Add it again\.$/],
    ['audio-suite', '[data-add-tracks]', 'mine.wav', /^mine\.wav can no longer be read, because it was changed, moved or deleted\. Add it again\.$/],
    ['data-suite', '[data-open]', 'mine.csv', /^mine\.csv can no longer be read, because it was changed, moved or deleted\. Open it again\.$/],
    ['vector-suite', '[data-open]', 'mine.svg', /^mine\.svg can no longer be read, because it was changed, moved or deleted\. Open it again\.$/],
    ['vault-suite', '[data-import-backup]', 'mine.json', /^mine\.json can no longer be read, because it was changed, moved or deleted\. Choose it again\. Nothing was imported\.$/],
  ].map(([tool, input, name, said]) => ({
    tool,
    name: 'A file that has changed on disk since it was chosen is not called damaged or impossible to play',
    async run({ open }) {
      const folder = mkdtempSync(join(tmpdir(), 'localkit-gone-')), path = join(folder, name);
      try {
        writeFileSync(path, 'before');
        utimesSync(path, 1.7e9, 1.7e9); // Chromium compares whole seconds.
        const session = await open(), page = await session.openTool(tool);
        await page.evaluate(() => document.body.append(Object.assign(document.createElement('input'), { type: 'file', id: 'chosen' })));
        await page.locator('#chosen').setInputFiles(path);
        // The browser notes the date of the file in a step of its own. Once the page has read it, that is done.
        await page.evaluate(() => document.querySelector('#chosen').files[0].arrayBuffer());
        writeFileSync(path, 'changed');
        await page.evaluate((selector) => {
          const field = document.querySelector('#tool-widget ' + selector), chosen = new DataTransfer();
          chosen.items.add(document.querySelector('#chosen').files[0]);
          field.files = chosen.files;
          field.dispatchEvent(new Event('change', { bubbles: true }));
        }, input);
        await says(page, said, 30000);
        assert.deepEqual(errors(session), []);
      } finally { rmSync(folder, { recursive: true, force: true }); }
    },
  })),
  {
    tool: 'vector-suite',
    name: 'The link to an exported drawing goes when the drawing or an export setting is changed',
    async run({ open }) {
      const session = await open(), page = await session.openTool('vector-suite');
      await page.locator('[data-open]').setInputFiles({ name: 'box.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90 90" width="90" height="90"><rect id="a" x="9" y="9" width="50" height="50" fill="#c00"/></svg>') });
      await says(page, /^Imported/);
      await page.locator('[data-el-row]').first().click();
      const png = () => press(page, 'exp:png'), svg = () => press(page, 'exp:svg');
      await offered(page, png, 'vector-artwork.png', { 'another PNG scale': () => set(page, '[data-png-scale]', 4), 'a copy of a shape': () => press(page, 'dup') });
      await offered(page, svg, 'vector-artwork.svg', { Undo: () => press(page, 'undo'), 'another file name': async () => { await set(page, '[data-export-name]', 'other'); await set(page, '[data-export-name]', ''); } });
      await page.locator('[data-el-row]').first().click();
      // The change comes while the browser writes the picture.
      await page.evaluate(() => {
        const { toBlob } = HTMLCanvasElement.prototype;
        HTMLCanvasElement.prototype.toBlob = function (...input) { document.querySelector('[data-menu-action="dup"]').click(); return toBlob.apply(this, input); };
      });
      await png();
      await says(page, /^The drawing was changed while the file was being made/);
      assert.deepEqual(await links(page), []);
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'data-suite',
    name: 'The link to an exported table goes when the table is changed or another sheet is opened',
    async run({ open }) {
      const session = await open(), page = await session.openTool('data-suite'), studio = driver(page);
      await studio.load('name,count\na,1\nb,2\n');
      const csv = () => page.evaluate(() => document.querySelector('[data-export="csv"]').click());
      await offered(page, csv, 'data-studio.csv', {
        'typing into a cell': () => studio.type('A1', 'changed'),
        Undo: () => page.click('[data-undo-btn]'),
        'another sheet': () => studio.sheet('contacts'),
      });
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'data-suite',
    name: 'The SQL panel writes column names that are SQL words in quotes, and its hint can be used as it is',
    async run({ open }) {
      const session = await open(), page = await session.openTool('data-suite'), studio = driver(page);
      await studio.load('group,order,date\n1,x,2024-01-02\n2,5,2024-01-03\n');
      await page.click('[data-data-tool="sql"]');
      const names = await page.locator('[data-sql-columns]').textContent();
      assert.match(names, /^Columns: "group" \(whole numbers\), "order" \(text\), date \(dates\)\. "order" is text because of cells such as x\.$/);
      await page.fill('[data-sql]', 'SELECT upper("group") AS g FROM data');
      await page.click('[data-sql-run]');
      await says(page, /CAST\("group" AS VARCHAR\)/);
      await page.fill('[data-sql]', 'SELECT upper(CAST("group" AS VARCHAR)) AS g FROM data');
      await page.click('[data-sql-run]');
      await says(page, /^SQL returned 2 rows/);
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'data-suite',
    name: 'A table with one cell in column XFD opens at once, and every column can be reached, edited, exported and undone',
    async run({ open }) {
      const session = await open(), page = await session.openTool('data-suite'), studio = driver(page), csv = farCell(3000);
      await page.locator('[data-open]').setInputFiles({ name: 'far.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
      await says(page, /^Loaded far\.csv/, 15000);
      const fields = () => page.locator('[data-grid-body] input').count(), focused = (label) => page.waitForFunction((wanted) => document.activeElement?.getAttribute('aria-label') === wanted, label, { timeout: 30000 });
      assert.ok(await fields() < 1000, `${await fields()} fields`);
      assert.equal(await page.locator('.data-studio .data-grid').first().getAttribute('aria-colcount'), '16385');
      // The last cell, below its header.
      await studio.cell('A2').click();
      await page.keyboard.press('Control+End');
      await focused('Cell XFD3000');
      const [cell, head, view] = await page.evaluate(() => [document.activeElement, document.querySelector('[data-header="16383"]'), document.querySelector('[data-grid-scroll]')].map((node) => { const { left, right } = node.getBoundingClientRect(); return [Math.round(left), Math.round(right)]; }));
      assert.deepEqual(cell, head);
      assert.ok(cell[0] >= view[0] && cell[1] <= view[1], `${cell} in ${view}`);
      await page.keyboard.type('=SUM(A1:A3)');
      await page.keyboard.press('Enter');
      await says(page, /^XFD3000 = 6$/);
      // A step in a column that is not on the page.
      await studio.cell('XFD3000').click();
      await page.keyboard.press('Control+Home');
      await focused('Cell A1');
      assert.equal(await studio.cell('XFD3000').count(), 0);
      await studio.cell('A2').click();
      await page.keyboard.press('Shift+Tab');
      await focused('Cell XFD1');
      await page.keyboard.press('Tab');
      await focused('Cell A2');
      for (let c = 0; c < 30; c++) await page.keyboard.press('Tab');
      await focused('Cell AE2');
      // WebKit and Firefox scroll to a field a moment after Tab has reached it, and would undo the scrolling below.
      await page.waitForFunction(() => document.activeElement.getBoundingClientRect().right <= document.querySelector('[data-grid-scroll]').getBoundingClientRect().right);
      await page.evaluate(() => new Promise((done) => { let last, same = 0; const box = document.querySelector('[data-grid-scroll]'), look = () => { same = box.scrollLeft === last ? same + 1 : 0; last = box.scrollLeft; if (same < 15) requestAnimationFrame(look); else done(); }; look(); }));
      // What is typed in a field stays while the table is scrolled sideways.
      await page.evaluate(() => { document.querySelector('[data-grid-scroll]').scrollLeft = 0; });
      await studio.cell('B1').click();
      await page.keyboard.press('Control+a');
      await page.keyboard.type('typed');
      for (const share of [.5, 1, .2]) {
        await page.evaluate((at) => { const box = document.querySelector('[data-grid-scroll]'); box.scrollLeft = box.scrollWidth * at; }, share);
        await page.waitForFunction(() => {
          const box = document.querySelector('[data-grid-scroll]').getBoundingClientRect(), at = document.elementFromPoint(box.left + box.width / 2, box.bottom - 60)?.closest('td')?.querySelector('[data-cell-c]');
          return at && document.querySelector(`[data-header="${at.dataset.cellC}"]`)?.getBoundingClientRect().left === at.getBoundingClientRect().left;
        }, null, { timeout: 30000 });
      }
      assert.equal(await studio.cell('B1').inputValue(), 'typed');
      await page.keyboard.press('Tab');
      await focused('Cell C1');
      assert.ok(await fields() < 1000);
      // The file has 50 million commas, so it is compared by its checksum.
      const exports = async (lines) => {
        await page.evaluate(() => { document.querySelector('[data-export-links]').textContent = ''; document.querySelector('[data-export="csv"]').click(); });
        await page.waitForSelector('[data-export-links] a', { state: 'attached' });
        assert.equal(await page.evaluate(async () => {
          const bytes = await (await fetch(document.querySelector('[data-export-links] a').href)).arrayBuffer();
          return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
        }), createHash('sha256').update(lines.join('\n')).digest('hex'), 'the CSV file differs');
      };
      const expected = csv.trimEnd().split('\n').map((line) => line + ','.repeat(16383 - line.split(',').length + 1));
      expected[1] = expected[1].replace('Name 1', 'typed');
      const last = expected.at(-1);
      expected[expected.length - 1] = last + '6';
      await exports(expected);
      await page.click('[data-undo-btn]');
      await page.click('[data-undo-btn]');
      expected[expected.length - 1] = last;
      expected[1] = csv.split('\n')[1] + ','.repeat(16381);
      await exports(expected);
      // The lists of the columns, and the draft.
      await page.click('[data-data-tool="sort"]');
      assert.equal(await page.locator('[data-sort-col] option').count(), 16384);
      await page.click('[data-sort-desc]');
      await page.evaluate(() => document.querySelector('[data-grid-scroll]').scrollTo(0, 0));
      assert.equal(await studio.cell('B1').inputValue(), 'Name 3000');
      await page.waitForTimeout(2500);
      await page.reload();
      await says(page, /^Restored/, 15000);
      assert.equal(await studio.cell('B1').inputValue(), 'Name 3000');
      assert.match(await page.locator('[data-stats]').textContent(), /3000 rows × 16384 columns/);
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'data-suite',
    name: 'SQL over a table with one cell in column XFD leaves out the columns in between, which hold nothing',
    async run({ open }) {
      const session = await open(), page = await session.openTool('data-suite'), studio = driver(page);
      await page.locator('[data-open]').setInputFiles({ name: 'far.csv', mimeType: 'text/csv', buffer: Buffer.from(farCell(40)) });
      await says(page, /^Loaded far\.csv/, 15000);
      await page.click('[data-data-tool="sql"]');
      assert.equal(await page.locator('[data-sql-columns]').textContent(), 'Columns: No (whole numbers), Name (text), Amount (numbers), far (text). Columns without a name and without cells are left out.');
      await page.fill('[data-sql]', 'SELECT * FROM data WHERE No > 38');
      await page.click('[data-sql-run]');
      await says(page, /^SQL returned 2 rows/);
      assert.deepEqual([await studio.heads(), await studio.grid()], [['No', 'Name', 'Amount', 'far'], [['39', 'Name 39', '58.5', ''], ['40', 'Name 40', '60', '']]]);
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'data-suite',
    name: 'After pasting one cell with several lines the cursor stands behind it, in a header and in a cell',
    async run({ open }) {
      const session = await open({ context: { permissions: ['clipboard-read', 'clipboard-write'] } }), page = await session.openTool('data-suite'), studio = driver(page);
      const paste = async (text) => { await page.evaluate((copied) => navigator.clipboard.writeText(copied), text); await page.keyboard.press('Control+v'); };
      await studio.load('a,abcd\nwxyz,2\n');
      const second = async (field) => {
        await field.click();
        await field.evaluate((input) => input.setSelectionRange(1, 1));
      };
      await second(page.locator('[data-header="1"]'));
      await paste('"Z\nY"\n');
      await page.keyboard.type('!');
      assert.equal(await page.locator('[data-header="1"]').inputValue(), 'aZ\nY!bcd');
      await second(studio.cell('A1'));
      await paste('"Z\nY"\n');
      await paste('-');
      await page.keyboard.type('!');
      await page.keyboard.press('Enter');
      assert.equal(await studio.barText(), 'wZ\nY-!xyz');
      assert.deepEqual(errors(session), []);
    },
  },
  ...[false, true].map((plainHttp) => ({
    tool: 'vault-suite',
    name: `Edits in tabs that still run version 1.1.0 stand in their fields, and nothing that other tabs added is lost, ${plainHttp ? 'plain HTTP' : 'localhost'}`,
    async run({ open }) {
      const session = await open({ plainHttp }), page = await session.openTool('vault-suite');
      await createVault(page);
      await addEntry(page, 'First');
      // Another tab of this version adds an entry and is closed.
      const closed = await otherTab(session);
      await addEntry(closed, 'Second');
      await closed.waitForTimeout(300);
      await holdsStored(page, ['First', 'Second']);
      const plain = await plainTab(session), one = await oldTab(plain), two = await oldTab(plain);
      await addEntry(closed, 'Third');
      await holdsStored(page, ['First', 'Second', 'Third']);
      await closed.close();
      await shows(page, { First: '|', Second: '|', Third: '|' });
      // `one` knows nothing of the third entry and changes the second.
      const second = one.entries.find(({ title }) => title === 'Second');
      second.password = 'edited';
      await one.store();
      await shows(page, { First: '|', Second: 'edited|', Third: '|' });
      second.password = 'edited twice';
      await one.store();
      await shows(page, { First: '|', Second: 'edited twice|', Third: '|' });
      await holdsStored(page, ['First', 'Second', 'Third']);
      // `two` knows neither the third entry nor what `one` has done.
      two.entries.unshift({ id: 'made-by-two', title: 'Fourth', username: '', password: 'pw', url: '', category: '', notes: '', totpSecret: '' });
      await two.store();
      await shows(page, { First: '|', Second: 'edited twice|', Third: '|', Fourth: 'pw|' });
      // What such a tab deletes is gone.
      two.entries = two.entries.filter(({ title }) => title !== 'First');
      await two.store();
      await shows(page, { Second: 'edited twice|', Third: '|', Fourth: 'pw|' });
      const stored = await holdsStored(page, ['Second', 'Third', 'Fourth']);
      assert.ok(stored.some(({ password }) => password === 'edited twice'));
      await page.reload();
      await unlock(page);
      await shows(page, { Second: 'edited twice|', Third: '|', Fourth: 'pw|' });
      assert.deepEqual(errors(session), []);
    },
  })),
  {
    tool: 'vault-suite',
    name: 'The last changes of a tab that was closed for good come back with the next unlocking, also a day later',
    async run({ open }) {
      const session = await open(), page = await session.openTool('vault-suite');
      await createVault(page);
      await addEntry(page, 'First');
      const plain = await plainTab(session), stored = () => plain.evaluate((name) => localStorage.getItem(name), BLOB);
      await page.waitForTimeout(500);
      const before = await stored();
      await addEntry(page, 'Last');
      await page.goto('about:blank');
      await page.close();
      assert.notEqual(await stored(), before);
      // Another tab stored what it had read before, in the same moment. A damaged note does no harm.
      await plain.evaluate(([name, text]) => {
        localStorage.setItem(name, text);
        for (const key of Object.keys(localStorage)) if (key.startsWith('localkit-left:')) localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)), time: Date.now() - 864e5 }));
        localStorage.setItem('localkit-left:main:broken', '{broken');
      }, [BLOB, before]);
      const next = await session.context.newPage();
      await next.goto(session.origin + '/#/tool/vault-suite');
      await next.evaluate(() => sessionStorage.setItem('localkit-vault-left', '{broken'));
      await unlock(next);
      await shows(next, { First: '|', Last: '|' });
      await holdsStored(plain, ['First', 'Last']);
      await next.waitForFunction(() => sessionStorage.getItem('localkit-vault-left') === null && !Object.keys(localStorage).some((key) => key.startsWith('localkit-left:')));
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'vault-suite',
    name: 'The last changes of a closed tab come back in another tab in which the vault is open',
    async run({ open }) {
      const session = await open(), page = await session.openTool('vault-suite');
      await createVault(page);
      await addEntry(page, 'First');
      const other = await otherTab(session), plain = await plainTab(session), stored = () => plain.evaluate((name) => localStorage.getItem(name), BLOB);
      await other.waitForTimeout(500);
      const before = await stored();
      await addEntry(other, 'Last');
      await other.goto('about:blank');
      await plain.evaluate(([name, text]) => localStorage.setItem(name, text), [BLOB, before]);
      await shows(page, { First: '|', Last: '|' }, 20000);
      await holdsStored(plain, ['First', 'Last']);
      await plain.waitForFunction(() => !Object.keys(localStorage).some((key) => key.startsWith('localkit-left:')));
      // A note goes by itself when the vault in the browser holds everything, and with the vault.
      await addEntry(page, 'Mine');
      await page.click('[data-lock-top]');
      assert.deepEqual((await notes(page)).length, 1);
      await plain.waitForFunction(() => !Object.keys(localStorage).some((key) => key.startsWith('localkit-left:')), null, { timeout: 15000 });
      assert.deepEqual(errors(session), []);
    },
  },
  ...[false, true].map((plainHttp) => ({
    tool: 'gif-editor',
    name: `Projects just begun are there again when the browser ended the tab before it could do anything, ${plainHttp ? 'plain HTTP' : 'localhost'}`,
    async run({ open }) {
      const session = await open({ plainHttp, init: endedTab });
      for (const [tool, input, make, begun, back] of [
        ['gif-editor', '[data-gif-file]', (page) => gifFile(page, 'a.gif', 4, 120, 80), () => document.querySelectorAll('.frame-card').length === 4, /^Restored/],
        ['social-suite', '[data-subject]', (page) => picture(page, 'subject.png', '#0000c0', 900, 700), () => /^Subject loaded/.test(document.querySelector('#tool-widget [role=status]').textContent), /^Restored your autosaved design\.$/],
        ['audio-suite', '[data-add-tracks]', () => wavFile('one.wav', 1), () => /^Added/.test(document.querySelector('#tool-widget [role=status]').textContent), /^Restored/],
      ]) {
        const page = await session.context.newPage(), given = await make(session.page);
        await page.goto(`${session.origin}/?ended#/tool/${tool}`);
        await page.locator(`#tool-widget ${input}`).setInputFiles(given);
        await page.waitForFunction(begun);
        await page.waitForTimeout(400);
        await page.close();
        const next = await session.context.newPage();
        await next.goto(`${session.origin}/#/tool/${tool}`);
        await next.waitForFunction(() => document.querySelector('#tool-widget :not([data-studio-wait]) > [role=status]')?.textContent);
        await says(next, back);
        await next.close();
      }
      assert.deepEqual(errors(session), []);
    },
  })),
  {
    tool: 'image-editor',
    name: 'The minimap shows fine lines as an even gray and follows each stroke, also in browsers that skip pixels, such as Firefox and Safari',
    async run({ open }) {
      const it = await editor((options) => open({ ...options, init: withoutSmoothing })), { page } = it;
      await it.open(png('lines.png', '-size', '4x1', 'xc:white', '-fill', 'black', '-draw', 'point 1,0 point 2,0', '-write', 'mpr:tile', '+delete', '-size', '1200x1000', 'tile:mpr:tile', '-type', 'TrueColor'));
      await it.zoom(25);
      const map = () => page.evaluate(() => { const canvas = document.querySelector('[data-minimap]'); return [...canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.filter((_, i) => i % 4 === 0)]; });
      const gray = (list, x, y) => list[y * 300 + x];
      await page.waitForFunction(() => document.querySelector('[data-minimap]').getContext('2d').getImageData(150, 130, 1, 1).data[0] < 250); // no longer the picture before
      const first = await map(), row = Array.from({ length: 200 }, (_, i) => gray(first, 50 + i, 130));
      assert.ok(row.every((value) => value > 90 && value < 165), `${Math.min(...row)} to ${Math.max(...row)}`);
      // One stroke. The rest stays as it was, and drawing everything again gives the same minimap.
      await it.set('[data-brush-size]', 60, ['input']);
      await it.tool('brush');
      await it.drag([300, 300], [600, 500]);
      await page.waitForFunction((before) => { const list = document.querySelector('[data-minimap]').getContext('2d').getImageData(112, 104, 1, 1).data; return Math.abs(list[0] - before) > 40; }, gray(first, 112, 104), { timeout: 30000 });
      // The end of the stroke comes with one of the next pictures of the screen.
      await page.evaluate(() => new Promise((done) => { let left = 5; const next = () => (left-- ? requestAnimationFrame(next) : done()); next(); }));
      const stroked = await map();
      assert.ok(Array.from({ length: 200 }, (_, i) => Math.abs(gray(stroked, 50 + i, 230) - gray(first, 50 + i, 230))).every((off) => off === 0));
      for (let i = 0; i < 2; i++) await page.locator('[data-layer-vis]').first().click();
      const whole = await map(), largest = stroked.reduce((most, value, i) => Math.max(most, Math.abs(value - whole[i])), 0);
      assert.ok(largest <= 12, `${largest} of 255`);
      it.clean();
    },
  },
  {
    tool: 'video-suite',
    name: 'The picture of a clip shows fine lines as an even gray, also in browsers that skip pixels, such as Firefox and Safari',
    async run({ open }) {
      const session = await open({ init: skippingVideo }), page = await session.openTool('video-suite');
      const clip = toolCommand('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', "color=black:s=1280x720:r=10:d=1,geq=lum='if(mod(floor((X+1)/2),2),235,16)':cb=128:cr=128", '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '4', '-pix_fmt', 'yuv420p', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', '-']);
      await page.locator('[data-add-clips]').setInputFiles({ name: 'clip.mp4', mimeType: 'video/mp4', buffer: clip });
      await page.waitForSelector('[data-clip="0"] img', { state: 'attached' });
      const [low, high] = await page.locator('[data-clip="0"] img').evaluate(async (image) => {
        await image.decode();
        const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
        canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
        ctx.drawImage(image, 0, 0);
        const values = [...ctx.getImageData(10, 10, canvas.width - 20, canvas.height - 20).data].filter((_, i) => i % 4 === 0);
        return [Math.min(...values), Math.max(...values)];
      });
      assert.ok(low > 90 && high < 165, `${low} to ${high}`);
      assert.deepEqual(errors(session), []);
    },
  },
  { tool: 'vector-suite', name: 'A drawing with padding or a border on its svg element looks as in the browser', run: inVector(framedDrawings) },
  { tool: 'vector-suite', name: 'Reused shapes get the colors that the browser gives them, whatever lies around the original', run: inVector(reusedDrawings) },
  {
    tool: 'svg-optimizer',
    name: 'Reused shapes keep the colors that the browser gives them, whatever lies around the original',
    async run({ open }) {
      const session = await open(), page = await session.openTool('svg-optimizer'), wrong = [];
      for (const [name, input] of Object.entries(reusedDrawings)) {
        const { text } = await session.runTool('svg-optimizer', { input }), count = await differing(page, input, text);
        if (count > 160) wrong.push(`${name}: ${count} pixels`);
      }
      assert.deepEqual(wrong, []);
    },
  },
];
