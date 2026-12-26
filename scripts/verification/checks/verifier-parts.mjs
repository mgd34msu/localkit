// Checks single comparisons of "npm run verify": one plausible mistake in a tool or Studio must not pass, and right
// tools must pass with any font. LOCALKIT_VERIFIER_SCRIPT names another verify-tools.mjs, see verifier.mjs.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { engine } from '../other-browsers.mjs';
import { failed, passed, verify } from './verifier.mjs';

const inTool = (...ids) => `${JSON.stringify(ids)}.includes(location.hash.split('/tool/')[1])`;
// Changes the page after every result. `change` gets the element #result and must do nothing the second time.
const afterwards = (change) => `new MutationObserver(() => {
  const result = document.querySelector('#result');
  if (result) (${change})(result);
}).observe(document, { subtree: true, childList: true });`;
const all = [
  {
    tool: 'random-hex',
    name: 'LK-272 random values that are always the same make a tool fail',
    async run({ origin }) {
      const ids = ['random-hex', 'random-base64', 'secret-generator', 'pin-generator', 'uuid-generator', 'dice-roller', 'random-picker'];
      // The same numbers in every run, but not all alike
      const run = await verify(origin, ids, {
        script: `let state = 1;
          document.addEventListener('click', (event) => event.target.closest?.('#run') && (state = 1), true);
          crypto.getRandomValues = (list) => {
            const bytes = new Uint8Array(list.buffer, list.byteOffset, list.byteLength);
            for (let i = 0; i < bytes.length; i++) bytes[i] = (state = (state * 48271) % 2147483647) >> 8;
            return list;
          };`,
      });
      for (const id of ids) failed(run, id);
      const flat = await verify(origin, ids.slice(0, 3), { script: 'crypto.getRandomValues = (list) => list.fill(7);' });
      for (const id of ids.slice(0, 3)) failed(flat, id);
    },
  },
  {
    tool: 'pdf-sign',
    name: 'LK-272 another order, place, size or spelling and a missing text make a tool fail',
    async run({ origin }) {
      const ids = ['query-string-parser', 'hashtag-formatter', 'authorized-keys-linter', 'pattern-generator', 'css-pattern-generator', 'pdf-sign', 'pdf-annotate', 'barcode-generator'];
      const run = await verify(origin, ids, {
        script:
          afterwards(`(result) => {
            const rows = result.querySelector('tbody');
            if (rows && !rows.dataset.done && ${inTool('query-string-parser')}) {
              rows.dataset.done = '';
              rows.append(...[...rows.rows].reverse());
            }
            const text = result.querySelector('.text-output');
            if (${inTool('hashtag-formatter')} && text?.textContent.includes('O')) text.textContent = text.textContent.toLowerCase();
            for (const cell of ${inTool('authorized-keys-linter')} ? result.querySelectorAll('td:last-child') : []) if (cell.textContent !== 'None') cell.textContent = 'None';
          }`) +
          `const { arc } = CanvasRenderingContext2D.prototype;
          CanvasRenderingContext2D.prototype.arc = function (x, y, radius, ...rest) { return arc.call(this, x, y, radius * 2, ...rest); };
          document.addEventListener('click', (event) => {
            if (!event.target.closest?.('#run')) return;
            const fields = document.querySelector('#tool-form').elements;
            if (${inTool('pdf-sign', 'pdf-annotate')}) fields.x.value = 56;
            if (${inTool('barcode-generator')}) fields.caption.checked = false;
          }, true);`,
      });
      for (const id of ids) failed(run, id);
    },
  },
  {
    tool: 'add-caption',
    name: 'LK-272 words in pictures are read with a monospace font, and one wrong letter makes a tool fail',
    async run({ origin }) {
      const folder = await mkdtemp(join(tmpdir(), 'lkf-'));
      try {
        const packages = fileURLToPath(new URL('../../../node_modules', import.meta.url));
        // Firefox and WebKit show nothing in the Foxit fonts, and they ask for another name where a page wants system-ui.
        const name = { firefox: 'sans-serif', webkit: 'Sans' }[engine] ?? 'system-ui';
        const [font, ...folders] = engine ? ['KaTeX_Typewriter', 'katex/dist/fonts', 'pdfjs-dist/standard_fonts'] : ['Chrom Fixed OTF', 'pdfjs-dist/standard_fonts'];
        await writeFile(
          join(folder, 'fonts.conf'),
          `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig>${folders.map((name) => `<dir>${packages}/${name}</dir>`).join('')}<cachedir>${folder}/cache</cachedir>` +
            `<match><test name="family"><string>${name}</string></test><edit name="family" mode="assign" binding="strong"><string>${font}</string></edit></match></fontconfig>`,
        );
        // The pages of Firefox may otherwise read fonts only from the folders of the system.
        const env = { FONTCONFIG_FILE: join(folder, 'fonts.conf'), MOZ_DISABLE_CONTENT_SANDBOX: '1' };
        const ids = ['add-caption', 'batch-watermark', 'placeholder-image', 'x-header-image', 'text-favicon', 'pdf-redact', 'pdf-color-adjust'];
        const right = await verify(origin, ids, { env });
        for (const id of ids) passed(right, id);
        const words = ['add-caption', 'batch-watermark', 'x-header-image'];
        const wrong = await verify(origin, words, {
          env,
          script: `for (const name of ['fillText', 'strokeText']) {
            const draw = CanvasRenderingContext2D.prototype[name];
            CanvasRenderingContext2D.prototype[name] = function (text, ...rest) {
              return draw.call(this, new Error().stack.includes('/assets/') ? text.replace(/o(?=[^o]*$)/, 'c') : text, ...rest);
            };
          }`,
        });
        for (const id of words) failed(wrong, id, /The words are not/);
      } finally {
        await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      }
    },
  },
  {
    tool: 'social-suite',
    name: 'LK-272 a Studio that throws an error while it is left or cannot export fails',
    async run({ origin }) {
      const run = await verify(origin, ['social-suite', 'text-suite'], {
        script: `
          const { removeEventListener } = EventTarget.prototype;
          EventTarget.prototype.removeEventListener = function (...args) {
            if (window.wasInStudio && location.hash === '#/' && new Error().stack.includes('/assets/')) throw new ReferenceError('links is not defined');
            return removeEventListener.apply(this, args);
          };
          setInterval(() => { if (${inTool('social-suite')} && document.querySelector('#tool-widget [data-export-current]')) window.wasInStudio = true; }, 50);
          const { click } = HTMLAnchorElement.prototype;
          HTMLAnchorElement.prototype.click = function () {
            if (this.hasAttribute('download') && ${inTool('text-suite')}) throw new ReferenceError('links is not defined');
            return click.call(this);
          };
          document.addEventListener('click', (event) => ${inTool('text-suite')} && event.target.closest?.('a[download]') && event.preventDefault(), true);`,
      });
      failed(run, 'social-suite', /links is not defined/);
      failed(run, 'text-suite', /Nothing was exported/);
      assert.equal(run.code, 1);
    },
  },
];
export const checks = all.map((check) => ({ timeout: 240000, ...check }));
