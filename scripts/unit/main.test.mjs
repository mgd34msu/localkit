// The page is made of src/main.js and four files that it imports: page-parts.js, recipes-page.js, result-view.js and your-files.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fitText } from '../../src/shared/file-routing.js';

const root = new URL('../../src/', import.meta.url);
const read = (name) => readFileSync(new URL(name, root), 'utf8');
const MADE = { createRecipesPage: 'recipes-page.js', createResultView: 'result-view.js', createYourFiles: 'your-files.js' };

test('every part of the page gets from main.js what it takes', () => {
  const main = read('main.js');
  for (const [name, file] of Object.entries(MADE)) {
    const taken = read(file).match(new RegExp(`function ${name}\\(page\\) \\{\\n  \\(\\{ ([^}]+) \\} = page\\);`))[1].split(', ');
    const given = main.match(new RegExp(`^${name}\\(\\{ (.+) \\}\\);$`, 'm'))[1].split(', ').map((part) => part.match(/^\w+/)[0]);
    assert.deepEqual(given, taken, `src/main.js gives ${name}() other names than src/${file} takes. A missing one is undefined there.`);
    assert.ok(read(file).includes(`\nlet ${taken.join(', ')};\n`), `src/${file} declares what it takes`);
  }
});

// main.js starts the page. A file that imported it would run before main.js has defined anything.
test('no file imports main.js', () => {
  const files = readdirSync(root, { recursive: true }).filter((name) => name.endsWith('.js'));
  assert.ok(files.length > 100);
  assert.deepEqual(files.filter((name) => /(?:from|import|import\()\s*'[./]*\/main\.js'/.test(read(name))), []);
});

test('a field of one line gets one line of a text', () => {
  const line = { type: 'text' }, box = { type: 'textarea' };
  assert.deepEqual(fitText(box, 'a\nb'), { text: 'a\nb', lines: 1 });
  assert.deepEqual(fitText(line, 'a b'), { text: 'a b', lines: 1 });
  assert.deepEqual(fitText(line, 'a b\n'), { text: 'a b', lines: 1 });
  assert.deepEqual(fitText(line, '\r\n \r\n10.0.0.1\r\n10.0.0.2\r10.0.0.3\n'), { text: '10.0.0.1', lines: 3 });
  assert.deepEqual(fitText(line, '\n \n'), { text: '', lines: 0 });
});
