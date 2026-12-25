// Slide decks with headings named like their controls, checksum lists with unusual names, calendar ids and sentence counts, in the page.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const sha = (value) => createHash('sha256').update(value).digest('hex');
const upload = (name, value = name) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(value) });
const check = (tool, name, run, options = {}) => ({ tool, name, run: async ({ open }) => { const session = await open(options); await run((values, id = tool) => session.runTool(id, values), session); } });
const text = (result, name) => result.files.find((file) => file.name === name).bytes.toString();

export const checks = [
  check('markdown-slides', 'slides named Progress and Counter keep their place, and the page number is shown', async (run, { context }) => {
    const input = '# Progress\n\nWe are half way.\n\n---\n\n# Counter\n\nVisits so far\n\n---\n\n## All\n\n<nav><span>inner</span></nav>\n\n<p class="slide">kept</p>';
    const deck = text(await run({ input, footerText: 'Foot' }), 'slides.html'), page = await context.newPage();
    await page.setContent(deck);
    const heading = page.locator('section.active :is(h1, h2)'), shown = page.locator('body > nav');
    const place = () => heading.evaluate((node) => { const box = node.getBoundingClientRect(); return [getComputedStyle(node).position, box.width > 300, box.height > 20, box.top > 20]; });
    for (const [i, title] of ['Progress', 'Counter', 'All'].entries()) {
      assert.equal(await heading.innerText(), title);
      assert.deepEqual(await place(), ['static', true, true, true], title);
      assert.match(await shown.innerText(), new RegExp(`^${i + 1} / 3`));
      const bar = await page.evaluate(() => { const box = document.body.firstElementChild.getBoundingClientRect(); return [box.top, box.height, Math.round(box.width / document.documentElement.clientWidth * 3)]; });
      assert.deepEqual(bar, [0, 4, i + 1]);
      if (i < 2) await page.keyboard.press('ArrowRight');
    }
    assert.ok(await page.locator('p.slide').isVisible());
    assert.equal(await page.locator('section nav').evaluate((node) => getComputedStyle(node).position), 'static');
  }),
  check('checksum-manifest', 'a list of files with unusual names passes its own check, over plain HTTP too', async (run) => {
    const names = ['*star.txt', ' x.txt', 'end ', 'B\u00fccher.txt', 'ok.txt'], files = names.map((name) => upload(name));
    const list = text(await run({ mode: 'Generate manifest', files }), 'SHA256SUMS');
    assert.equal(list, names.map((name) => `${sha(name)}  ${name}\n`).join(''));
    const { stats, table } = await run({ mode: 'Verify manifest', files, manifest: list.replace('\u00fc', 'u\u0308') });
    assert.deepEqual([stats, table.map((row) => row[2])], [{ Entries: '5', OK: '5', Problems: '0' }, Array(5).fill('OK')]);
    const again = await run({ files: upload('SHA256SUMS.txt', list), data: files.slice(1) }, 'sums-verifier');
    assert.deepEqual([again.stats, again.table[0][3]], [{ Verified: '4', Failed: '0', Missing: '1' }, 'Missing']);
  }, { plainHttp: true }),
  check('content-calendar', 'posts keep their id in every export, and a line with commas gets the right reason', async (run) => {
    const ids = async (input) => text(await run({ input }), 'content-calendar.ics').match(/^UID:.*$/gm).map((line) => line.trim());
    const [first] = await ids('2026-01-05 | Instagram | Company A reel'), [second] = await ids('2026-01-05 | X | Company B thread');
    assert.notEqual(first, second);
    assert.deepEqual((await ids('2026-01-02 | X | New\n2026-01-05 | Instagram | Company A reel'))[1], first);
    assert.match((await run({ input: '2026-01-05, Instagram, Post the reel' })).error, /2026-01-05, Instagram, Post the reel – needs a platform and an idea behind the date/);
  }, { plainHttp: true }),
  check('text-suite', 'a long text has as many sentences as in Text Analyzer', async (run, session) => {
    const sample = 'Dr. Smith met Mr. Jones on Jan. 5 at 3 p.m. in the U.S. office. '.repeat(400).trimEnd().replace(/(.{1,72}) /g, '$1\n');
    const { stats } = await run({ input: sample }, 'text-analyzer');
    const page = await session.openTool('text-suite');
    await page.locator('[data-editor]').evaluate((node, value) => { node.value = value; node.dispatchEvent(new Event('input', { bubbles: true })); }, sample);
    const shown = () => page.locator('[data-stats]').textContent();
    for (let i = 0; i < 600 && !/^\d{5}/.test(await shown()); i++) await page.waitForTimeout(50);
    assert.match(await shown(), new RegExp(` ${stats.Sentences} sentences`));
    assert.equal(stats.Sentences, '400');
  }),
];
