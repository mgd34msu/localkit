import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const settle = (page) => page.waitForTimeout(60);

// Records the frequency of every tone the page starts.
const recordTones = () => {
  window.tones = [];
  const start = OscillatorNode.prototype.start;
  OscillatorNode.prototype.start = function (...args) {
    window.tones.push(this.frequency.value);
    return start.apply(this, args);
  };
};

// A 16-bit WAV file with `value(t)` between -1 and 1 at every moment t.
function wav(seconds, value, rate = 44100) {
  const count = Math.round(seconds * rate);
  const file = Buffer.alloc(44 + count * 2);
  file.write('RIFF', 0); file.writeUInt32LE(36 + count * 2, 4); file.write('WAVEfmt ', 8); file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20); file.writeUInt16LE(1, 22); file.writeUInt32LE(rate, 24); file.writeUInt32LE(rate * 2, 28);
  file.writeUInt16LE(2, 32); file.writeUInt16LE(16, 34); file.write('data', 36); file.writeUInt32LE(count * 2, 40);
  for (let i = 0; i < count; i++) file.writeInt16LE(Math.round(Math.max(-1, Math.min(1, value(i / rate))) * 32000), 44 + i * 2);
  return { name: 'track.wav', mimeType: 'audio/wav', buffer: file };
}
const clicks = (bpm, seconds = 10) => wav(seconds, (t) => { const since = t % (60 / bpm); return 0.8 * Math.exp(-since / 0.01) * Math.sin(2 * Math.PI * 1000 * since); });
// The chords I, IV, V and I of a major key, or i, iv, V and i of a minor one, one second each.
const progression = (root, minor) => {
  const third = minor ? 3 : 4;
  const chords = [[0, third, 7], [5, 5 + third, 12], [7, 11, 14], [0, third, 7]];
  return wav(4, (t) => chords[Math.floor(t) % 4].reduce((sum, step) => sum + 0.2 * Math.sin(2 * Math.PI * 220 * 2 ** ((root - 9 + step) / 12) * t), 0) * Math.exp(-2 * (t % 1)));
};
async function analyse(page, file) {
  await page.setInputFiles('#tool-widget input[type=file]', file);
  await page.waitForFunction(() => !/Analyzing/.test(document.querySelector('#tool-widget [role=status]').textContent), null, { timeout: 30000 });
  return page.locator('#tool-widget').evaluate((node) => ({ face: node.querySelector('[data-face]').textContent, status: node.querySelector('[role=status]').textContent }));
}

async function chord(page, root, quality) {
  await page.selectOption('[data-root]', root);
  await page.selectOption('[data-quality]', quality);
  return page.locator('#tool-widget').evaluate((node) => {
    const svg = node.querySelector('.chord-diagram svg');
    const frame = svg.getBoundingClientRect();
    const lines = [...svg.querySelectorAll('line')].map((line) => ['x1', 'y1', 'x2', 'y2'].map((name) => Number(line.getAttribute(name))));
    const columns = lines.filter(([x1, , x2]) => x1 === x2).map(([x]) => x);
    const rows = lines.filter(([, y1, , y2]) => y1 === y2).map(([, y]) => y);
    const texts = [...svg.querySelectorAll('text')];
    // Per string: 'x', 0 for open, or the row the dot is in, counted from the top line.
    const strings = columns.map((x) => {
      if (texts.some((text) => text.textContent === '×' && Number(text.getAttribute('x')) === x)) return 'x';
      const dot = [...svg.querySelectorAll('circle')].find((circle) => Number(circle.getAttribute('cx')) === x);
      const y = Number(dot.getAttribute('cy'));
      return y < rows[0] ? 0 : rows.filter((row) => row < y).length;
    });
    const outside = texts.filter((text) => { const box = text.getBoundingClientRect(); return box.left < frame.left || box.top < frame.top || box.right > frame.right + 0.5 || box.bottom > frame.bottom + 0.5; });
    return { strings, texts: texts.map((text) => text.textContent), outside: outside.map((text) => text.textContent), status: node.querySelector('[role=status]').textContent, thickNut: Number(svg.querySelector('line').getAttribute('stroke-width')) > 2 };
  });
}

const typeAll = async (page, passage, text) => {
  await page.locator('#tool-widget textarea').fill(passage);
  await page.locator('[data-type]').focus();
  for (const char of text) await page.keyboard.insertText(char);
  return page.locator('#tool-widget [role=status]').textContent();
};

const focusedCell = (page) => page.evaluate(() => document.activeElement?.dataset?.index ?? document.activeElement?.tagName);

// Starts a game of 2048 in which one move is left before the board is full.
async function lateGame(page, lastRow) {
  await page.evaluate((row) => {
    const { fill } = Array.prototype;
    const { random } = Math;
    Array.prototype.fill = function (...args) {
      if (this.length !== 16 || args[0] !== 0) return fill.apply(this, args);
      return [0, 32, 2048, 64, 8, 0, 32, 128, 64, 16, 4, 256, ...row];
    };
    Math.random = () => 0;
    try { document.querySelector('#tool-widget [data-new]').click(); } finally { Array.prototype.fill = fill; }
    window.restoreRandom = () => { Math.random = random; };
  }, lastRow);
  await page.keyboard.press('ArrowLeft');
  await page.evaluate(() => window.restoreRandom());
  return page.locator('#tool-widget').evaluate((node) => ({ tiles: [...node.querySelectorAll('.tile2048')].map((tile) => Number(tile.textContent)), status: node.querySelector('[role=status]').textContent }));
}

export const checks = [
  {
    tool: 'chord-library',
    name: 'LK-263 the fret number and the string names are inside the diagram',
    async run({ open }) {
      for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 800 }]) {
        const { openTool } = await open({ viewport });
        const page = await openTool('chord-library');
        for (const [root, quality, fret] of [['C', 'Major', 3], ['D', 'Major', 5], ['D#', 'Aug', 11], ['G#', 'Dim', 11]]) {
          const shown = await chord(page, root, quality);
          assert.deepEqual(shown.outside, [], `${root} ${quality}`);
          assert.ok(shown.texts.includes(`Fret ${fret}`), `${root} ${quality} starts at fret ${fret}: ${shown.texts}`);
          assert.equal(shown.texts.slice(-6).join(''), 'EADGBe');
        }
      }
    },
  },
  {
    tool: 'chord-library',
    name: 'LK-264 LK-693 dots sit on the frets that are played',
    async run({ open }) {
      const { openTool } = await open();
      const page = await openTool('chord-library');
      const usual = { 'E Major': '022100', 'E Minor': '022000', 'E 7': '020100', 'E Maj7': '021100', 'E Min7': '020000', 'E Sus4': '022200', 'E Power': '022xxx', 'E Aug': '032110', 'A Dim': 'x0121x' };
      for (const [name, frets] of Object.entries(usual)) {
        const shown = await chord(page, ...name.split(' '));
        assert.equal(shown.strings.join(''), frets, name);
        assert.ok(shown.thickNut, name);
      }
      // Away from the nut the first row is the fret that is written beside it.
      assert.equal((await chord(page, 'F', 'Major')).strings.join(''), '133211');
      assert.equal((await chord(page, 'C', 'Major')).strings.join(''), 'x13331');
      assert.equal((await chord(page, 'C', 'Aug')).strings.join(''), '143221');
    },
  },
  {
    tool: 'chord-library',
    name: 'LK-967 chords are spelled with flats where they belong',
    async run({ open }) {
      const { openTool } = await open();
      const page = await openTool('chord-library');
      for (const [root, quality, notes] of [['C', 'Minor', 'C Eb G'], ['C', '7', 'C E G Bb'], ['A', 'Dim', 'A C Eb'], ['A', 'Aug', 'A C# E#'], ['Eb', 'Major', 'Eb G Bb'], ['Bb', '7', 'Bb D F Ab'], ['F#', 'Major', 'F# A# C#']]) {
        const { status } = await chord(page, root, quality);
        assert.ok(status.includes(`notes ${notes}.`), status);
        const keys = await page.locator('.piano-key.active').allTextContents();
        assert.deepEqual([...new Set(keys)].sort(), notes.split(' ').sort());
      }
    },
  },
  {
    tool: 'chord-library',
    name: 'LK-968 the second octave sounds an octave higher',
    async run({ open }) {
      const { openTool } = await open({ init: recordTones });
      const page = await openTool('chord-library');
      for (const key of [0, 9, 12, 21, 23]) await page.locator('.piano-key').nth(key).click();
      const tones = await page.evaluate(() => window.tones);
      [261.63, 440, 523.25, 880, 987.77].forEach((want, i) => assert.ok(Math.abs(tones[i] - want) < 0.1, `${tones}`));
      const names = await page.locator('.piano-key').evaluateAll((keys) => keys.map((key) => key.getAttribute('aria-label').split(',')[0]));
      assert.equal(new Set(names).size, 24);
      assert.deepEqual([names[0], names[12], names[23]], ['C4', 'C5', 'B5']);
    },
  },
  {
    tool: 'logic-gates',
    name: 'LK-265 every gate has its own usual symbol',
    async run({ open }) {
      const { openTool } = await open();
      const page = await openTool('logic-gates');
      const seen = {};
      for (const gate of ['AND', 'OR', 'XOR', 'NAND', 'NOR', 'XNOR', 'NOT']) {
        await page.selectOption('[data-gate]', gate);
        seen[gate] = await page.locator('.gate-diagram svg').evaluate((svg) => {
          const visible = (node) => getComputedStyle(node).stroke !== 'none';
          const paths = [...svg.querySelectorAll('path')];
          const closed = paths.filter((path) => /z\s*$/i.test(path.getAttribute('d')));
          const body = closed[0].getBBox();
          const circles = [...svg.querySelectorAll('circle')].map((circle) => ({ x: circle.cx.baseVal.value, y: circle.cy.baseVal.value, r: circle.r.baseVal.value, hollow: getComputedStyle(circle).fill === 'none' && visible(circle) }));
          const lines = [...svg.querySelectorAll('line')].map((line) => [line.x1.baseVal.value, line.y1.baseVal.value, line.x2.baseVal.value, line.y2.baseVal.value]);
          const tip = body.x + body.width;
          const inside = (x, y) => closed[0].isPointInFill(new DOMPoint(x, y));
          return {
            shape: closed[0].getAttribute('d'),
            extra: paths.filter((path) => !closed.includes(path) && visible(path)).length,
            inputs: circles.filter((circle) => circle.x < 40).length,
            wires: lines.filter(([, , x]) => x < 120).length,
            bubble: circles.filter((circle) => circle.x > 40 && circle.x < 230 && circle.hollow && Math.abs(circle.x - circle.r - tip) < 1.5).length,
            solid: circles.filter((circle) => circle.x > 40 && circle.x < 230 && !circle.hollow).length,
            // The output wire starts where the body or its bubble ends.
            joined: Math.abs(Math.max(...lines.map(([x]) => x)) - Math.max(tip, ...circles.filter((circle) => circle.x > 40 && circle.x < 230).map((circle) => circle.x + circle.r))) < 1.5,
            hollowBack: !inside(body.x + 3, body.y + body.height / 2),
            pointed: !inside(tip - 5, body.y + body.height / 2 - 10),
          };
        });
      }
      const want = {
        AND: [0, 0, 2, false, false], NAND: [1, 0, 2, false, false], OR: [0, 0, 2, true, true], NOR: [1, 0, 2, true, true],
        XOR: [0, 1, 2, true, true], XNOR: [1, 1, 2, true, true], NOT: [1, 0, 1, false, true],
      };
      for (const [gate, [bubble, extra, inputs, hollowBack, pointed]] of Object.entries(want)) {
        const got = seen[gate];
        assert.deepEqual({ ...got, shape: '' }, { shape: '', extra, inputs, wires: inputs, bubble, solid: 0, joined: true, hollowBack, pointed }, gate);
      }
      assert.equal(new Set(Object.values(seen).map((gate) => gate.shape)).size, 3);
      await page.selectOption('[data-gate]', 'XNOR');
      await page.locator('[data-a]').click();
      assert.equal(await page.locator('#tool-widget [role=status]').textContent(), 'XNOR(1, 0) = 0');
    },
  },
  {
    tool: 'flashcards',
    name: 'LK-692 Enter and Space flip the card, and its text is its name',
    async run({ open }) {
      const { openTool } = await open();
      const page = await openTool('flashcards');
      await page.locator('#tool-widget textarea').focus();
      await page.keyboard.press('Tab');
      const shown = () => page.evaluate(() => document.activeElement.textContent);
      assert.equal(await shown(), 'France');
      await page.keyboard.press('Enter');
      assert.equal(await shown(), 'Paris');
      assert.equal(await page.getByRole('button', { name: 'Paris', exact: true }).count(), 1);
      assert.equal(await page.locator('[data-spoken]').textContent(), 'Paris');
      await page.keyboard.press('Space');
      assert.equal(await shown(), 'France');
      await page.locator('.flashcard').click();
      assert.equal(await shown(), 'Paris');
      await page.locator('[data-known]').click();
      assert.equal(await page.locator('.flashcard').textContent(), 'Japan');
      assert.match(await page.locator('#tool-widget [role=status]').textContent(), /^2 \/ 5 · 1 known/);
      const width = await page.locator('.flashcard').evaluate((card) => card.offsetWidth / card.parentElement.clientWidth);
      assert.ok(width > 0.8, 'the card fills the panel');
    },
  },
  {
    tool: 'bpm-key-finder',
    name: 'LK-694 clicks at known speeds read the right tempo',
    async run({ open }) {
      const { openTool } = await open({ plainHttp: true });
      const page = await openTool('bpm-key-finder');
      for (const bpm of [60, 90, 120, 140, 174, 180]) assert.equal((await analyse(page, clicks(bpm))).face, `${bpm} BPM`);
      assert.equal((await analyse(page, clicks(127.5))).face, '127.5 BPM');
      const silent = await analyse(page, wav(3, () => 0));
      assert.deepEqual(silent, { face: '— BPM', status: 'No sound was found in this file.' });
      const held = await analyse(page, wav(3, (t) => 0.5 * Math.sin(2 * Math.PI * 440 * t)));
      assert.equal(held.face, '— BPM');
      assert.match(held.status, /^No beat was found\. Estimated key: /);
    },
  },
  {
    tool: 'bpm-key-finder',
    name: 'LK-967 the key has its usual name, and noise is no good match for any key',
    async run({ open }) {
      const { openTool } = await open();
      const page = await openTool('bpm-key-finder');
      for (const [root, minor, key] of [[3, false, 'Eb major'], [10, false, 'Bb major'], [7, true, 'G minor'], [1, true, 'C# minor'], [0, false, 'C major']]) {
        assert.ok((await analyse(page, progression(root, minor))).status.includes(`Estimated key: ${key} (`), key);
      }
      let seed = 7;
      const noise = await analyse(page, wav(8, () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; }));
      assert.ok(Number(noise.status.match(/(\d+)%/)[1]) < 80, noise.status);
    },
  },
  {
    tool: 'typing-test',
    name: 'LK-966 emoji, line breaks and typographic quotes can be typed without errors',
    async run({ open }) {
      const { openTool } = await open();
      const page = await openTool('typing-test');
      const cases = [
        ['I like 🍕 and tea', ['I like ', '🍕', ' and tea'], '16/16'],
        ['family 👨‍👩‍👧 🇺🇸 ok', ['family ', '👨‍👩‍👧', ' ', '🇺🇸', ' ok'], '13/13'],
        ['one two\nthree  four\n', ['one two three four'], '18/18'],
        ['“Don’t” – café', ['"Don\'t" - cafe\u0301'], '14/14'],
        ['हिन्दी', ['ह', 'ि', 'न', '्', 'द', 'ी'], null],
      ];
      for (const [passage, parts, count] of cases) {
        await page.locator('[data-reset]').click();
        const status = await typeAll(page, passage, parts);
        assert.match(status, /100% of typed characters correct/, passage);
        assert.match(status, /Done/, passage);
        if (count) assert.ok(status.includes(` ${count} `), status);
        assert.equal(await page.locator('.typing-passage .incorrect').count(), 0);
      }
      await page.locator('[data-reset]').click();
      assert.match(await typeAll(page, 'cat', 'cut'), /67% of typed characters correct · 3\/3 · Done/);
    },
  },
  {
    tool: 'bpm-key-finder',
    name: 'LK-694 short clips and late sounds have a key, and only silence is called silent',
    async run({ open }) {
      const { openTool } = await open({ plainHttp: true });
      const page = await openTool('bpm-key-finder');
      const tone = (from, frequency = 440, loud = 0.5) => (t) => t < from ? 0 : loud * Math.sin(2 * Math.PI * frequency * t);
      for (const [name, file] of [['0.05 s', wav(0.05, tone(0))], ['0.36 s', wav(0.36, tone(0))], ['0.38 s', wav(0.38, tone(0))], ['sound in the last 0.3 s', wav(1.1, tone(0.8))]]) {
        assert.match((await analyse(page, file)).status, /^No beat was found\. Estimated key: A (major|minor) \(match [56]\d%\)/, name);
      }
      // A tone above 5.5 kHz does not turn into another note, and is not silence either.
      const low = tone(0, 220, 0.2), high = tone(0, 8372);
      assert.match((await analyse(page, wav(2, (t) => low(t) + high(t)))).status, /Estimated key: A (major|minor) /);
      assert.deepEqual(await analyse(page, wav(2, tone(0, 7040))), { face: '— BPM', status: 'No beat or key was found in this file.' });
      assert.equal((await analyse(page, wav(0.2, () => 0))).status, 'No sound was found in this file.');
    },
  },
  {
    tool: 'typing-test',
    name: 'LK-966 extra spaces count as errors, invisible characters in the passage do not',
    async run({ open }) {
      const { openTool } = await open();
      const page = await openTool('typing-test');
      const run = async (passage, text) => { await page.locator('[data-reset]').click(); return typeAll(page, passage, text); };
      assert.match(await run('cat dog', 'cat  dog'), / 50% of typed characters correct · 8\/7 · Done/);
      assert.match(await run('cat dog', ' cat'), / 0% of typed characters correct · 4\/7$/);
      assert.match(await run('cat dog', 'cat dog '), / 88% of typed characters correct · 8\/7 · Done/);
      assert.match(await run('cat dog', 'cat\u00a0dog'), / 100% of typed characters correct · 7\/7 · Done/);
      for (const [passage, text] of [['zero\u200bwidth', 'zerowidth'], ['soft\u00adhyphen', 'softhyphen'], ['a\u2060b\ufeffc\u200ed', 'abcd'], ['\u200b two \u200b words\u200b ', 'two words']]) {
        const status = await run(passage, text);
        assert.ok(status.includes(` 100% of typed characters correct · ${text.length}/${text.length} · Done`), `${JSON.stringify(passage)}: ${status}`);
        assert.equal(await page.locator('.typing-passage').textContent(), text);
      }
      // The joiner that Persian words need stays.
      await run('می\u200cخواهم', 'می\u200cخواهم');
      assert.equal(await page.locator('.typing-passage').textContent(), 'می\u200cخواهم');
    },
  },
  {
    tool: 'typing-test',
    name: 'LK-966 the speed appears after a second and starts afresh with an empty box',
    async run({ open }) {
      const { openTool } = await open({ init: () => { let now = 5000; performance.now = () => now; window.pass = (ms) => { now += ms; }; } });
      const page = await openTool('typing-test');
      const status = () => page.locator('#tool-widget [role=status]').textContent();
      await page.locator('[data-type]').focus();
      await page.keyboard.type('L');
      await page.evaluate(() => window.pass(1));
      await page.keyboard.type('o');
      assert.match(await status(), /^— WPM · 100%/);
      await page.keyboard.press('Backspace');
      await page.keyboard.press('Backspace');
      await page.evaluate(() => window.pass(60000));
      await page.keyboard.type('LocalKit ');
      await page.evaluate(() => window.pass(6000));
      await page.keyboard.type('r');
      // 10 characters are 2 words, in 6 seconds.
      assert.match(await status(), /^20 WPM · 100%/);
    },
  },
  {
    tool: 'minesweeper',
    name: 'LK-969 a game can be played from the keyboard without losing the place',
    async run({ open }) {
      const { openTool } = await open();
      const page = await openTool('minesweeper');
      await page.locator('[data-new]').focus();
      await page.keyboard.press('Tab');
      assert.equal(await focusedCell(page), '0');
      for (const key of ['ArrowDown', 'ArrowDown', 'ArrowRight', 'ArrowRight', 'ArrowRight']) await page.keyboard.press(key);
      assert.equal(await focusedCell(page), '21');
      await page.keyboard.press('f');
      assert.equal(await focusedCell(page), '21');
      assert.match(await page.locator('[data-index="21"]').getAttribute('aria-label'), /^Row 3, column 4, flagged$/);
      assert.match(await page.locator('[data-clock]').textContent(), /^9 mines left/);
      await page.keyboard.press('Enter');
      assert.equal(await page.locator('.mine-cell.open').count(), 0, 'a flagged cell stays closed');
      await page.keyboard.press('F');
      await page.keyboard.press('Enter');
      assert.equal(await focusedCell(page), '21');
      assert.ok((await page.locator('.mine-cell.open').count()) >= 9);
      await page.keyboard.press('ArrowLeft');
      assert.equal(await focusedCell(page), '20');
      await page.keyboard.press('Shift+F10');
      await page.keyboard.press('End');
      assert.equal(await focusedCell(page), '26');
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      assert.equal(await focusedCell(page), '26');
      // The mouse still opens and flags.
      await page.locator('[data-new]').click();
      await page.locator('[data-index="40"]').click();
      const closed = page.locator('.mine-cell:not(.open)').first();
      await closed.click({ button: 'right' });
      assert.equal(await page.locator('.mine-cell', { hasText: '⚑' }).count(), 1);
    },
  },
  {
    tool: 'game-2048',
    name: 'LK-970 a full board without moves ends the game, also with a 2048 tile',
    async run({ open }) {
      const { openTool } = await open();
      const page = await openTool('game-2048');
      const over = await lateGame(page, [4, 0, 8, 512]);
      assert.deepEqual(over.tiles, [2, 32, 2048, 64, 8, 2, 32, 128, 64, 16, 4, 256, 4, 8, 512, 2]);
      assert.equal(over.status, 'No moves left. New game to retry.');
      const going = await lateGame(page, [4, 0, 8, 256]);
      assert.deepEqual(going.tiles.slice(12), [4, 8, 256, 2]);
      assert.equal(going.status, 'No moves left. New game to retry.');
      const open2048 = await lateGame(page, [4, 0, 4, 512]);
      assert.equal(open2048.status, 'You reached 2048. Keep going for a bigger score.');
    },
  },
  {
    tool: 'colorblind-simulator',
    name: 'LK-972 an unreadable image leaves the picture in place',
    async run({ open, fixtures }) {
      const folder = await fixtures();
      const { openTool, log } = await open();
      const page = await openTool('colorblind-simulator');
      const input = page.locator('#tool-widget input[type=file]');
      const status = () => page.locator('#tool-widget [role=status]').textContent();
      const sizes = () => page.locator('#tool-widget canvas').evaluateAll((all) => all.map((canvas) => [canvas.width, canvas.height]));
      const pixel = () => page.locator('[data-simulated]').evaluate((canvas) => [...canvas.getContext('2d').getImageData(20, 20, 40, 40).data].reduce((sum, v, i) => sum + v * (i % 4 + 1), 0));
      await input.setInputFiles(join(folder, 'chart.png'));
      await page.waitForFunction(() => /Simulating/.test(document.querySelector('#tool-widget [role=status]').textContent));
      const before = await sizes();
      const normal = await pixel();
      await input.setInputFiles({ name: 'broken.png', mimeType: 'image/png', buffer: (await readFile(join(folder, 'chart.png'))).subarray(0, 60) });
      await page.waitForFunction(() => /The previous image is still shown/.test(document.querySelector('#tool-widget [role=status]').textContent));
      await page.selectOption('[data-vision]', 'Achromatopsia');
      await settle(page);
      assert.deepEqual(await sizes(), before);
      assert.equal(await status(), 'Simulating: Achromatopsia');
      assert.notEqual(await pixel(), normal);
      // An SVG drawing is an image as well.
      await input.setInputFiles(join(folder, 'vector.svg'));
      await page.waitForFunction((old) => document.querySelector('[data-simulated]').width !== old, before[0][0]);
      assert.equal(await status(), 'Simulating: Achromatopsia');
      assert.deepEqual(log.filter((line) => line.startsWith('pageerror')), []);
    },
  },
  {
    tool: 'snake-game',
    name: 'LK-969 Snake and 2048 leave browser shortcuts alone and are played with the keyboard',
    async run({ open }) {
      const { openTool } = await open();
      let page = await openTool('snake-game');
      const prevented = (key, options) => page.evaluate(([key, options]) => !document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options })), [key, options]);
      assert.equal(await prevented('a', { ctrlKey: true }), false);
      assert.equal(await prevented('ArrowUp', {}), true);
      await page.locator('[data-pause]').press('Enter');
      assert.match(await page.locator('#tool-widget [role=status]').textContent(), /^Paused\. Score \d+\.$/);
      await page.locator('[data-pause]').press('Enter');
      await page.waitForFunction(() => /^Game over/.test(document.querySelector('#tool-widget [role=status]').textContent), null, { timeout: 8000 });
      await prevented('ArrowUp', { repeat: true });
      assert.match(await page.locator('#tool-widget [role=status]').textContent(), /^Game over/);
      page = await openTool('game-2048');
      assert.equal(await prevented('ArrowLeft', { altKey: true }), false);
      assert.match(await page.locator('.game2048').getAttribute('aria-label'), /^2048 board\. Row 1: /);
    },
  },
  {
    tool: 'snake-game',
    name: 'LK-969 the key that restarts Snake also steers it',
    async run({ open }) {
      // The page's own timer is replaced, so that every step is made by the check.
      const { openTool } = await open({ init: () => {
        const start = window.setInterval;
        window.setInterval = (run, delay, ...rest) => { if (delay !== 130) return start(run, delay, ...rest); window.step = run; return 999999; };
      } });
      const page = await openTool('snake-game');
      const head = (steps) => page.evaluate((steps) => {
        for (let i = 0; i < steps; i++) window.step();
        const { data } = document.querySelector('.snake-board').getContext('2d').getImageData(0, 0, 400, 400);
        for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) { const at = ((y * 20 + 10) * 400 + x * 20 + 10) * 4; if (data[at] === 211 && data[at + 1] === 245) return `${x},${y}`; }
      }, steps);
      const lose = async () => { await head(20); assert.match(await page.locator('#tool-widget [role=status]').textContent(), /^Game over/); };
      await page.keyboard.press('ArrowUp');
      assert.equal(await head(3), '10,7');
      await lose();
      const starts = { ArrowUp: '10,7', ArrowDown: '10,13', s: '10,13', w: '10,7', ArrowLeft: '13,10', ArrowRight: '13,10' };
      for (const [key, want] of Object.entries(starts)) {
        await page.keyboard.press(key);
        assert.equal(await head(3), want, key);
        await lose();
      }
      await page.locator('[data-dir=up]').click();
      assert.equal(await head(3), '10,7');
      await lose();
      await page.locator('[data-restart]').click();
      assert.equal(await head(3), '13,10');
    },
  },
];
