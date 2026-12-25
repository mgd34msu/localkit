// Text, Document, PDF and Social Studio, the Image Editor and the widgets: download links that follow the work, results
// of a chain, zoom, page numbers, fonts, crops of turned pages, word counts, and drafts after erasing.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { exportedFile } from '../browser.mjs';
import { editor, plain } from '../image-editor-page.mjs';
import { gifFile } from '../gif-samples.mjs';
import { hasInk, render, words } from '../pdf-read.mjs';
import { file, letter, picture, studio } from './pdf-studio.mjs';

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const at = (page, selector) => page.locator(`#tool-widget ${selector}`).first();
const press = (page, selector) => at(page, selector).evaluate((node) => node.click());
const set = (page, selector, value) => at(page, selector).evaluate((node, value) => {
  if (node.type === 'checkbox') node.checked = value; else node.value = value;
  for (const type of ['input', 'change']) node.dispatchEvent(new Event(type, { bubbles: true }));
}, value);
const statusOf = (page) => at(page, '[role=status]').textContent();
async function until(read, accept, label, timeout = 15000) {
  const end = Date.now() + timeout;
  let value;
  do {
    value = await read();
    if (accept(value)) return value;
    await wait(60);
  } while (Date.now() < end);
  assert.fail(`${label}; last seen: ${JSON.stringify(value)?.slice(0, 300)}`);
}
const says = (page, pattern, timeout) => until(() => statusOf(page), (text) => pattern.test(text), `the status line does not say ${pattern}`, timeout);
const links = (page) => page.locator('#tool-widget a[download]').count();
const offered = async (page) => until(() => links(page), (count) => count > 0, 'no download link is shown', 40000).catch(async (error) => assert.fail(`${error.message}; the status line says "${await statusOf(page)}"`));
const gone = (page, change) => until(() => links(page), (count) => !count, `the link of the older file is still there after: ${change}`);
const text = (name, contents, mimeType = 'text/plain') => ({ name, mimeType, buffer: Buffer.from(contents) });
const quiet = { init: () => { HTMLAnchorElement.prototype.click = function () {}; } }; // The link stays, nothing is downloaded.
const run = (page) => page.locator('#tool-form #run').first().click();
const errors = (session) => session.log.filter((line) => line.startsWith('pageerror'));
// Types like a person, then presses a button that leaves the focus in the field, as phones do.
const typeInto = async (page, selector, value) => { await at(page, selector).click(); await page.keyboard.press('Control+a'); await page.keyboard.type(value); };
const keptFiles = (page, tool) => page.evaluate((id) => JSON.parse(localStorage.getItem('localkit:your-files') || '[]').filter((row) => row.tool === id).map((row) => row.name), tool);
const media = (...args) => execFileSync('ffmpeg', ['-v', 'error', ...args, 'pipe:1'], { maxBuffer: 2 ** 26 });
const sound = (seconds) => media('-f', 'lavfi', '-i', `sine=duration=${seconds}:sample_rate=8000`, '-f', 'wav');
const film = (seconds) => media('-f', 'lavfi', '-i', `testsrc=size=64x48:rate=10:duration=${seconds}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4');
const lengthOf = async (page) => {
  const bytes = Buffer.from(await at(page, 'a[download]').evaluate(async (link) => Array.from(new Uint8Array(await (await fetch(link.href)).arrayBuffer()))));
  return Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'packet=pts_time,duration_time', '-of', 'csv=p=0', 'pipe:0'], { input: bytes }).toString().trim().split('\n').map((line) => line.split(',').slice(0, 2).map(Number)).reduce((most, [start, length]) => Math.max(most, start + length), 0));
};
const check = (tool, name, run, timeout = 120000) => ({ tool, name, timeout, run });

export const checks = [
  check('text-suite', 'Text Studio opens every kind of text that a tool before it makes', async ({ open }) => {
    const { page, openTool } = await open();
    for (const [id, input, wanted] of [['json-to-xml', '{"note":"first"}', /<note>first<\/note>/], ['toml-to-yaml', 'note = "second"', /^note: "?second/]]) {
      await openTool(id + '?chain=text-suite');
      await at(page, '[data-editor], textarea').waitFor();
      await page.locator('#tool-form textarea').first().fill(input);
      await run(page);
      await until(() => page.locator('#tool-widget textarea').first().inputValue(), (value) => wanted.test(value), `the result of ${id} does not arrive`);
    }
    // Files whose type the browser does not know go by their name, and a picture is still refused.
    const takes = await at(page, '[data-open]').evaluate((input) => ['.yml', '.toml', '.ini', '.sql', '.srt', '.ics', '.sh', '.log'].filter((ending) => !input.accept.split(',').includes(ending)));
    assert.deepEqual(takes, []);
    await openTool('images-to-pdf?chain=text-suite');
    await page.locator('#tool-form [name="files"]').setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: picture('-size', '40x40', 'xc:red', 'png:-') });
    await run(page);
    await until(() => page.locator('body').innerText(), (seen) => /Text Studio cannot open the result/.test(seen), 'nothing says that a PDF is no text');
    assert.equal(await page.locator('#tool-widget textarea').first().inputValue(), 'note: second\n');
  }),
  check('document-suite', 'Document Studio takes the link away as soon as the document is changed', async ({ open }) => {
    const { page, openTool } = await open(quiet);
    await openTool('document-suite');
    const generate = async () => { await press(page, '[data-generate]'); await offered(page); };
    await at(page, '[data-item-desc="0"]').fill('first description');
    await generate();
    await at(page, '[data-item-desc="0"]').fill('second description');
    await gone(page, 'typing in an item');
    await generate();
    await press(page, '[data-undo-btn]');
    await gone(page, 'Undo');
    await generate();
    await press(page, '[data-add-item]');
    await gone(page, 'Add item');
    await at(page, '[data-item-desc="1"]').fill('something else');
    await generate();
    await set(page, '[data-landscape]', true);
    await gone(page, 'Landscape');
    // The first page is only shown, so the file stays.
    await generate();
    await press(page, '[data-preview]');
    await until(() => at(page, '[data-preview-canvas]').isVisible(), Boolean, 'the first page is not shown', 40000);
    assert.ok(await links(page) > 0, 'the link is gone although nothing was changed');
  }),
  check('document-suite', 'Leaving a field after the file was made is no change of the document', async ({ open }) => {
    const { page, openTool } = await open(quiet);
    await openTool('document-suite');
    for (const [button, done] of [['[data-generate]', /^Generated Invoice PDF/], ['[data-export-pack]', /^Generated \d+ monthly/], ['[data-export-spec]', /^Spec downloaded/]]) {
      await typeInto(page, '[data-item-desc="0"]', 'typed before ' + button);
      await press(page, button);
      if (button !== '[data-export-spec]') await page.keyboard.press('Tab'); // while the file is being made
      await says(page, done, 60000);
      assert.ok(await links(page) > 0, `no link after ${button}`);
      await at(page, '[data-item-desc="0"]').click();
      await page.keyboard.press('Tab');
      await wait(100);
      assert.ok(await links(page) > 0, `the link of ${button} is gone although nothing was changed`);
    }
    await typeInto(page, '[data-item-desc="0"]', 'the last text');
    await press(page, '[data-export-spec]');
    await page.keyboard.press('Tab');
    await wait(100);
    assert.ok(await links(page) > 0, 'the link of the spec is gone although nothing was changed');
    await press(page, '[data-undo-btn]');
    assert.match(await at(page, '[data-item-desc="0"]').inputValue(), /^typed before/);
  }),
  check('document-suite', 'Download spec saves the file at once', async ({ open }) => {
    const { page, openTool } = await open();
    await openTool('document-suite');
    await at(page, '[data-notes]').fill('Pay within ten days');
    const download = page.waitForEvent('download', { timeout: 30000 }).catch(() => assert.fail('Nothing is downloaded'));
    await press(page, '[data-export-spec]');
    assert.equal((await download).suggestedFilename(), 'document-spec.json');
  }),
  check('text-suite', 'Text Studio saves the file at once and takes the link away as soon as the text is changed', async ({ open }) => {
    const { page, openTool } = await open();
    await openTool('text-suite');
    const area = page.locator('#tool-widget textarea').first();
    const save = async () => { await press(page, '[data-menu-action="save:txt"]'); await offered(page); };
    await area.fill('first version');
    const saved = page.waitForEvent('download', { timeout: 30000 }).catch(() => assert.fail('Nothing is downloaded'));
    await save();
    assert.match((await saved).suggestedFilename(), /\.txt$/);
    await says(page, /^Saved /);
    await area.pressSequentially(' and more');
    await gone(page, 'typing');
    await save();
    await set(page, '[data-line-ending]', 'CRLF');
    await gone(page, 'other line endings');
    await save();
    await press(page, '[data-menu-action="tf:Uppercase"]');
    await gone(page, 'a change from the menu');
  }),
  check('text-suite', 'A file that is outdated when it is ready reaches Your Files too, except for what a password tool passed on', async ({ open }) => {
    const { page, openTool } = await open();
    // The text changes in the moment after the menu entry was chosen, before the file is made.
    const saveAndType = () => page.evaluate(() => {
      document.querySelector('#tool-widget [data-menu-action="save:html"]').click();
      const area = document.querySelector('#tool-widget [data-editor]');
      area.value += '?';
      area.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await openTool('text-suite');
    await at(page, '[data-editor]').fill('first');
    const saved = page.waitForEvent('download');
    await saveAndType();
    assert.equal((await saved).suggestedFilename(), 'document.html');
    assert.equal(await links(page), 0);
    await until(() => keptFiles(page, 'text-suite'), (names) => names.length === 1, 'the file is not in Your Files');
    await press(page, '[data-menu-action="save:txt"]');
    await offered(page);
    await until(() => keptFiles(page, 'text-suite'), (names) => names.length === 2, 'the second file is not in Your Files');
    await openTool('password-generator?chain=text-suite');
    await at(page, '[data-editor]').waitFor();
    await run(page);
    await page.locator('.second-tool .not-kept').waitFor();
    for (const act of [saveAndType, () => press(page, '[data-menu-action="save:txt"]')]) {
      const next = page.waitForEvent('download');
      await act();
      await next;
      await says(page, /^Saved /);
    }
    await wait(1000);
    assert.deepEqual((await keptFiles(page, 'text-suite')).sort(), ['document.html', 'document.txt']);
    assert.deepEqual(await keptFiles(page, 'password-generator'), []);
  }),
  check('social-suite', 'Social Studio takes the link away as soon as the design is changed', async ({ open }) => {
    const { page, openTool } = await open(quiet);
    await openTool('social-suite');
    const save = async () => { await press(page, '[data-exp-current]'); await offered(page); };
    await save();
    await set(page, '[data-text-str]', 'Another headline');
    await gone(page, 'another headline');
    await save();
    await press(page, '[data-undo-btn]');
    await gone(page, 'Undo');
  }),
  check('social-suite', 'A picture of a design that was changed meanwhile reaches Your Files too', async ({ open }) => {
    // Making a picture takes a second.
    const { page, openTool } = await open({ init: () => {
      const { toBlob } = HTMLCanvasElement.prototype;
      HTMLCanvasElement.prototype.toBlob = function (done, ...rest) { toBlob.call(this, (blob) => setTimeout(done, 1000, blob), ...rest); };
    } });
    await openTool('social-suite');
    const saved = page.waitForEvent('download');
    await press(page, '[data-exp-current]');
    await wait(100);
    await set(page, '[data-text-str]', 'Changed');
    await saved;
    await says(page, /^Exported /);
    await until(() => keptFiles(page, 'social-suite'), (names) => names.length === 1, 'the picture is not in Your Files');
    assert.equal(await links(page), 0);
  }),
  ...[['audio-trim-widget', 'wav', sound], ['video-trim-widget', 'mp4', film]].map(([id, ending, make]) => check(id, 'A trim is offered only as long as the selection and the file are those it was made from', async ({ open }) => {
    const session = await open(), { page } = session;
    await session.openTool(id);
    const choose = async (name, seconds) => { await at(page, '[data-file]').setInputFiles({ name, mimeType: ending === 'wav' ? 'audio/wav' : 'video/mp4', buffer: make(seconds) }); await says(page, new RegExp('^Loaded ' + name), 60000); };
    const slide = (which, value) => at(page, `[data-${which}]`).evaluate((slider, value) => { slider.value = value; slider.dispatchEvent(new Event('input', { bubbles: true })); }, value);
    const save = async () => { await press(page, '[data-export]'); await says(page, /^Trim exported/, 90000); };
    const near = async (seconds) => { const length = await lengthOf(page); assert.ok(Math.abs(length - seconds) < .12, `${length} s instead of ${seconds} s`); };
    await choose('one.' + ending, 4);
    await save();
    await near(4);
    await slide('end', .5);
    await gone(page, 'End moved');
    // The time that was typed last counts, also while its field still has the focus.
    await typeInto(page, '[data-end-time]', '3');
    await save();
    await near(3);
    await page.keyboard.press('Tab');
    await press(page, '[data-seek-start]');
    await wait(100);
    assert.equal(await links(page), 1, 'the link is gone although the selection is the same');
    await set(page, '[data-start-time]', '1');
    await gone(page, 'another start');
    // Changed while the file is being made
    await press(page, '[data-export]');
    await slide('end', .5);
    await says(page, /^The export was stopped, because the selection was changed/, 60000);
    assert.equal(await links(page), 0);
    await save();
    await near(1);
    await choose('two.' + ending, 2);
    assert.equal(await links(page), 0, 'the link of the file before is still there');
    await press(page, '[data-export]');
    await choose('three.' + ending, 1);
    await until(() => at(page, '[data-export]').isEnabled(), Boolean, 'Export trim stays disabled', 60000);
    assert.match(await statusOf(page), /^Loaded three/);
    assert.equal(await links(page), 0);
    await save();
    assert.equal(await at(page, 'a[download]').getAttribute('download'), 'three-trim.' + ending);
    await near(1);
    assert.deepEqual(errors(session), []);
  })),
  check('vault-suite', 'The backup of a vault is named after it in every script', async ({ open }) => {
    const { page, openTool } = await open({ plainHttp: true });
    await openTool('vault-suite');
    await page.click('[data-create-open]');
    await page.fill('[data-new-label]', 'Личное Größe');
    for (const field of ['new', 'confirm']) await page.fill(`[data-${field}-master]`, 'correct horse');
    await page.click('[data-create]');
    await says(page, /Vault unlocked/, 60000);
    assert.equal(await at(page, '[data-backup-name]').textContent(), 'Backup file: личное-große.json');
    const download = page.waitForEvent('download');
    await page.click('[data-export-backup]');
    assert.equal((await download).suggestedFilename(), 'личное-große.json');
  }),
  check('social-suite', 'A stored design is exported with its picture, and a picture that is read late stays out of the next design', async ({ open }) => {
    // Every picture takes two seconds to read once window.name says so.
    const session = await open({ init: () => {
      HTMLAnchorElement.prototype.click = function () {};
      const read = window.createImageBitmap;
      window.createImageBitmap = async (...given) => { if (window.name === 'slow') await new Promise((resolve) => setTimeout(resolve, 2000)); return read(...given); };
    } });
    const { page } = session, choose = (name) => at(page, '[data-subject]').setInputFiles({ name, mimeType: 'image/png', buffer: picture('-size', '300x300', 'xc:red', 'png:-') });
    await session.openTool('social-suite');
    await choose('red.png');
    await says(page, /^Subject loaded/);
    await wait(3000);
    await page.evaluate(() => { window.name = 'slow'; });
    await session.openTool('social-suite');
    await says(page, /Restored/);
    await press(page, '[data-exp-current]');
    await offered(page);
    const corner = await page.evaluate(async () => {
      window.name = '';
      const bitmap = await createImageBitmap(await (await fetch(document.querySelector('[data-export-link] a').href)).blob()), ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      window.name = 'slow';
      return [...ctx.getImageData(10, 10, 1, 1).data];
    });
    assert.deepEqual(corner, [255, 0, 0, 255]);
    await choose('late.png');
    await press(page, '[data-menu-action="create"]');
    await press(page, '[data-create-go]');
    await says(page, /late\.png was not opened/);
    assert.ok(!(await at(page, '[data-design-summary]').textContent()).includes('late.png'));
  }),
  check('social-suite', 'A headline that was dragged to the edge is exported where the preview shows it', async ({ open }) => {
    const { page, openTool } = await open(quiet);
    await openTool('social-suite');
    await set(page, '[data-guides]', false);
    await at(page, '[data-text-str]').fill('Two lines of text that are long');
    await at(page, '[data-stage]').scrollIntoViewIfNeeded();
    const box = await at(page, '[data-stage]').boundingBox(), y = Number(await at(page, '[data-text-y]').inputValue()) / 100;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height * y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height * (y + .15), { steps: 5 });
    await page.mouse.up();
    const picture = () => at(page, '[data-stage]').evaluate((stage) => stage.toDataURL());
    const shown = await picture();
    await press(page, '[data-text-select]'); // draws the design again
    assert.ok(await picture() === shown, 'the headline jumps when the design is drawn again');
  }),
  check('image-editor', 'The Image Editor takes the link away as soon as the picture is changed', async ({ open }) => {
    const it = await editor(open);
    const save = async () => { await it.click('[data-export]'); await offered(it.page); };
    await save();
    await it.click('[data-layer-flip="h"]');
    await gone(it.page, 'Flip');
    await save();
    await it.menu('undo');
    await gone(it.page, 'Undo');
    // A name that was typed last is no change after the export, also when its field still has the focus.
    await typeInto(it.page, '[data-layer-name]', 'Sky');
    await save();
    await says(it.page, /^Exported /);
    await it.page.evaluate(() => document.activeElement.blur());
    await wait(100);
    assert.equal(await links(it.page), 1, 'the link is gone although nothing was changed');
    it.clean();
  }),
  check('gif-editor', 'The GIF Editor takes the link away as soon as the animation is changed', async ({ open }) => {
    const { page, openTool } = await open();
    await openTool('gif-editor');
    await page.locator('[data-gif-file]').setInputFiles({ name: 'a.gif', mimeType: 'image/gif', buffer: Buffer.from(gifFile({ width: 40, height: 30, loop: 0, frames: [0, 1, 2].map((i) => ({ delay: 10, fill: () => i })) })) });
    await says(page, /^3 frames/);
    const save = async () => { await press(page, '[data-export]'); await offered(page); };
    for (const [name, change] of [
      ['Reverse', () => press(page, '[data-reverse]')], ['Delete', () => press(page, '[data-delete="0"]')],
      ['a delay', () => set(page, '[data-delay="0"]', 300)], ['Loop', () => set(page, '[data-loop]', false)],
    ]) { await save(); await change(); await gone(page, name); }
    // A delay that was typed last is in the file, also while its field still has the focus.
    await typeInto(page, '[data-delay="0"]', '700');
    await save();
    const delay = await at(page, 'a[download]').evaluate(async (link) => { const bytes = new Uint8Array(await (await fetch(link.href)).arrayBuffer()), i = bytes.findIndex((byte, i) => byte === 0x21 && bytes[i + 1] === 0xf9); return bytes[i + 4] + bytes[i + 5] * 256; });
    assert.equal(delay, 70);
    await page.keyboard.press('Tab');
    await wait(100);
    assert.equal(await links(page), 1, 'the link is gone although nothing was changed');
  }),
  check('image-editor', 'An opened picture is shown as a whole, and a picture put into it leaves the zoom alone', async ({ open }) => {
    const it = await editor(open, plain('small.png', '800x600', 'red'));
    const fits = () => it.page.evaluate(() => {
      const [frame, stage] = [document.querySelector('.pixlr-stage-wrap, [data-stage-wrap]'), document.querySelector('[data-stage]')].map((node) => node.getBoundingClientRect());
      return stage.width <= frame.width + 1 && stage.height <= frame.height + 1;
    });
    const zoom = () => it.value('[data-zoom-slider]');
    await it.zoom(200);
    await it.page.locator('[data-add-image-file]').setInputFiles(plain('layer.png', '3000x2000', 'blue'));
    await until(() => it.layers(), (list) => list.length === 2, 'the second picture is no layer');
    assert.equal(await zoom(), '200');
    await it.open(plain('large.png', '5000x4000', 'green'));
    await until(fits, Boolean, 'the large picture is larger than its frame');
    it.clean();
  }),
  check('data-suite', 'Running the first tool of a chain again renews its sheet in Data Studio, and leaves edited sheets alone', async ({ open }) => {
    const session = await open(), { page } = session;
    await session.openTool('data-suite');
    await at(page, '[data-open]').setInputFiles(text('mine.csv', 'city,people\nBerlin,3\n', 'text/csv'));
    await says(page, /mine/);
    await wait(2500);
    await session.openTool('json-formatter?chain=data-suite');
    const sheets = () => page.locator('#tool-widget [data-sheet-tabs] [role=tab]').allTextContents().then((all) => all.map((name) => name.replace('×', '').trim()));
    const cells = () => page.locator('.second-tool').evaluate((node) => node.innerText + [...node.querySelectorAll('td input, td textarea')].map((cell) => cell.value).join(' '));
    const send = async (value) => { await page.locator('#tool-form textarea').first().fill(JSON.stringify([{ a: value }])); await run(page); await until(cells, (found) => found.includes(value), `${value} does not arrive`); };
    await until(sheets, (list) => list.includes('mine'), 'the stored workbook is not there');
    await send('one');
    await send('two');
    await send('three');
    assert.deepEqual(await sheets(), ['mine', 'data']);
    await press(page, '[data-undo-btn]');
    await until(cells, (found) => found.includes('two') && !found.includes('three'), 'Undo does not bring the result before back');
    await press(page, '[data-redo-btn]');
    await press(page, '[data-add-row], [data-menu-action="add-row"]');
    await send('four');
    assert.deepEqual(await sheets(), ['mine', 'data', 'data 2']);
    assert.deepEqual(errors(session), []);
  }),
  check('pdf-suite', 'The page number goes to the next line where the header or the footer stands', async ({ open }) => {
    const app = await studio(open, file('letter.pdf', letter(1))), { page } = app;
    const lines = async (values) => {
      for (const [name, value] of Object.entries(values)) await set(page, `[data-stamp-${name}]`, value);
      await app.settle();
      const { bytes } = await exportedFile(page, () => press(page, '[data-export]'));
      return words(bytes).split('\n').map((line) => line.trim()).filter((line) => /Head|Foot|^\d+$/.test(line));
    };
    assert.deepEqual(await lines({ header: 'Head', 'hf-align': 'right', numbers: true, 'num-pos': 'tr' }), ['Head', '1']);
    assert.deepEqual(await lines({ header: '', footer: 'Foot', 'num-pos': 'br' }), ['1', 'Foot']);
    assert.deepEqual(await lines({ footer: 'Foot', 'hf-align': 'left' }).then((all) => all.map((line) => line.replace(/\s+/g, ' '))), ['Foot 1']);
  }),
  check('text-pagination', 'The fonts of a PDF are loaded side by side', async ({ open }) => {
    const { page, openTool } = await open();
    let now = 0, most = 0, all = 0;
    await page.route(/noto-sans|jetbrains|Liberation/i, async (route) => {
      if (!/\.(woff2?|ttf)/.test(route.request().url()) || route.request().resourceType() !== 'fetch') return route.continue(); // The page itself uses some of these fonts too.
      most = Math.max(most, ++now); all++;
      await wait(700);
      now--;
      await route.continue();
    });
    await openTool('text-pagination');
    await page.locator('#tool-form textarea').first().fill('Łódź Москва Αθήνα Đặng');
    all = most = 0;
    await run(page);
    await page.locator('#result a.download-link').first().waitFor({ timeout: 60000 });
    assert.ok(all >= 4 && most >= 4, `${all} fonts, at most ${most} at the same time`);
  }),
  check('pdf-suite', 'Crop fields and the page line name the sides of the page as it is shown', async ({ open }) => {
    const app = await studio(open, file('letter.pdf', letter(1))), { page } = app;
    const fields = () => page.evaluate(() => ['top', 'right', 'bottom', 'left'].map((side) => Number(document.querySelector(`[data-crop-${side}]`).value)));
    const type = (values) => page.evaluate((entries) => { for (const [side, value] of entries) document.querySelector(`[data-crop-${side}]`).value = value; }, Object.entries(values));
    const info = () => page.locator('[data-page-info]').textContent();
    await press(page, '[data-menu-action="rotr"]');
    await app.settle();
    await type({ top: 40 });
    await press(page, '[data-apply-cropbox]');
    await app.settle();
    assert.match(await info(), /cropped T40% B0% L0% R0%/);
    // "Page 1" is at the bottom left of the unturned page, so at the top left of the turned one. The upper part is cut off.
    const { bytes } = await exportedFile(page, () => press(page, '[data-export]'));
    const shown = render(bytes, 1, 72), { width, height } = shown;
    assert.ok(width === 792 && Math.abs(height - 612 * .6) < 2, `${width} x ${height}`);
    assert.ok(!hasInk(shown), 'the wrong side is cut off');
    // Turned again, the same side of the paper is on the right, also for values that were not applied yet.
    await type({ left: 7 });
    await press(page, '[data-menu-action="rotr"]');
    await app.settle();
    assert.deepEqual(await fields(), [7, 40, 0, 0]);
    assert.match(await info(), /cropped T0% B0% L0% R40%/);
    await press(page, '[data-menu-action="rotl"]');
    await app.settle();
    assert.deepEqual(await fields(), [40, 0, 0, 7]);
  }),
  check('scratchpad', 'The Scratchpad counts words like the word counter and says "1 word"', async ({ open }) => {
    const { page, openTool } = await open();
    await openTool('scratchpad');
    const count = async (value) => { await at(page, 'textarea').fill(value); await wait(100); return statusOf(page); };
    assert.match(await count('Hello'), /^1 word · 5 chars/);
    assert.match(await count('a'), /^1 word · 1 char$/);
    assert.match(await count('one – two — three -'), /^3 words · 19 chars/);
    assert.match(await count('今日は天気です'), /^[3-6] words · 7 chars/);
    // A long text is counted after a pause.
    await count('word '.repeat(30000));
    await until(() => statusOf(page), (value) => /^30000 words/.test(value), 'the long text is not counted');
    await at(page, '[data-filename]').fill('Plan: a/b');
    const download = page.waitForEvent('download');
    await press(page, '[data-download]');
    assert.match((await download).suggestedFilename(), /^Plan\S* ?a\S?b\.md$/);
  }),
  check('text-suite', 'Text Studio and the text tools give the same reading time', async ({ open }) => {
    const { page, openTool, runTool } = await open();
    for (const count of [230, 231, 1300]) {
      const value = 'word '.repeat(count), { stats } = await runTool('reading-time', { input: value });
      await openTool('text-suite');
      await page.locator('#tool-widget textarea').first().fill(value);
      const shown = await until(() => at(page, '[data-stats]').textContent(), (seen) => seen.includes(`${count} words`), 'the words are not counted');
      assert.equal(shown.match(/(\d+) min/)[1], (stats['Reading time'] ?? JSON.stringify(stats)).match(/(\d+) min/)[1], `${count} words`);
    }
  }),
  ...['kanban-board', 'habit-tracker', 'subscriptions-tracker'].map((id) => check(id, 'After "Erase local data" in another tab the half-typed entry is not stored again', async ({ open }) => {
    const session = await open({ plainHttp: true }), one = session.page, two = await session.context.newPage();
    const field = { 'kanban-board': '[data-card]', 'habit-tracker': '[data-name], input[type=text]', 'subscriptions-tracker': '[data-name], input[type=text]' }[id];
    const kept = () => two.evaluate(() => Object.keys(localStorage).filter((key) => key.includes('draft:'))).catch(() => null); // while the page loads again
    await session.openTool(id);
    await at(one, field).fill('half typed');
    await two.goto(session.origin + '/#/settings');
    await until(kept, (keys) => keys?.length === 1, 'the draft is not stored');
    two.on('dialog', (dialog) => dialog.accept());
    await two.click('[data-action=erase]');
    await until(kept, (keys) => keys?.length === 0, 'the draft is not erased');
    await wait(3000);
    assert.deepEqual(await kept(), []);
    // What is typed after that is stored again.
    await at(one, field).fill('half typed again');
    await until(kept, (keys) => keys?.length === 1, 'the new draft is not stored');
  })),
  check('flashcards', 'The text of the card stays the same node, so that a click that ends the typing turns the card', async ({ open }) => {
    const { page, openTool } = await open();
    await openTool('flashcards');
    const same = await page.evaluate(() => {
      const card = document.querySelector('.flashcard'), before = card.firstChild, area = document.querySelector('#tool-widget textarea');
      area.value = 'Norway = Oslo';
      for (const type of ['input', 'change']) area.dispatchEvent(new Event(type, { bubbles: true }));
      return card.firstChild === before && card.textContent;
    });
    assert.equal(same, 'Norway');
    await at(page, 'textarea').click();
    await page.keyboard.type(' ');
    await at(page, '.flashcard').click();
    assert.equal(await at(page, '.flashcard').textContent(), 'Oslo');
  }),
  check('ear-trainer', 'Leaving a tool right after a sound was started causes no error', async ({ open }) => {
    const session = await open({ init: () => {
      // Closing the sound output while it starts, as a slow computer does, rejects resume().
      const { resume } = AudioContext.prototype;
      AudioContext.prototype.resume = function () { return Promise.all([resume.call(this), new Promise((_, fail) => setTimeout(() => fail(new DOMException('The context was closed.', 'InvalidStateError')), 50))]); };
    } });
    for (const id of ['ear-trainer', 'metronome', 'pomodoro-timer']) {
      const page = await session.openTool(id);
      await page.evaluate(() => [...document.querySelectorAll('#tool-widget button')].find((button) => /play|start|new/i.test(button.textContent))?.click());
      await wait(300);
      await page.evaluate(() => { location.hash = '#/'; });
      await wait(200);
    }
    assert.deepEqual(errors(session), []);
  }),
  check('pdf-suite', 'Applied metadata can be taken back, and an extract does not get the name of the whole document', async ({ open }) => {
    const app = await studio(open, file('letter.pdf', letter(3))), { page } = app;
    const title = () => at(page, '[data-meta-title]').inputValue();
    await set(page, '[data-meta-title]', 'New title');
    await press(page, '[data-apply-meta]');
    await app.settle();
    await press(page, '[data-menu-action="undo"]');
    await app.settle();
    assert.equal(await title(), '');
    await press(page, '[data-menu-action="redo"]');
    await app.settle();
    assert.equal(await title(), 'New title');
    await set(page, '[data-export-name]', 'Report');
    await press(page, '[data-menu-action="sel-all"]');
    const { name } = await exportedFile(page, () => press(page, '[data-menu-action="extract"]'));
    assert.equal(name, 'Report-selected-pages.pdf');
  }),
];
