// Pictures with a wrong name, damaged and moving pictures, palettes, long text on pictures, areas that apps cover, and
// photo sheets. Compared with ImageMagick.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toolCommand } from '../fixtures.mjs';
import { heicSample } from '../heif-samples.mjs';

let folder;
const path = (name) => {
  if (!folder) {
    folder = mkdtempSync(join(tmpdir(), 'localkit-images-'));
    process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
  }
  return join(folder, name);
};
const file = (name, contents) => { writeFileSync(path(name), contents); return path(name); };
const magick = (name, ...args) => { toolCommand('magick', [...args, path(name)]); return path(name); };
const ask = (from, ...args) => toolCommand('magick', [from, ...args]).toString();
const good = (result) => { assert.equal(result.error, undefined); return result; };
const saved = (result, name = 'result.png') => file(name, good(result).files[0].bytes);
const colorAt = (from, x, y) => [...toolCommand('magick', [from, '-crop', `1x1+${x}+${y}`, '-depth', '8', 'rgba:-'])];
const pixels = (from) => toolCommand('magick', [from, '-depth', '8', 'rgba:-']);
const photo = () => magick('photo.jpg', '-size', '640x480', '-seed', '3', 'plasma:tomato-steelblue');
const start = (name, from, share) => { const bytes = readFileSync(from); return file(name, bytes.subarray(0, Math.floor(bytes.length * share))); };
const part = 'a part of the picture is missing', first = 'Only the first picture of the animation was used.';
const film = (name) => magick(name, '-size', '40x30', '-delay', '10', 'xc:red', 'xc:lime', 'xc:blue', '-loop', '0');

// Where the letters are on a picture of one color: { left, right, top, bottom } and the number of lines
function letters(from, background, width, height) {
  const gray = toolCommand('magick', [from, '-alpha', 'off', '-fill', 'black', '-opaque', background, '-fill', 'white', '+opaque', 'black', '-colorspace', 'Gray', '-depth', '8', 'gray:-']);
  assert.equal(gray.length, width * height);
  const rows = Array.from({ length: height }, (_, y) => gray.subarray(y * width, (y + 1) * width));
  const used = rows.map((row) => row.includes(255)), all = rows.filter((row) => row.includes(255));
  return {
    left: Math.min(...all.map((row) => row.indexOf(255))), right: width - 1 - Math.max(...all.map((row) => row.lastIndexOf(255))),
    top: used.indexOf(true), bottom: height - 1 - used.lastIndexOf(true),
    lines: used.filter((is, y) => is && !used[y - 1]).length,
  };
}

export const checks = [
  {
    tool: 'image-convert', name: 'opens pictures by their content, whatever their names say',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const jpeg = photo(), wrong = file('IMG_2.HEIC', readFileSync(jpeg)), phone = file('IMG_1.jpg', heicSample);
      assert.equal(good(await session.runTool('image-convert', { files: phone })).stats.Dimensions, '64 × 48');
      const same = saved(await session.runTool('image-convert', { files: wrong }));
      assert.deepEqual(pixels(same), pixels(saved(await session.runTool('image-convert', { files: jpeg }), 'plain.png')));
      assert.equal(good(await session.runTool('image-metadata', { files: wrong })).stats.Width, '640');
      assert.equal(good(await session.runTool('images-to-pdf', { files: [phone, wrong] })).stats.Pages, '2');
      const drawing = file('logo.png', '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="40"><rect width="60" height="40" fill="lime"/></svg>');
      const named = file('photo.svg', readFileSync(jpeg));
      assert.deepEqual(colorAt(saved(await session.runTool('image-convert', { files: drawing })), 30, 20), [0, 255, 0, 255]);
      assert.equal(good(await session.runTool('image-convert', { files: named })).stats.Dimensions, '640 × 480');
    },
  },
  {
    tool: 'batch-convert', name: 'a picture that cannot be read is named with the reason',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const cut = start('cut.heic', file('whole.heic', heicSample), .5), empty = file('empty.png', ''), whole = photo();
      const reason = 'This HEIC file could not be read. It may be damaged.';
      const { table, stats } = good(await session.runTool('batch-convert', { files: [whole, cut, empty] }));
      assert.deepEqual(table, [['cut.heic', reason], ['empty.png', 'This file is empty.']]);
      assert.equal(stats.Images, '1');
      assert.equal((await session.runTool('image-convert', { files: cut })).error, `cut.heic could not be opened. ${reason}`);
      assert.equal((await session.runTool('image-combine', { files: [whole, cut] })).error, `cut.heic: ${reason}`);
      assert.match((await session.runTool('batch-convert', { files: [cut, empty] })).error, /^None of the 2 images could be processed\. cut\.heic: This HEIC file .* empty\.png: This file is empty\.$/);
      assert.match((await session.runTool('gif-maker', { files: cut })).error, /cut\.heic.*This HEIC file could not be read/);
      assert.equal((await session.runTool('images-to-pdf', { files: cut })).error, `cut.heic could not be opened. ${reason}`);
    },
  },
  {
    tool: 'image-convert', name: 'a picture file that ends too early says so',
    async run({ open }) {
      const session = await open({ plainHttp: true }), whole = photo();
      const made = ['png', 'webp', 'gif', 'bmp', 'avif'].map((kind) => magick(`whole.${kind}`, whole));
      for (const from of [whole, ...made, magick('stages.jpg', whole, '-interlace', 'Plane')]) assert.equal(good(await session.runTool('image-convert', { files: from })).note, undefined, from);
      const cut = [whole, ...made].map((from) => start(from.split(/[/\\]/).at(-1).replace(/^\w+/, 'cut'), from, .5));
      for (const from of cut) assert.match(good(await session.runTool('image-convert', { files: from })).note || '', new RegExp(`cut off or damaged, so ${part}`), from);
      // A photo in stages is there as a whole from the first stage on, only blurred.
      assert.match(good(await session.runTool('image-convert', { files: start('early.jpg', path('stages.jpg'), .5) })).note || '', /can be missing or blurred/);
      const { note } = good(await session.runTool('batch-convert', { files: [whole, ...cut] }));
      assert.equal(note.match(new RegExp(part, 'g'))?.length, 1);
      assert.match(note, /cut\.jpg, cut\.png, cut\.webp, cut\.gif, cut\.bmp and 1 more files?:/);
    },
  },
  {
    tool: 'image-optimizer', name: 'a moving picture that becomes a still one is named',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const moving = [film('film.gif'), film('film.webp')];
      moving.push(path('film.png'), path('film.avif'));
      toolCommand('ffmpeg', ['-v', 'error', '-y', '-i', moving[0], '-f', 'apng', moving[2]]);
      toolCommand('ffmpeg', ['-v', 'error', '-y', '-i', moving[0], '-c:v', 'libaom-av1', '-crf', '30', moving[3]]);
      const still = magick('still.gif', moving[0] + '[0]');
      for (const from of moving) assert.equal(good(await session.runTool('image-optimizer', { files: from })).note, first, from);
      for (const id of ['image-convert', 'image-compress', 'gif-to-png', 'batch-convert', 'batch-resize']) assert.equal(good(await session.runTool(id, { files: moving[0] })).note, first, id);
      assert.equal(good(await session.runTool('image-optimizer', { files: still })).note, undefined);
      assert.equal(good(await session.runTool('batch-compress', { files: [...moving, still] })).note.endsWith(`film.gif, film.webp, film.png, film.avif: ${first}`), true);
      assert.match(good(await session.runTool('gif-maker', { files: moving.slice(0, 2) })).note, new RegExp(`film\\.gif, film\\.webp: ${first}`));
    },
  },
  {
    tool: 'png-quantize', name: 'a picture with few colors keeps every pixel, and the number of colors is right',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const spot = (color, at) => ['-fill', color, '-draw', `rectangle ${at},${at} ${at + 3},${at + 3}`];
      const screen = magick('screen.png', '-size', '2000x2000', 'xc:white', '-fill', 'black', '-draw', 'rectangle 0,0 1999,99', ...spot('#d00000', 1003), ...spot('#00d000', 1103), ...spot('#0000d0', 1203));
      for (const dither of [true, false]) {
        const result = await session.runTool('png-quantize', { files: screen, dither }), out = saved(result);
        assert.deepEqual(pixels(out), pixels(screen));
        assert.equal(result.stats['Colors used'], '5');
        assert.equal(ask(out, '-format', '%k', 'info:'), '5');
      }
      for (const colors of ['32', '256']) {
        const result = await session.runTool('png-quantize', { files: photo(), colors }), out = saved(result);
        assert.equal(result.stats['Colors used'], colors);
        assert.equal(ask(out, '-format', '%k', 'info:'), colors);
        assert.match(toolCommand('magick', ['identify', '-verbose', out]).toString(), /Type: Palette/);
      }
      // Widths that do not fill the last byte of a row, with 1, 2 and 4 bits for each pixel
      for (const [count, width] of [[2, 13], [4, 7], [9, 5]]) {
        const strip = file('strip.ppm', Buffer.concat([Buffer.from(`P6 ${width} 9 255\n`), Buffer.from(Array.from({ length: width * 9 }, (_, i) => [i % count * 25, 10, 200 - i % count]).flat())]));
        const from = magick(`strip-${count}.png`, strip), out = saved(await session.runTool('png-quantize', { files: from }));
        assert.deepEqual(pixels(out), pixels(from), `${count} colors`);
      }
    },
  },
  {
    tool: 'instagram-story-image', name: 'long text on a picture is broken into lines and stays inside',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const headline = 'Sehr lange Überschrift, die auf eine schmale Story passen soll und umbrochen werden müsste';
      const story = letters(saved(await session.runTool('instagram-story-image', { caption: headline, background: '#26363a' })), '#26363a', 1080, 1920);
      assert.ok(story.lines >= 4 && Math.min(story.left, story.right) >= 25, JSON.stringify(story));
      const plain = magick('plain.png', '-size', '900x600', 'xc:#336699'), narrow = magick('narrow.png', '-size', '300x200', 'xc:#336699');
      const on = async (id, from, size, values) => {
        const result = good(await session.runTool(id, { files: from, ...values }));
        const place = letters(saved(result), '#336699', ...size);
        assert.ok(Math.min(place.left, place.right, place.top, place.bottom) >= 5, `${id}: ${JSON.stringify(place)}`);
        return { ...place, note: result.note };
      };
      for (const id of ['image-watermark', 'add-caption', 'meme-generator', 'add-text-to-image']) {
        const { lines, note } = await on(id, plain, [900, 600], { caption: headline, position: 'Top' });
        assert.ok(lines >= 2, id);
        assert.equal(note, undefined);
      }
      assert.equal((await on('image-watermark', plain, [900, 600], { caption: 'Hello' })).lines, 1);
      // Japanese is broken without spaces, and a long word gets smaller letters instead of being cut.
      assert.ok((await on('add-caption', plain, [900, 600], { caption: '日本語の長い文章は単語の間に空白がないので、行の途中で折り返す必要があります。' })).lines >= 2);
      const word = await on('image-watermark', narrow, [300, 200], { caption: 'ada.lovelace@example.org' });
      assert.equal(word.lines, 1);
      assert.match(word.note, /made smaller, from 42 to \d+ px/);
      // More text than fits at the wanted size
      const long = await on('photo-editor', narrow, [300, 200], { caption: `${headline}. `.repeat(3) });
      assert.match(long.note, /made smaller/);
      assert.match((await on('image-watermark', narrow, [300, 200], { caption: `${headline}. `.repeat(80) })).note, /too long for this picture, so its end is missing/);
      const label = letters(saved(await session.runTool('placeholder-image', { width: 400, height: 300, label: 'A longer label for this placeholder', background: '#ffffff', foreground: '#263229' })), 'white', 400, 300);
      assert.ok(label.lines >= 2 && Math.min(label.left, label.right, label.top, label.bottom) >= 5, JSON.stringify(label));
      assert.match(good(await session.runTool('batch-watermark', { files: [plain, narrow], caption: 'ada.lovelace@example.org' })).note, /made smaller on one picture/);
    },
  },
  {
    tool: 'social-safe-zone-checker', name: 'the buttons at the right edge are marked for every app that has them',
    async run({ open }) {
      const session = await open({ plainHttp: true }), white = magick('white.png', '-size', '900x1600', 'xc:white');
      for (const platform of ['TikTok (9:16)', 'Reels (9:16)', 'Shorts (9:16)']) {
        const result = await session.runTool('social-safe-zone-checker', { files: white, platform }), out = saved(result);
        assert.equal(result.stats.Zones, '3');
        const marked = (x, y) => { const [red, green] = colorAt(out, x, y); return red - green > 60; };
        // From the middle of the picture down to the corner
        for (let y = 460; y < 895; y += 15) assert.ok(marked(498, y), `${platform} at ${y}`);
        assert.ok(!marked(250, 460) && !marked(10, 600) && !marked(400, 300), platform);
        // The names stay inside their areas: there is nothing white beside the right one.
        const beside = pixels(magick('beside.png', out, '-crop', '60x200+350+420', '+repage'));
        assert.ok(beside.every((value) => value === 255), platform);
      }
    },
  },
  {
    tool: 'id-photo-sheet', name: 'uses all the room of the sheet and says which copies did not fit',
    async run({ open }) {
      const session = await open({ plainHttp: true }), portrait = magick('portrait.png', '-size', '700x900', 'xc:#336699');
      for (const [preset, room, size, columns] of [['Passport 35x45 mm', 25, [413, 531], 5], ['US 2x2 inch', 15, [600, 600], 3], ['Square 40x40 mm', 24, [472, 472], 4]]) {
        const result = good(await session.runTool('id-photo-sheet', { files: portrait, preset, copies: 32 }));
        assert.equal(result.stats.Placed, String(room));
        assert.match(result.note, new RegExp(`room for ${room} photos of this size, so ${32 - room} of the 32 copies are missing`));
        const sheet = file('sheet.png', result.files.find(({ name }) => name.endsWith('.png')).bytes);
        for (let i = 0; i < room; i++) {
          const x = 60 + i % columns * (size[0] + 60), y = 60 + Math.floor(i / columns) * (size[1] + 60);
          for (const [across, down] of [[10, 10], [size[0] - 10, size[1] - 10]]) assert.deepEqual(colorAt(sheet, x + across, y + down), [0x33, 0x66, 0x99, 255], `${preset} ${i}`);
        }
        assert.ok(60 + columns * (size[0] + 60) <= 2480 && 60 + room / columns * (size[1] + 60) <= 3508, 'the whole photos are on the sheet');
      }
      const full = good(await session.runTool('id-photo-sheet', { files: portrait, preset: 'Passport 35x45 mm', copies: 25 }));
      assert.deepEqual([full.stats.Placed, full.note], ['25', undefined]);
    },
  },
  {
    tool: 'vignette-effect', name: 'transparent parts stay transparent',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const logo = magick('logo.png', '-size', '400x300', 'xc:none', '-fill', 'red', '-draw', 'circle 200,150 200,20'), full = magick('full.png', '-size', '400x300', 'xc:red');
      const opacity = (from) => toolCommand('magick', [from, '-alpha', 'extract', '-depth', '8', 'gray:-']), before = opacity(logo);
      for (const [id, values] of [['vignette-effect', {}], ['image-filters', { filter: 'Vignette' }], ['photo-editor', { filter: 'Vignette' }]]) {
        const out = saved(await session.runTool(id, { files: logo, amount: 50, ...values })), solid = saved(await session.runTool(id, { files: full, amount: 50, ...values }), 'solid.png');
        assert.ok(opacity(out).every((value, i) => Math.abs(value - before[i]) <= 1), id);
        // Where the logo is, it is as dark as a picture without transparent parts.
        assert.deepEqual(colorAt(out, 200, 30), colorAt(solid, 200, 30), id);
        assert.ok(colorAt(solid, 2, 2)[0] < 140, id);
      }
    },
  },
];
