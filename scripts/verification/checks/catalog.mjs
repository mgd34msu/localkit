// Tool names, descriptions, categories and duplicates: what the pages show must be what the tools do.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js';
import { imageDimensions, pixelData } from '../images.mjs';

const folder = mkdtempSync(join(tmpdir(), 'catalog-'));
process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
const run = (program, args, input) => execFileSync(program, args, { input, maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'pipe'] });
function made(program, name, ...args) {
  run(program, [...args, join(folder, name)]);
  return join(folder, name);
}
const sizeOf = bytes => imageDimensions(bytes)[0];
const only = result => { assert.equal(result.error, undefined); assert.ok(result.files.length, result.content); return result.files[0].bytes; };
const unzip = async bytes => Promise.all((await new ZipReader(new Uint8ArrayReader(new Uint8Array(bytes))).getEntries()).map(entry => entry.getData(new Uint8ArrayWriter())));
// The first frame of a video as red, green and blue bytes.
function firstFrame(name, bytes) {
  writeFileSync(join(folder, name), bytes);
  const [width, height] = run('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', join(folder, name)]).toString().trim().split(',').map(Number);
  const data = run('ffmpeg', ['-v', 'error', '-i', join(folder, name), '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return { width, height, at: (x, y) => [...data.subarray((y * width + x) * 3, (y * width + x) * 3 + 3)] };
}
const redOrBlue = ([r, , b]) => r > b ? 'red' : 'blue';

// The heading and the line under it on the page of a tool.
const headingOf = async (session, id) => {
  const page = await session.openTool(id);
  // Studios keep the heading of their page hidden.
  await page.waitForSelector('#main h1', { state: 'attached' });
  return page.evaluate(() => {
    const heading = document.querySelector('#main h1');
    return { name: heading.textContent.trim(), about: heading.parentElement.querySelector('p')?.textContent.trim() || '' };
  });
};

// Types a search in the search dialog, which lists the best match first, and expects the wanted tool there.
async function searched(session, query, wanted) {
  const page = session.page;
  await page.goto('about:blank');
  await page.goto(session.origin + '/#/browse');
  await page.waitForSelector('#main .tool-card');
  await page.keyboard.press('Control+k');
  await page.fill('#search-input', query);
  const first = () => page.evaluate(() => document.querySelector('#search-results .search-item strong')?.textContent || 'no tool');
  await page.waitForFunction(name => document.querySelector('#search-results .search-item strong')?.textContent === name, wanted, { timeout: 4000 }).catch(() => {});
  assert.equal(await first(), wanted, query);
}
const followed = async page => {
  await page.locator('#search-results a.search-item').first().click();
  await page.waitForSelector('#tool-form, #tool-widget > *');
};

// A RAR 4 and a RAR 5 archive of the same two stored files, written from the format descriptions.
const RARS = {
  'stored4.rar': 'UmFyIRoHAM+QcwAADQAAAAAAAABGs3QAgCkAHAAAABwAAAAD9zOBWAAAIVgdMAkApIEAAG5vdGVzLnR4dGZpcnN0IGZpbGUgaW4gYSBSQVIgYXJjaGl2ZQpUonQAgC0AEwAAABMAAAADpJozQQAAIVgdMA0ApIEAAGRhdGFcbGlzdC5jc3ZuYW1lLGNvdW50CmFwcGxlLDMKxD17AEAHAA==',
  'stored5.rar': 'UmFyIRoHAQDFGjMyAwEAAAH1BRIYAgIcBBykgwL3M4FYAAEJbm90ZXMudHh0Zmlyc3QgZmlsZSBpbiBhIFJBUiBhcmNoaXZlCgkBZcwcAgITBBOkgwKkmjNBAAENZGF0YS9saXN0LmNzdm5hbWUsY291bnQKYXBwbGUsMwoZsjo1AwUAAA==',
};

export const checks = [
  {
    tool: 'video-converter', name: 'LK-856 the renamed converters stay first for the formats their names no longer hold', async run({ open }) {
      const session = await open();
      for (const [query, wanted] of [['mp4 to webm', 'Video Converter'], ['webm to mp4', 'Video Converter'], ['mov to mp4', 'Video Converter'], ['mp3 to wav', 'Audio Converter'], ['flac to mp3', 'Audio Converter']]) await searched(session, query, wanted);
      // The All tools page lists by category; the converter leads its own.
      await session.page.goto('about:blank');
      await session.page.goto(session.origin + '/#/browse');
      await session.page.waitForSelector('#main .tool-card');
      await session.page.fill('#main input[type=search]', 'mp4 to webm');
      await session.page.waitForFunction(() => document.querySelector('#main .tool-card h3')?.textContent === 'Video Converter', null, { timeout: 4000 });
    },
  },
  {
    tool: 'image-combine', name: 'LK-841 LK-856 everyday searches that lost or never had an answer find their tool', async run({ open }) {
      const session = await open();
      for (const [query, wanted] of [['collage', 'Image Combiner'], ['8px grid', 'Grid Column Calculator'], ['sha256', 'Hash Generator'], ['make pdf smaller', 'Compress PDF'], ['image to text', 'OCR Studio']]) await searched(session, query, wanted);
    },
  },
  {
    tool: '7z-browser', name: 'LK-856 "open rar" leads to a tool that opens RAR 4 and RAR 5 files', async run({ open }) {
      const session = await open({ plainHttp: true }), page = session.page;
      await searched(session, 'open rar', '7z Browser');
      await followed(page);
      for (const [name, data] of Object.entries(RARS)) {
        await page.goto('about:blank');
        const result = await session.runTool('7z-browser', { files: { name, mimeType: 'application/vnd.rar', buffer: Buffer.from(data, 'base64') } });
        assert.deepEqual(result.files.map(file => [file.name, file.bytes.toString()]), [['notes.txt', 'first file in a RAR archive\n'], ['data/list.csv', 'name,count\napple,3\n']], name);
      }
    },
  },
  {
    tool: 'image-convert', name: 'LK-856 "heic to jpg" leads to a tool that writes a JPEG from a HEIC file', async run({ open }) {
      const session = await open(), page = session.page;
      await searched(session, 'heic to jpg', 'Image Converter');
      await followed(page);
      const photo = made('magick', 'phone.heic', '-size', '96x64', 'xc:#33aa77');
      const bytes = only(await session.runTool('image-convert', { files: photo, format: 'JPEG' }));
      assert.deepEqual([...bytes.subarray(0, 2)], [0xff, 0xd8]);
      assert.deepEqual(sizeOf(bytes), [96, 64]);
    },
  },
  {
    tool: 'data-suite', name: 'LK-856 "csv to excel" leads to a tool that writes an Excel file from a CSV file', async run({ open }) {
      const session = await open({ plainHttp: true }), page = session.page;
      await searched(session, 'csv to excel', 'Data Studio');
      await followed(page);
      await page.waitForSelector('[data-cell-r="0"]');
      await page.locator('[data-open]').setInputFiles({ name: 'stock.csv', mimeType: 'text/csv', buffer: Buffer.from('name,count\napple,3\n') });
      await page.waitForFunction(() => /^Loaded/.test(document.querySelector('#tool-widget [role=status]').textContent));
      await page.evaluate(() => document.querySelector('[data-export="xlsx"]').click());
      await page.waitForFunction(() => /^Export ready/.test(document.querySelector('#tool-widget [role=status]').textContent));
      const bytes = await page.evaluate(async () => [...new Uint8Array(await (await fetch(document.querySelector('[data-export-links] a').href)).arrayBuffer())]);
      const book = new ExcelJS.Workbook();
      await book.xlsx.load(Buffer.from(bytes));
      const sheet = book.getWorksheet('stock');
      assert.deepEqual([sheet.getCell('A1').value, sheet.getCell('B1').value, sheet.getCell('A2').value, sheet.getCell('B2').value], ['name', 'count', 'apple', 3]);
    },
  },
  {
    tool: 'image-editor', name: 'LK-841 the card of the Image Editor promises only what the editor has', async run({ open }) {
      const session = await open();
      const { about } = await headingOf(session, 'image-editor');
      assert.doesNotMatch(about, /express|border|collage/i);
      assert.match(about, /PSD/);
    },
  },
  {
    tool: 'pdf-delete-blank', name: 'LK-857 two tools are named after what they do', async run({ open }) {
      const session = await open();
      assert.equal((await headingOf(session, 'pdf-delete-blank')).name, 'Remove Blank Pages');
      assert.equal((await headingOf(session, 'json-schema')).name, 'JSON Schema Validator');
    },
  },
  {
    tool: 'pdf-split-bookmarks', name: 'LK-855 a name stands for one tool in the search', async run({ open }) {
      const session = await open();
      await session.page.goto(session.origin + '/#/browse');
      await session.page.waitForSelector('#main .tool-card');
      for (const [name, found] of [['Split PDF by Bookmarks', 1], ['PDF Studio', 1], ['PDF Quick Edit', 1]]) {
        const names = await session.page.evaluate(() => [...document.querySelectorAll('#main .tool-card h3')].map(node => node.textContent));
        assert.equal(names.filter(shown => shown === name).length, found, name);
      }
    },
  },
  {
    tool: 'pdf-split-bookmarks', name: 'LK-855 links, favorites, history, rules, recipes and Your Files of the removed bookmark tool lead to the kept one', async run({ open }) {
      const session = await open();
      const page = session.page;
      await page.goto(session.origin + '/#/browse');
      await page.waitForSelector('#main .tool-card');
      // As version 1.1.0 stored them.
      await page.evaluate(() => {
        const store = (key, value) => localStorage.setItem('localkit:' + key, JSON.stringify(value));
        store('favorites', ['pdf-split-outline', 'word-counter', 'pdf-split-bookmarks']);
        store('history', ['pdf-split-outline']);
        store('usage', { 'pdf-split-outline': 3 });
        store('presets', { 'pdf-split-outline': { Mine: {} } });
        store('your-files', [{ id: 'f1', name: 'split-by-outline.zip', tool: 'pdf-split-outline', toolName: 'Split PDF by Bookmarks', time: 1, size: 4, mime: 'application/zip', blobId: 'main:1-a' }]);
        store('preferences', { pinnedTools: ['pdf-split-outline'], dropRules: [{ ext: 'pdf', tool: 'pdf-split-outline' }], recipes: [{ id: 'custom-1', title: 'Mine', steps: ['pdf-split-outline'] }] });
      });
      await page.reload();
      const cardLinks = async view => {
        await page.goto(session.origin + '/#/' + view);
        await page.waitForSelector('#main h1');
        return page.evaluate(() => [...document.querySelectorAll('#main a.tool-card, #main .tool-card a, #main a[href^="#/tool/"]')].map(node => node.getAttribute('href')));
      };
      for (const view of ['favorites', 'recent']) {
        const links = await cardLinks(view);
        assert.ok(links.includes('#/tool/pdf-split-bookmarks'), view + ': ' + links);
        assert.ok(!links.includes('#/tool/pdf-split-outline'), view);
        assert.equal(links.filter(link => link === '#/tool/pdf-split-bookmarks').length, 1, view);
      }
      await page.goto(session.origin + '/#/settings');
      assert.equal(await page.locator('[data-drop-rules]').inputValue(), 'pdf=pdf-split-bookmarks');
      await page.goto(session.origin + '/#/gallery');
      await page.waitForSelector('[data-lib-row]');
      assert.equal(await page.locator('[data-lib-tool]').getAttribute('href'), '#/tool/pdf-split-bookmarks');
      await page.goto(session.origin + '/#/recipes');
      await page.waitForSelector('#main h1');
      assert.match(await page.locator('#main').innerText(), /Split PDF by Bookmarks/);
      await page.goto(session.origin + '/#/tool/pdf-split-outline');
      await page.waitForSelector('#tool-form');
      assert.equal(await page.locator('#main h1').textContent(), 'Split PDF by Bookmarks');
      assert.equal(await page.locator('[data-action="save-preset"]').count(), 1);
      assert.deepEqual(await page.locator('#preset-select option').allTextContents(), ['Choose a preset…', 'Mine']);
      // The old id also in a chain, and typed as a drop rule.
      await page.goto(session.origin + '/#/tool/word-counter?chain=pdf-split-outline');
      await page.waitForSelector('#second-tool h1, #second-tool h2');
      assert.match(await page.locator('#second-tool').innerText(), /Split PDF by Bookmarks/);
      await page.goto(session.origin + '/#/settings');
      await page.locator('[data-drop-rules]').fill('zip=pdf-split-outline');
      await page.locator('[data-action="save-drop-rules"]').click();
      assert.equal(await page.locator('[data-drop-rules]').inputValue(), 'zip=pdf-split-bookmarks');
    },
  },
  {
    tool: 'batch-crop', name: 'LK-856 names keep their promise: rotate, flip and resize; batch crop to a ratio', async run({ open }) {
      const session = await open();
      assert.equal((await headingOf(session, 'image-transform')).name, 'Rotate, Flip & Resize');
      const photo = made('magick', 'photo.png', '-size', '300x200', 'gradient:red-blue');
      for (const [values, size] of [[{ ratio: 'Any' }, [300, 200]], [{ ratio: '1:1' }, [200, 200]], [{ ratio: '16:9' }, [300, 169]], [{ ratio: '9:16' }, [113, 200]], [{ ratio: '1:1', x: 10, y: 10, width: 100, height: 50 }, [50, 50]]]) {
        const [first] = await unzip(only(await session.runTool('batch-crop', { files: photo, ...values })));
        assert.deepEqual(sizeOf(first), size, JSON.stringify(values));
      }
    },
  },
  {
    tool: 'image-redact', name: 'LK-856 Blur & Redact can blur, and nothing from outside the rectangle gets into it', async run({ open }) {
      const session = await open();
      // Black and white columns two pixels wide, with a red surround.
      const columns = made('magick', 'columns.png', '-size', '200x120', 'xc:red', '(', '-size', '2x1', 'xc:black', '-size', '2x1', 'xc:white', '+append', '-write', 'mpr:pair', '+delete', '-size', '100x60', 'tile:mpr:pair', ')', '-geometry', '+40+30', '-composite', '-depth', '8');
      const result = await session.runTool('image-redact', { files: columns, x: 40, y: 30, width: 100, height: 60, mode: 'Blur' });
      const bytes = only(result), data = pixelData(bytes);
      const at = (x, y) => [...data.subarray((y * 200 + x) * 4, (y * 200 + x) * 4 + 4)];
      for (const [x, y] of [[40, 30], [41, 31], [90, 60], [139, 89]]) {
        const [r, g, b, a] = at(x, y);
        assert.ok(Math.abs(r - g) <= 2 && Math.abs(g - b) <= 2 && a === 255 && r > 30 && r < 225, `${x},${y}: ${at(x, y)}`);
      }
      for (const [x, y] of [[39, 30], [40, 29], [140, 89], [139, 90]]) assert.deepEqual(at(x, y), [255, 0, 0, 255], `${x},${y} outside`);
      assert.match(result.note, /Solid/);
    },
  },
  {
    tool: 'video-rotate', name: 'LK-856 Rotate / Flip Video can flip', async run({ open }) {
      const session = await open();
      // Left half red, right half blue.
      const halves = made('ffmpeg', 'halves.mp4', '-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=64x64:d=0.4:r=5', '-f', 'lavfi', '-i', 'color=blue:s=64x64:d=0.4:r=5', '-filter_complex', 'hstack', '-pix_fmt', 'yuv420p');
      const flipped = firstFrame('flipped.mp4', only(await session.runTool('video-rotate', { files: halves, angle: 'No turn', flip: 'Left to right' })));
      assert.deepEqual([flipped.width, flipped.height, redOrBlue(flipped.at(16, 32)), redOrBlue(flipped.at(112, 32))], [128, 64, 'blue', 'red']);
      // A turn clockwise puts the red half on top, the flip from top to bottom puts it below.
      const both = firstFrame('both.mp4', only(await session.runTool('video-rotate', { files: halves, angle: '90° clockwise', flip: 'Top to bottom' })));
      assert.deepEqual([both.width, both.height, redOrBlue(both.at(32, 16)), redOrBlue(both.at(32, 112))], [64, 128, 'blue', 'red']);
      const turned = firstFrame('turned.mp4', only(await session.runTool('video-rotate', { files: halves, angle: '90° clockwise', flip: 'No flip' })));
      assert.deepEqual([turned.width, turned.height, redOrBlue(turned.at(32, 16)), redOrBlue(turned.at(32, 112))], [64, 128, 'red', 'blue']);
    },
  },
  {
    tool: 'stereo-to-mono', name: 'LK-856 Stereo ↔ Mono goes both ways', async run({ open }) {
      const session = await open();
      const mono = made('ffmpeg', 'mono.wav', '-v', 'error', '-f', 'lavfi', '-i', 'sine=f=440:d=0.4', '-ac', '1');
      const channels = (name, bytes) => {
        writeFileSync(join(folder, name), bytes);
        return run('ffprobe', ['-v', 'error', '-show_entries', 'stream=channels', '-of', 'csv=p=0', join(folder, name)]).toString().trim();
      };
      const two = only(await session.runTool('stereo-to-mono', { files: mono, channels: 'Stereo' }));
      assert.equal(channels('two.wav', two), '2');
      writeFileSync(join(folder, 'stereo.wav'), two);
      assert.equal(channels('one.wav', only(await session.runTool('stereo-to-mono', { files: join(folder, 'stereo.wav'), channels: 'Mono' }))), '1');
    },
  },
  {
    tool: 'salary-calculator', name: 'LK-856 salary, rem and em, and a wire gauge work in the direction the name says', async run({ open }) {
      const session = await open();
      const salary = async values => (await session.runTool('salary-calculator', values)).stats;
      // A form keeps what was entered last, so the run with the defaults comes first.
      assert.deepEqual(await salary({}), { Weekly: '1400', Monthly: '6066.66666667', Annual: '72800' });
      assert.deepEqual(await salary({ per: 'Year', hourly: 72800 }), { Hourly: '35', Weekly: '1400', Monthly: '6066.66666667', Annual: '72800' });
      assert.deepEqual(await salary({ per: 'Month', hourly: 5200 }), { Hourly: '30', Weekly: '1200', Monthly: '5200', Annual: '62400' });
      assert.deepEqual(await salary({ per: 'Week', hourly: 1400 }), { Hourly: '35', Weekly: '1400', Monthly: '6066.66666667', Annual: '72800' });
      const rem = async values => (await session.runTool('px-to-rem', values)).stats;
      assert.deepEqual(await rem({}), { Pixels: '24', REM: '1.5', EM: '1.5' });
      assert.deepEqual(await rem({ unit: 'rem', px: 2, base: 10, parent: 20 }), { Pixels: '20', REM: '2', EM: '1' });
      assert.deepEqual(await rem({ unit: 'em', px: 2, base: 10, parent: 20 }), { Pixels: '40', REM: '4', EM: '2' });
      const wire = async values => (await session.runTool('voltage-drop-calculator', values)).stats['Thinnest wire within 3% (AWG)'];
      // The defaults drop 21.7% on AWG 12. AWG 4 would still drop 3.4%.
      assert.equal(await wire({}), '2');
      assert.equal(await wire({ length: 10, amps: 5, system: '230 V' }), '18');
      assert.equal(await wire({ length: 1000, amps: 100, system: '12 V' }), 'None up to 2 AWG');
    },
  },
  {
    tool: 'laptop-mockup', name: 'LK-856 the four device and window mockups draw four different pictures', async run({ open }) {
      const session = await open();
      const shot = made('magick', 'shot.png', '-size', '320x200', 'xc:#3a7', '-depth', '8');
      const pictures = [];
      for (const id of ['browser-mockup', 'macos-window-frame', 'laptop-mockup', 'phone-mockup']) pictures.push(only(await session.runTool(id, { files: shot })));
      assert.equal(new Set(pictures.map(bytes => pixelData(bytes).toString('base64'))).size, 4);
    },
  },
  {
    tool: 'percentage-calculator', name: 'LK-775 category pages list tools under the heading that fits', async run({ open }) {
      const session = await open(), page = session.page;
      await page.goto(session.origin + '/#/browse');
      await page.waitForSelector('#main .tool-card');
      const wanted = {
        utilities: { 'Math & science calculators': ['Percentage Calculator', 'Average Calculator', 'Aspect Ratio Calculator'], 'Money calculators': ['Mortgage Calculator'], 'Date & time': ['Age Calculator'] },
        pdf: { 'Annotate & stamp': ['Add Date to PDF'], 'Layout & print': ['Add Margins to PDF'], 'Merge, split & pages': ['Rotate Pages'] },
        developer: { 'Encoders & codecs': ['URL Encoder', 'URL Decoder'] }, security: { 'Scanning & privacy': ['Secret Scanner'] },
      };
      for (const [group, headings] of Object.entries(wanted)) {
        await page.goto(session.origin + '/#/category/' + group);
        await page.waitForFunction(label => [...document.querySelectorAll('#main h2')].some(node => node.textContent.includes(label)), Object.keys(headings)[0]);
        const under = await page.evaluate(() => {
          const found = {};
          let heading = '';
          for (const node of document.querySelectorAll('#main h2, #main h3')) {
            if (node.tagName === 'H2') heading = node.textContent.trim();
            else found[node.textContent.trim()] = heading;
          }
          return found;
        });
        for (const [heading, names] of Object.entries(headings)) for (const name of names) assert.ok(under[name]?.startsWith(heading), `${name} under ${under[name]}`);
      }
    },
  },
  {
    tool: 'decompress-tool', name: 'a dropped .gz file opens the decompress tool, a .tar.gz the TAR tool', async run({ open }) {
      const session = await open(), page = session.page;
      writeFileSync(join(folder, 'notes.txt'), 'one line of text\n'.repeat(20));
      run('gzip', ['-kf', join(folder, 'notes.txt')]);
      run('tar', ['-czf', join(folder, 'pack.tar.gz'), '-C', folder, 'notes.txt']);
      for (const [file, tool] of [['notes.txt.gz', 'decompress-tool'], ['pack.tar.gz', 'tar-tool']]) {
        await page.goto('about:blank');
        await page.goto(session.origin + '/#/browse');
        await page.waitForSelector('#main .tool-card');
        await page.evaluate(([name, data]) => {
          const transfer = new DataTransfer();
          transfer.items.add(new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], name));
          for (const type of ['dragenter', 'dragover', 'drop']) document.body.dispatchEvent(new DragEvent(type, { dataTransfer: transfer, bubbles: true, cancelable: true }));
        }, [file, readFileSync(join(folder, file)).toString('base64')]);
        await page.waitForSelector('.drop-banner');
        assert.equal(await page.evaluate(() => location.hash), '#/tool/' + tool, file);
      }
    },
  },
  {
    tool: 'dice-roller', name: 'the coin flip and the root that two names promise', async run({ open }) {
      const session = await open();
      const coins = await session.runTool('dice-roller', { kind: 'Coins', count: 20 });
      assert.deepEqual(Object.keys(coins.stats), ['Heads', 'Tails']);
      assert.equal(Number(coins.stats.Heads) + Number(coins.stats.Tails), 20);
      assert.equal((await session.runTool('exponent-calculator', { mode: 'Root', base: 27, power: 3 })).stats.Result, '3');
    },
  },
  {
    tool: 'salary-calculator', name: 'LK-856 a preset and a link of 1.1.0 calculate as they did, whatever the form shows', async run({ open }) {
      const session = await open(), page = session.page;
      await session.openTool('salary-calculator');
      // As 1.1.0 stored it: no field for the period of the pay.
      await page.evaluate(() => localStorage.setItem('localkit:presets', JSON.stringify({ 'salary-calculator': { Mine: { hourly: 20, hours: 30, weeks: 40 } } })));
      const annual = () => page.locator('#result .stats div', { hasText: 'Annual' }).locator('dd').textContent();
      for (const open of [
        async () => { await session.openTool('salary-calculator'); await page.locator('#tool-form [name="per"]').selectOption('Year'); await page.locator('#preset-select').selectOption('Mine'); },
        async () => {
          await session.openTool('salary-calculator');
          await page.locator('#tool-form [name="hourly"]').fill('99');
          await page.locator('#tool-form [name="per"]').selectOption('Year');
          await page.waitForFunction(() => JSON.parse(localStorage.getItem('localkit:draft:salary-calculator') || '{}').per === 'Year');
          await page.goto('about:blank');
          await page.goto(`${session.origin}/#/tool/salary-calculator?d=${Buffer.from(JSON.stringify({ hourly: 20, hours: 30, weeks: 40 })).toString('base64url')}`);
        },
      ]) {
        await open();
        await page.waitForSelector('#tool-form');
        await page.waitForFunction(() => document.querySelector('#tool-form [name="hourly"]').value === '20');
        assert.equal(await page.locator('#tool-form [name="per"]').inputValue(), 'Hour');
        await page.locator('#tool-form #run').click();
        await page.waitForFunction(() => document.querySelector('#result .stats'));
        assert.equal(await annual(), '24000');
      }
    },
  },
];
