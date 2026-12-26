// Small things in Data, Vector, Audio, Video and Vault Studio: cells, separators and pasting, shapes that are not
// finished, panning, status lines, and the undo of the browser in the Vault.
import assert from 'node:assert/strict';
import { wholePixels } from '../other-browsers.mjs';
import { driver } from './data-studio-grid.mjs';

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const statusOf = (page) => page.locator('#tool-widget [role=status]').first().textContent();
const says = (page, pattern, timeout = 30000) =>
  page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#tool-widget [role=status]')?.textContent || ''), pattern.source, { timeout })
    .catch(async () => assert.fail(`The status line says "${await statusOf(page)}" instead of ${pattern}`));
const errors = (session) => session.log.filter((line) => line.startsWith('pageerror'));
// A choice in a menu with the mouse, as a person makes it.
const menu = async (page, name, action) => {
  await page.locator(`#tool-widget [data-menu="${name}"]`).click();
  await page.locator(`#tool-widget [data-menu-action="${action}"]`).click();
};
const openMenus = (page) => page.locator('#tool-widget .menu-list:visible').count();
const withData = (test, options) => async ({ open }) => {
  const session = await open(options), page = await session.openTool('data-suite');
  await page.waitForSelector('[data-cell-r="0"]');
  await test(page, driver(page));
  assert.deepEqual(errors(session), []);
};
const paste = async (page, text) => {
  await page.evaluate((copied) => navigator.clipboard.writeText(copied), text);
  await page.keyboard.press('Control+v');
};
const clipboard = { context: { permissions: ['clipboard-read', 'clipboard-write'] } };

// ---- Vector Studio
const vector = async (open) => {
  const session = await open(), page = await session.openTool('vector-suite'), stage = page.locator('[data-stage]');
  return {
    session, page,
    pick: (tool) => page.locator(`[data-vector-tool="${tool}"]`).click(),
    tool: () => page.locator('[data-vector-tool][aria-pressed=true]').getAttribute('data-vector-tool'),
    rows: () => page.locator('[data-el-row]').count(),
    properties: () => page.locator('[data-props]').innerText(),
    async click(...places) {
      await stage.scrollIntoViewIfNeeded();
      const box = await stage.boundingBox();
      for (const [x, y] of places) await page.mouse.click(box.x + x / 800 * box.width, box.y + y / 600 * box.height);
    },
    async svg() {
      await page.evaluate(() => { document.querySelector('[data-export-link]').innerHTML = ''; document.querySelector('[data-export-svg]').click(); });
      await page.waitForSelector('[data-export-link] a', { state: 'attached' });
      const text = await page.evaluate(async () => (await fetch(document.querySelector('[data-export-link] a').href)).text());
      return text.split('\n').slice(1, -1).filter(Boolean);
    },
  };
};

// ---- Audio Studio
function wav(name, seconds, sample) {
  const frames = seconds * 44100, count = [sample(0)].flat().length, buffer = Buffer.alloc(44 + frames * count * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + frames * count * 2, 4);
  buffer.write('WAVEfmt ', 8);
  [[16, 16, 4], [1, 20, 2], [count, 22, 2], [44100, 24, 4], [88200 * count, 28, 4], [count * 2, 32, 2], [16, 34, 2]].forEach(([value, at, size]) => buffer.writeUIntLE(value, at, size));
  buffer.write('data', 36);
  buffer.writeUInt32LE(frames * count * 2, 40);
  for (let i = 0; i < frames; i++) [sample(i / 44100)].flat().forEach((value, channel) => buffer.writeInt16LE(Math.round(value * 32767), 44 + (i * count + channel) * 2));
  return { name, mimeType: 'audio/wav', buffer };
}
const tone = (time) => 0.5 * Math.sin(2 * Math.PI * 441 * time);
const addSound = async (page, file) => {
  await page.locator('[data-add-tracks]').setInputFiles(file);
  await page.waitForFunction(() => document.querySelectorAll('[data-track-row]').length === 1);
};
const peaksAt = async (page, pan) => {
  await page.locator('[data-pan]').evaluate((field, value) => { field.value = value; for (const type of ['input', 'change']) field.dispatchEvent(new Event(type, { bubbles: true })); }, String(pan));
  await page.evaluate(() => { document.querySelectorAll('[data-export-link] a').forEach((link) => link.remove()); document.querySelector('[data-menu-action="exp:wav"]').click(); });
  await page.locator('[data-export-link] a').waitFor({ state: 'attached', timeout: 60000 });
  const [bytes, count] = await page.locator('[data-export-link] a').evaluate(async (link) => {
    const view = new DataView(await (await fetch(link.href)).arrayBuffer()), most = [0, 0];
    for (let i = 0; 44 + i * 2 < view.byteLength; i++) most[i % 2] = Math.max(most[i % 2], Math.abs(view.getInt16(44 + i * 2, true)) / 32768);
    return [most, view.getUint16(22, true)];
  });
  assert.equal(count, 2);
  return bytes.map((value) => Number(value.toFixed(2)));
};

// ---- Vault
const createVault = async (page) => {
  await page.click('[data-create-open]');
  await page.fill('[data-new-master]', 'correct horse');
  await page.fill('[data-confirm-master]', 'correct horse');
  await page.click('[data-create]');
  await says(page, /unlocked/);
  await page.click('[data-add-entry]');
  await page.waitForSelector('[data-entry]');
};

export const checks = [
  {
    tool: 'data-suite',
    name: 'The field of a cell fills its column, so that a result with 15 digits has room',
    run: withData(async (page, studio) => {
      await studio.load('a,b\n123456789012345,=A1\n');
      const [field, column] = await studio.cell('B1').evaluate((input) => [input, input.parentElement].map((node) => node.getBoundingClientRect().width));
      assert.ok(column > 200 && field > column - 8, `${field} of ${column} px`);
      assert.equal(await studio.cell('B1').inputValue(), '123456789012345');
    }, { context: { viewport: { width: 1280, height: 800 } } }),
  },
  {
    tool: 'data-suite',
    name: 'Another separator splits the file again after Undo and Redo, but not after an edit',
    run: withData(async (page, studio) => {
      await studio.load('a;b,c\n1;2,3\n');
      const choose = (value) => page.locator('[data-separator]').evaluate((field, next) => { field.value = next; field.dispatchEvent(new Event('change', { bubbles: true })); }, value), comma = [['a;b', 'c'], ['1;2', '3']];
      const shown = async () => [await studio.heads(), ...await studio.grid()];
      const auto = await shown();
      await choose(';');
      const semicolon = [['a', 'b,c'], ['1', '2,3']];
      assert.deepEqual(await shown(), semicolon);
      await page.click('[data-undo-btn]');
      assert.deepEqual(await shown(), auto);
      await choose('|');
      assert.deepEqual(await shown(), [['a;b,c'], ['1;2,3']]);
      assert.match(await statusOf(page), /^Loaded table\.csv/);
      await page.click('[data-undo-btn]');
      assert.deepEqual(await shown(), auto);
      await page.click('[data-redo-btn]');
      await choose(',');
      assert.deepEqual(await shown(), comma);
      await studio.type('A1', 'edited');
      await choose(';');
      assert.deepEqual(await shown(), [['a;b', 'c'], ['edited', '3']]);
      assert.match(await statusOf(page), /^The next CSV or TSV file/);
      await page.click('[data-undo-btn]');
      await choose('|');
      assert.deepEqual(await shown(), [['a;b,c'], ['1;2,3']]);
    }),
  },
  {
    tool: 'data-suite',
    name: 'A copied column that is pasted into a header fills the header and the cells below',
    run: withData(async (page, studio) => {
      await studio.load('a,b\n1,2\n3,4\n');
      const header = page.locator('[data-header="0"]');
      await header.click();
      await page.keyboard.press('Control+a');
      await page.keyboard.type('half');
      await paste(page, 'K\nx\ny\nz\n');
      assert.deepEqual([await studio.heads(), await studio.grid()], [['K', 'b'], [['x', '2'], ['y', '4'], ['z', '']]]);
      assert.equal(await studio.focused(), 'Header A');
      await page.keyboard.press('Control+z');
      assert.deepEqual([await studio.heads(), await studio.grid()], [['half', 'b'], [['1', '2'], ['3', '4']]]);
      await page.keyboard.press('Control+z');
      assert.deepEqual(await studio.heads(), ['a', 'b']);
      // One cell goes to the cursor, also one that a spreadsheet puts in quotes because of its line break.
      await page.locator('[data-header="1"]').click();
      await page.keyboard.press('End');
      await paste(page, 'c');
      await page.keyboard.press('Tab');
      assert.deepEqual([await studio.heads(), await studio.grid()], [['a', 'bc'], [['1', '2'], ['3', '4']]]);
      await page.locator('[data-header="1"]').click();
      await page.keyboard.press('End');
      await paste(page, '"d\ne"\n');
      assert.deepEqual([await studio.heads(), await studio.grid()], [['a', 'bcd\ne'], [['1', '2'], ['3', '4']]]);
    }, clipboard),
  },
  {
    tool: 'data-suite',
    name: 'SQL with a text function on a column of numbers says how to write it',
    timeout: 120000,
    run: withData(async (page, studio) => {
      await studio.load('Month,Units,Day\nJan,120,2024-03-05\nFeb,98,2024-04-05\n');
      await page.click('[data-data-tool="sql"]');
      const query = async (text) => {
        await page.evaluate((sql) => {
          document.querySelector('[data-sql-replace]').checked = false;
          document.querySelector('[data-sql]').value = sql;
          document.querySelector('[data-sql-run]').click();
        }, text);
        await says(page, /^SQL/, 90000);
        const answer = await statusOf(page);
        await page.evaluate(() => { document.querySelector('#tool-widget [role=status]').textContent = ''; });
        return answer;
      };
      assert.equal(await query("SELECT * FROM data WHERE Units LIKE '1%'"), 'SQL failed: Units has whole numbers. For text functions write CAST(Units AS VARCHAR).');
      assert.equal(await query('SELECT Units, length(Day) FROM data'), 'SQL failed: Day has dates. For text functions write CAST(Day AS VARCHAR).');
      assert.equal(await query("SELECT * FROM data WHERE Units <> ''"), 'SQL failed: Units has whole numbers. To find empty cells write Units IS NULL.');
      assert.match(await query("SELECT * FROM data WHERE CAST(Units AS VARCHAR) LIKE '1%'"), /^SQL returned 1 row\./);
    }),
  },
  {
    tool: 'vector-suite',
    name: 'Enter finishes a polygon after Undo was chosen in the menu, and opens the menu when none is drawn',
    async run({ open }) {
      const { session, page, pick, click, tool, rows, svg } = await vector(open);
      await pick('polygon');
      await click([100, 100], [300, 100], [300, 300], [100, 300]);
      await menu(page, 'Edit', 'undo');
      await page.keyboard.press('Enter');
      assert.deepEqual([await tool(), await openMenus(page), await rows()], ['select', 0, 1]);
      assert.match((await svg())[0], /<polygon points="[^" ]+ [^" ]+ [^" ]+"/);
      // With the keyboard, Enter works on the menu button as on every other button.
      await page.locator('[data-menu="Edit"]').focus();
      await page.keyboard.press('Enter');
      assert.equal(await openMenus(page), 1);
      await page.keyboard.press('Escape');
      await pick('polygon');
      await click([400, 100], [500, 100], [500, 300], [400, 300]);
      await page.locator('[data-menu="Edit"]').focus();
      for (const key of ['ArrowDown', 'Enter', 'Enter']) await page.keyboard.press(key);
      assert.deepEqual([await tool(), await openMenus(page)], ['polygon', 1]);
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'vector-suite',
    name: 'Properties and Elements show a polygon while it is drawn, as they do with the Pen',
    async run({ open }) {
      const { session, page, pick, click, rows, properties, svg } = await vector(open);
      for (const [shape, name] of [['polygon', 'Polygon'], ['pen', 'Path']]) {
        await pick(shape);
        for (const [i, place] of [[100, 100], [300, 100], [300, 300]].entries()) {
          await click(place);
          assert.equal(await rows(), 1, `${shape}, point ${i + 1}`);
          assert.ok((await properties()).includes(name), `${shape}, point ${i + 1}`);
        }
        assert.match(await properties(), wholePixels ? /\b(?:199|200|201)×(?:199|200|201)\b/ : /200×200/);
        await page.keyboard.press('Enter');
        assert.equal((await svg()).length, 1);
        await page.locator('[data-el-del]').click();
      }
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'vector-suite',
    name: 'A shape that has only been begun cannot be duplicated or converted, and can be finished',
    async run({ open }) {
      const { session, page, pick, click, rows, svg } = await vector(open);
      const said = [];
      for (const [name, action] of [['Edit', 'dup'], ['Element', 'topath']]) {
        await pick('polygon');
        await click([400, 300]);
        await menu(page, name, action);
        said.push(await statusOf(page));
        await page.keyboard.press('v');
        assert.deepEqual([await rows(), await svg()], [0, []], action);
      }
      assert.deepEqual(said, Array(2).fill('Add more points first. A polygon needs three.'));
      await pick('polygon');
      await click([100, 100]);
      await page.locator('[data-el-dup]').click();
      await click([300, 100], [300, 300]);
      await page.keyboard.press('Enter');
      const [line, ...others] = await svg();
      assert.match(line, /<polygon points="[^" ]+ [^" ]+ [^" ]+"/);
      assert.deepEqual(others, []);
      await menu(page, 'Edit', 'dup');
      assert.equal((await svg()).length, 2);
      await menu(page, 'Element', 'topath');
      assert.match((await svg())[1], /^<path /);
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'vector-suite',
    name: 'The switch No stroke is on while an outline has no width',
    async run({ open }) {
      const { session, page, pick, click, svg } = await vector(open);
      const isOff = () => page.locator('[data-pr-no-stroke]').isChecked(), flip = () => page.locator('[data-pr-no-stroke]').evaluate((node) => node.click());
      const width = page.locator('[data-pr-sw]');
      await pick('text');
      await click([100, 200]);
      const [before] = await svg();
      assert.doesNotMatch(before, /stroke/);
      assert.equal(await isOff(), true);
      await flip();
      assert.match((await svg())[0], /stroke-width="1"/);
      assert.equal(await isOff(), false);
      await flip();
      assert.deepEqual(await svg(), [before]);
      await width.fill('3');
      assert.equal(await isOff(), false);
      await width.fill('0');
      assert.deepEqual([await isOff(), await svg()], [true, [before]]);
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'audio-suite',
    name: 'Panning moves a mono sound without making it louder, also when a file has it on both channels',
    async run({ open }) {
      for (const [name, sample] of [['mono', tone], ['both', (time) => [tone(time), tone(time)]]]) {
        const page = await (await open()).openTool('audio-suite');
        await addSound(page, wav(`${name}.wav`, 1, sample));
        for (const [pan, expected] of [[0, [.5, .5]], [50, [.35, .5]], [100, [0, .5]], [-100, [.5, 0]]]) assert.deepEqual(await peaksAt(page, pan), expected, `${name}, pan ${pan}`);
      }
    },
  },
  {
    tool: 'audio-suite',
    name: 'The status line says when the mix was stopped and when it has ended, and keeps other messages',
    async run({ open }) {
      const session = await open(), page = await session.openTool('audio-suite');
      await addSound(page, wav('tone.wav', 4, tone));
      const play = async () => { await page.click('[data-play]'); await says(page, /^Playing mix/); };
      await play();
      await page.click('[data-stop]');
      assert.equal(await statusOf(page), 'Stopped.');
      await play();
      await says(page, /^The mix has ended\.$/);
      await play();
      await menu(page, 'Edit', 'dup');
      const other = await statusOf(page);
      assert.doesNotMatch(other, /^Playing/);
      await page.click('[data-stop]');
      assert.equal(await statusOf(page), other);
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'video-suite',
    name: 'The list of shortcuts says that Left and Right select another clip on a card',
    async run({ open }) {
      const page = await (await open()).openTool('video-suite');
      await menu(page, 'Help', 'shortcuts');
      assert.match(await statusOf(page), /Left or Right Select another clip, on a card of the timeline/);
    },
  },
  {
    tool: 'vault-suite',
    name: 'Ctrl+Z in a field of an entry takes back a run of typing and not one letter',
    async run({ open }) {
      const session = await open(), page = await session.openTool('vault-suite');
      await createVault(page);
      for (const name of ['title', 'password', 'notes']) {
        const field = page.locator(`[data-entry] [data-f=${name}]`), before = await field.inputValue();
        await field.focus();
        await page.keyboard.press('End');
        await page.keyboard.type('one two three', { delay: 20 });
        await page.keyboard.press('Control+z');
        assert.equal(await field.inputValue(), before, name);
      }
      assert.deepEqual(errors(session), []);
    },
  },
  {
    tool: 'vault-suite',
    name: 'A file that does not fit into full storage is named, also when other changes wait',
    async run({ open }) {
      const session = await open(), page = await session.openTool('vault-suite');
      await createVault(page);
      await wait(600);
      await page.evaluate(() => {
        for (let size = 1 << 20, i = 0; size >= 1;) try { localStorage.setItem('filler' + i++, 'x'.repeat(size)); } catch { size >>= 1; }
      });
      await page.fill('[data-entry] [data-f=notes]', 'waits '.repeat(100));
      await says(page, /^Browser storage is full/);
      await page.setInputFiles('[data-add-file]', { name: 'a.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(5000) });
      await says(page, /^a\.bin was not added\. Browser storage is full\. Your last changes are kept/);
      assert.equal(await page.locator('[data-file-row]').count(), 0);
      await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('filler')).forEach((key) => localStorage.removeItem(key)));
      await page.fill('[data-entry] [data-f=url]', 'https://example.com');
      await says(page, /^Your changes are stored/);
      assert.deepEqual(errors(session), []);
    },
  },
  ...[false, true].map((plainHttp) => ({
    tool: 'vault-suite',
    name: `Changes from right before a reload come back when another tab has replaced them, ${plainHttp ? 'plain HTTP' : 'localhost'}`,
    async run({ open }) {
      const session = await open({ plainHttp }), page = await session.openTool('vault-suite');
      const stored = () => page.evaluate(() => localStorage.getItem('localkit:vault-suite-blob'));
      const left = () => page.evaluate(() => { const key = Object.keys(localStorage).find((name) => name.startsWith('localkit-left:')); return key ? localStorage.getItem(key) : null; });
      const change = (text) => page.evaluate((notes) => {
        const [first, second] = document.querySelectorAll('[data-entry]'), type = (name, value) => {
          const field = first.querySelector(`[data-f=${name}]`);
          field.value = value;
          field.dispatchEvent(new Event('input', { bubbles: true }));
        };
        type('notes', notes);
        second?.querySelector('[data-del-entry]').click();
      }, text);
      const unlock = async () => {
        await page.fill('[data-master]', 'correct horse');
        await page.click('[data-unlock]');
        await page.waitForSelector('[data-vault-layout]:not([hidden])');
        await wait(500);
        return page.locator('[data-entry] [data-f=notes]').evaluateAll((fields) => fields.map((field) => field.value));
      };
      await createVault(page);
      await page.click('[data-add-entry]');
      await page.fill('[data-entry] [data-f=url] >> nth=0', 'https://example.com');
      await wait(1000);
      const before = await stored();
      await change('typed at last');
      await page.reload();
      assert.notEqual(await stored(), before);
      // The other tab stores what it has read before, as when both store in the same moment.
      await page.evaluate((text) => localStorage.setItem('localkit:vault-suite-blob', text), before);
      assert.doesNotMatch(await left(), /typed at last/);
      assert.deepEqual(await unlock(), ['typed at last']);
      assert.equal(await left(), null);
      await page.reload();
      assert.deepEqual(await unlock(), ['typed at last']);
      // Nothing was lost this time, and what is stored now counts.
      await change('and again');
      await page.reload();
      assert.deepEqual(await unlock(), ['and again']);
      // Erasing in another tab counts too.
      await change('third');
      await page.click('[data-lock-top]');
      assert.notEqual(await left(), null);
      const other = await session.context.newPage();
      other.on('dialog', (dialog) => dialog.accept());
      await other.goto(session.origin + '/#/settings');
      await other.click('[data-action="erase"]');
      await page.waitForFunction(() => !Object.keys(localStorage).some((name) => name.startsWith('localkit-left:') || name === 'localkit:vault-suite-blob'));
      assert.deepEqual(errors(session), []);
    },
  })),
];
