// What the tools take from a real screen, and what they make on a screen with another colour profile. All other checks run
// without a screen and give getDisplayMedia() a picture of their own. These start one in memory with Xvfb, put a window on
// it, and let Chromium capture that.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { launchBrowser, openSession } from '../browser.mjs';
import { pixelData } from '../images.mjs';
import { pictures, probe } from '../media.mjs';
import { browserPath } from '../target.mjs';

const width = 1400, height = 900;
// Starts a screen that nobody sees and returns its name, such as :99, and stop().
async function screen() {
  const server = spawn('Xvfb', ['-displayfd', '3', '-screen', '0', `${width}x${height}x24`, '-nolisten', 'tcp'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] });
  const number = await new Promise((resolve, reject) => {
    let text = '';
    server.once('error', (error) => reject(new Error(error.code === 'ENOENT' ? 'Xvfb is missing. It is the package xvfb or xorg-server-xvfb.' : error.message)));
    server.once('exit', (code) => reject(new Error('Xvfb ended with ' + code)));
    server.stdio[3].on('data', (part) => { text += part; if (text.includes('\n')) resolve(text.trim()); });
  });
  return { name: ':' + number, stop: () => new Promise((resolve) => { server.once('exit', resolve); server.kill(); }) };
}
// Chromium with its windows on that screen. Without WAYLAND_DISPLAY nothing opens on the screen of whoever runs the checks.
const onScreen = ({ name }, args) => {
  const { WAYLAND_DISPLAY, ...env } = process.env;
  return { headless: false, viewport: null, env: { ...env, DISPLAY: name }, args: ['--no-sandbox', '--ozone-platform=x11', '--lang=en-US', ...args] };
};
// Runs `use` with LocalKit in the left part of the screen and a window with the title `title` and nothing but `html` in the right one.
async function beside({ origin, title, html }, use) {
  const place = await screen(), folder = await mkdtemp(join(tmpdir(), 'localkit-screen-')), open = [];
  try {
    const page = join(folder, 'page.html');
    await writeFile(page, `<!doctype html><meta charset="utf-8"><title>${title}</title>${html}`);
    const other = await chromium.launchPersistentContext(join(folder, 'profile'), { executablePath: await browserPath(), ...onScreen(place, ['--window-position=800,0', '--window-size=600,700', '--app=file://' + page]) });
    open.push(other);
    await other.pages()[0].waitForLoadState();
    // launchBrowser() would add made-up devices, and those also replace what is captured from the screen.
    const browser = await chromium.launch({ executablePath: await browserPath(), ...onScreen(place, ['--window-position=0,0', '--window-size=800,900', '--auto-select-desktop-capture-source=Entire screen']) });
    open.push(browser);
    const session = await openSession(browser, origin, { viewport: null });
    await use(session, other.pages()[0]);
    // The text recognition writes its notices to the console as errors.
    assert.deepEqual(session.log.filter((line) => !line.startsWith('console.')), []);
  } finally {
    for (const part of open.reverse()) await part.close().catch(() => {});
    await place.stop();
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  }
}

const lines = ['Invoice number 48213', 'Total amount 1,250.00 EUR', 'Payment is due on Friday', 'Thank you for your order'];
const letter = `<body style="margin:30px;font:30px/1.6 'Liberation Sans',Arial,sans-serif;background:#fff;color:#111">${lines.join('<br>')}`;

export const checks = [
  {
    tool: 'word-counter',
    name: 'the text on a real screen can be read',
    async run({ origin }) {
      await beside({ origin, title: 'Order sheet', html: letter }, async ({ page, openTool }) => {
        await openTool('word-counter');
        await page.locator('[data-action="screen-ocr"]').click();
        await page.waitForFunction((line) => document.querySelector('#result').innerText.includes(line), lines[3]);
        const shown = await page.locator('#result').innerText();
        // LocalKit stands beside the letter, and its text is read as well.
        for (const line of [...lines, 'Word Counter']) assert.ok(shown.includes(line), `"${line}" is missing in ${shown}`);
      });
    },
  },
  {
    tool: 'screen-recorder',
    name: 'a recording shows the real screen, with what changes on it',
    async run({ origin }) {
      const html = '<body style="margin:0;background:#145577">';
      await beside({ origin, title: 'Colours', html }, async ({ page, openTool }, other) => {
        await openTool('screen-recorder');
        await page.locator('#tool-widget [data-start]').click();
        await page.waitForFunction(() => !document.querySelector('#tool-widget [data-stop]').disabled);
        await page.waitForTimeout(1500);
        await other.evaluate(() => { document.body.style.background = '#c03020'; });
        await page.waitForTimeout(1500);
        await page.locator('#tool-widget [data-stop]').click();
        const link = page.locator('#tool-widget a[download]');
        await link.waitFor();
        const [saved] = await Promise.all([page.waitForEvent('download'), link.click()]);
        const path = await saved.path(), film = probe(path).streams.find((stream) => stream.codec_type === 'video');
        assert.deepEqual([film.width, film.height], [width, height]);
        // The middle of the other window, in pictures of 160 × 90 pixels
        const place = 40 * 160 + Math.round((1100 / width) * 160);
        const colour = (picture) => [...picture.subarray(place * 3, place * 3 + 3)];
        const all = pictures(path);
        const near = (seen, wanted) => seen.every((value, i) => Math.abs(value - wanted[i]) <= 14);
        assert.ok(near(colour(all[0]), [0x14, 0x55, 0x77]), 'at the start: ' + colour(all[0]));
        assert.ok(near(colour(all.at(-1)), [0xc0, 0x30, 0x20]), 'at the end: ' + colour(all.at(-1)));
      });
    },
  },
  {
    tool: 'gradient-generator',
    name: 'files with pictures are the same on a screen with another colour profile',
    async run({ open, origin, fixtures }) {
      const sample = (name) => fixtures().then((folder) => join(folder, name));
      const tools = [
        ['gradient-generator', {}],
        ['css-pattern-generator', {}],
        ['photo-editor', { files: await sample('chart.png') }],
        ['jpg-to-png', { files: await sample('chart.jpg') }],
        ['svg-to-png', { files: await sample('vector.svg') }],
      ];
      const made = async ({ runTool }) => {
        const files = {};
        for (const [id, values] of tools) files[id] = (await runTool(id, values)).files.map(({ name, bytes }) => [name, bytes.toString('base64')]);
        return files;
      };
      // On this screen a pure red has other numbers.
      const browser = await launchBrowser({ origin, args: ['--force-color-profile=display-p3-d65'] });
      try {
        const other = await openSession(browser, origin);
        const sheet = await other.context.newPage();
        await sheet.setContent('<body style="background:#f00">');
        const [r, g, b] = pixelData(await sheet.screenshot());
        assert.ok(r < 245 && g > 30 && b > 20, `The profile has no effect: ${r}, ${g}, ${b}`);
        const [here, there] = await Promise.all([made(await open()), made(other)]);
        for (const [id] of tools) assert.ok(here[id].length && JSON.stringify(here[id]) === JSON.stringify(there[id]), `${id} makes another file on this screen`);
      } finally {
        await browser.close();
      }
    },
  },
];
