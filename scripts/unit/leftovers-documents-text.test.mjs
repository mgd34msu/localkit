// Settings of Markdown texts, HTML to Markdown and back, guessing what a text is, places of headers and footers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import domino from '@mixmark-io/domino';
import { marked } from 'marked';
import { splitChapters } from '../../src/shared/epub.js';
import { plainBrackets } from '../../src/shared/diagram.js';
import { splitFrontmatter } from '../../src/shared/frontmatter.js';
import { htmlToMarkdown } from '../../src/shared/render.js';
import { textKind } from '../../src/shared/text-kind.js';
import { pageStamps } from '../../src/shared/page-text.js';
import { outline } from '../../src/shared/text-statistics.js';
import { tools } from '../../src/tools/business.js';
import { processorTime } from './processor-time.mjs';

const seconds = async (work) => { const start = processorTime(); await work(); return (processorTime() - start) / 1000; };

test('settings of a Markdown text also end at a line of three dots', async () => {
  const body = '# Intro\n\nNote: all good\n\n---\n\nmore text\n';
  for (const [text, data, rest] of [
    [`---\ntitle: X\n...\n${body}`, { title: 'X' }, body],
    [`---\r\ntitle: X\r\nauthor: Y\r\n... \r\n${body}`, { title: 'X', author: 'Y' }, body],
    ['---\ntitle: X\n...', { title: 'X' }, ''],
    // Three dots inside a value are a part of it, and four are text.
    ['---\ntitle: |\n  a\n  ...\nb: 1\n---\nBody', { title: 'a\n...\n', b: 1 }, 'Body'],
    ['---\nWait for it\n...\nBody\n---\n', null, '---\nWait for it\n...\nBody\n---\n'],
    ['Text\n\n---\ntitle: X\n...\n', null, 'Text\n\n---\ntitle: X\n...\n'],
  ]) assert.deepEqual(await splitFrontmatter(text).then(([found, end]) => [found && { ...found }, end]), [data, rest]);
  assert.deepEqual(await splitChapters(`---\ntitle: X\n...\n${body}`), [body]);
});

test('the outline leaves the settings of the text out', async () => {
  const text = '---\n# my comment\ntitle: X\ntags:\n  - a\n---\n# Real\n\n      ```\n# Second\n', [, body] = await splitFrontmatter(text);
  assert.deepEqual(outline(text, { from: text.length - body.length }).map(({ index, text: label }) => [label, text.slice(index, index + 3)]), [['Real', '# R'], ['Second', '# S']]);
  assert.equal(outline(text).length, 3);
});

const flat = (text) => text.replace(/\s+/g, ' ').trim();
const address = (href) => { try { return decodeURI(href); } catch { return href; } };
function read(html) {
  const { body } = domino.createDocument(html, true);
  return { text: flat(body.textContent), links: [...body.querySelectorAll('a[href]')].map((link) => [address(link.getAttribute('href')), flat(link.textContent)]) };
}
// Converts HTML to Markdown and back. The text and the links must be the same. A web or mail address in the text may be a
// link as well, but only to itself.
async function same(html) {
  const markdown = await htmlToMarkdown(html), before = read(html), after = read(await marked.parse(markdown)), about = `${html}\n${markdown}`;
  assert.equal(after.text, before.text, about);
  for (const link of after.links) {
    const own = before.links.findIndex((other) => other.join() === link.join());
    if (own >= 0) before.links.splice(own, 1);
    else assert.ok(['', 'http://', 'mailto:'].some((start) => link[0] === start + link[1]), `${link}: ${about}`);
  }
  assert.deepEqual(before.links, [], about);
}

test('HTML to Markdown and back keeps the text and the addresses of links', async () => {
  for (const [html, markdown] of [
    ['<p><a href="https://web.archive.org/web/*/example.com/*"><span>https://web.archive.org/web/*/example.com/*</span></a></p>', '[https://web.archive.org/web/\\*/example.com/\\*](https://web.archive.org/web/*/example.com/*)'],
    ['<a href="https://e.com/_next_/x"><span>https://e.com/_next_/x</span></a>', '[https://e.com/\\_next\\_/x](https://e.com/_next_/x)'],
    ['<a href="https://e.com/a[1"><b>https://e.com/a[1</b></a>', '[**https://e.com/a\\[1**](https://e.com/a[1)'],
    ['<p>[https://example.com]</p>', '\\[<https://example.com>\\]'],
    ['<p>[www.example.com/a_b], see https://example.com/a_b.</p>', '\\[[www.example.com/a\\_b](http://www.example.com/a_b)\\], see https://example.com/a_b.'],
    ['<p>https://e.com/_x_ <i>https://e.com/_x_</i> https://e.com/<b>x</b> https://<wbr>e.com/<wbr>a_b</p>', '<https://e.com/_x_> _<https://e.com/_x_>_ https\\://e.com/**x** https://e.com/a_b'],
    ['<p>https://e.com/web/* *https://e.com/web/* https://e.com* _https://e.com/a_</p>', '<https://e.com/web/*> \\*<https://e.com/web/>\\* <https://e.com>\\* \\_<https://e.com/a>\\_'],
    ['<p>first_last@example.com, _x_@example.com</p>', 'first_last@example.com, <_x_@example.com>'],
    ['<p>https://*.example.com https://*.example.org ~~old~~ ~5</p>', 'https://\\*.example.com https://\\*.example.org \\~\\~old\\~\\~ \\~5'],
    ['<p><i>Word</i>s, a<b>(b)</b>c, <b>a</b><b>b</b> <b>a<strong>b</strong></b></p>', '*Word*s, a<strong>(b)</strong>c, **a**<strong>b</strong> **ab**'],
    ['<p>Look!<a href="https://e.com/">here</a> Yes!</p>', 'Look\\![here](https://e.com/) Yes!'],
    ['<p>Call <code><a href="https://e.com/a_b">foo_bar</a>(<b>x</b>)</code></p>', 'Call [`foo_bar`](https://e.com/a_b)`(x)`'],
    ['<p><a href="https://e.com/">[7](x)</a></p>', '[\\[7\\]\\(x)](https://e.com/)'],
    ['<ul><li>1) one</li> <li>8.</li></ul>', '*   1\\) one\n*   8\\.'],
  ]) {
    assert.equal(await htmlToMarkdown(html), markdown);
    await same(html);
  }
});

test('300 random pieces of HTML keep their text and links as Markdown', async () => {
  let seed = 5;
  const below = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n; }, pick = (list) => list[below(list.length)];
  const web = () => pick(['https://e.com', 'http://web.archive.org', 'www.e.org', 'https://sub.e-x.com:80']) + pick(['', '/', '/a_b', '/_next_/x', '/web/*/x.com/*', '/a[1]', '/a[1', '/a]2', '/?q=a_b&c=d*', '/(wiki)', '/a_(b)', '/~u/_', '/a`b`', '/a|b']);
  const words = ['one', 'two_three', '_four_', '*five*', '[six]', '[7](x)', 'x_', '_y', '`z`', '8.', 'end.', '!', '[', ']', '*', '_', '**bold**', 'first_last@e.com', '(a_b@e.com)', 'a\\_b', '&', '<3', '~~s~~'];
  const around = () => { const found = web(); return pick([found, found, `(${found})`, `[${found}]`, `"${found}"`, `${found}.`, `[x](${found})`, `*${found}*`, `_${found}_`, `${found}]`]); };
  const text = () => Array.from({ length: 1 + below(3) }, () => (below(3) ? pick(words) : around())).join(' ').replaceAll('&', '&amp;').replaceAll('<', '&lt;');
  const piece = (deep) => {
    const kind = below(deep ? 7 : 2), tag = pick(['b', 'i', 'em', 'strong', 'span', 'code']);
    if (kind < 2) return text();
    if (kind < 4) return `<${tag}>${piece(kind > 2 && tag !== 'code')}</${tag}>`;
    return `<a href="${pick(['https://e.com', 'https://e.com/a_b', 'https://e.com/_x_/*y*', 'https://e.com/a[1', 'https://e.com/a_(b)', 'https://e.com/?a=1&amp;b=2'])}">${kind > 4 ? `<${tag}>${text()}</${tag}>` : text()}</a>`;
  };
  for (let i = 0; i < 300; i++) await same(pick([(html) => `<p>${html}</p>`, (html) => `<ul><li>${html}</li></ul>`, (html) => `<h2>${html}</h2>`])(Array.from({ length: 1 + below(3) }, () => piece(true)).join(pick([' ', ' ', '']))));
});

test('long texts without spaces are converted in a time that grows with their length only', async () => {
  for (const text of ['https://a]', 'a_b@', 'https://e.com/a_b,', '!', ']', '(https://e.com/_', 'www.']) assert.ok(await seconds(() => htmlToMarkdown(`<p>${text.repeat(100000 / text.length)}x</p>`)) < 5, text);
});

test('type names in angle brackets are told from the tags of a Mermaid diagram, and the labels of a flowchart keep every >', async () => {
  const plain = (text) => { const { source, restore } = plainBrackets(text); assert.equal(restore(source), text); return source.replaceAll('\u1438', '(').replaceAll('\u1433', ')'); };
  for (const [text, shown] of [
    ['+get(x: List<S>) int', '+get(x: List(S)) int'], ['Map<String, List<int[]>> x', 'Map(String, List(int[])) x'], ['Promise<string | null>', 'Promise(string | null)'],
    ['A["x<y"] --> B', 'A["x(y"] --> B'], ['A -->|a<b| C{c>d}', 'A -->|a(b| C{c>d}'], ['List<B> and <b>bold</b><br/>x', 'List(B) and <b>bold</b><br/>x'],
    ['<<interface>> Shop', '<<interface>> Shop'], ['state f<<fork>>', 'state f<<fork>>'], ['A <|-- B', 'A <|-- B'], ['a["x"] b<["to"]>(right)', 'a["x"] b<["to"]>(right)'], ['A <--> B', 'A <--> B'], ['</b> x', '(/b> x'],
  ]) assert.equal(plain(text), shown);
  // Mermaid drops every > from the labels of a flowchart. Arrows, tags, addresses and other diagrams keep theirs.
  for (const [text, shown] of [
    ['A{"amount > 100?"} --> B["a >= b"]', 'A{"amount ) 100?"} --> B["a )= b"]'], ['A[Menu > File] -->|a > b| B((x -> y))', 'A[Menu ) File] -->|a ) b| B((x -) y))'],
    ['A -- a > b --> B == c>d ==> C -. e > f .-> D', 'A -- a ) b --> B == c)d ==> C -. e ) f .-> D'], ['A>flag a > b] --> B>c]', 'A>flag a ) b] --> B>c]'], ['A<-->B; B<==>C; C-.->D; D--xE', 'A<-->B; B<==>C; C-.->D; D--xE'],
    ['subgraph one [s > t]', 'subgraph one [s ) t]'], ['A@{ shape: rect, label: "a > b } c > d" } --> B', 'A@{ shape: rect, label: "a ) b } c ) d" } --> B'], ['A["x<br>y > z"] --> B["<b>u > v</b>"]', 'A["x<br>y ) z"] --> B["<b>u ) v</b>"]'],
    ['A["1 > 2"]\n click A "https://x.example/?a>b" "tip > x"\n%% u > v\nB[c > d]', 'A["1 ) 2"]\n click A "https://x.example/?a>b" "tip > x"\n%% u > v\nB[c ) d]'], ['A[text > b --> B', 'A[text > b --> B'],
  ]) for (const head of ['flowchart LR\n ', 'graph TD; ', '\n---\ntitle: a > b\n---\n%% a > b\n\n%%{init: {"theme":"dark"}}%%\nflowchart LR\n']) assert.equal(plain(head + text), head + shown);
  for (const text of ['stateDiagram-v2\n A --> B : if x > 3', 'classDiagram\n class A["x > y"]', 'sequenceDiagram\n A->>B: [x > 3]']) assert.equal(plain(text), text);
  // Letters of the source that look like the brackets stay letters.
  const own = plainBrackets('\u1438\u1433 List<S>');
  assert.equal(own.restore(own.source), '\u1438\u1433 List<S>');
  for (const text of ['['.repeat(3e5), '"'.repeat(300001), '-- '.repeat(1e5), 'A[' + '<a '.repeat(1e5) + ']', '|"'.repeat(1e5), 'A[a > b] --> '.repeat(3e4)]) assert.ok(await seconds(() => plainBrackets('flowchart LR\n' + text)) < 2, text.slice(0, 12));
});

test('pay is calculated as far as the hours and weeks allow, and messages name the field', async () => {
  const pay = async (values) => { const { stats, note = '' } = await tools['salary-calculator'].run({ per: 'Year', hourly: 52000, hours: 40, weeks: 52, ...values }); return [Object.entries(stats).join(' '), note]; };
  const without = (fields, pays) => `Enter a number above 0 for ${fields} to see the ${pays} pay.`;
  assert.deepEqual(await pay({}), ['Hourly,25 Weekly,1000 Monthly,4333.33333333 Annual,52000', '']);
  assert.deepEqual(await pay({ hours: 0 }), ['Weekly,1000 Monthly,4333.33333333 Annual,52000', without('Weekly hours', 'hourly')]);
  assert.deepEqual(await pay({ per: 'Month', hourly: 4000, weeks: 0 }), ['Monthly,4000 Annual,48000', without('Paid weeks per year', 'hourly and weekly')]);
  assert.deepEqual(await pay({ per: 'Month', hourly: 4000, weeks: 0, hours: 0 }), ['Monthly,4000 Annual,48000', without('Paid weeks per year and Weekly hours', 'hourly and weekly')]);
  assert.deepEqual(await pay({ per: 'Week', hourly: 1000, hours: 0 }), ['Weekly,1000 Monthly,4333.33333333 Annual,52000', without('Weekly hours', 'hourly')]);
  assert.deepEqual(await pay({ per: 'Hour', hourly: 35, hours: 0 }), ['Weekly,0 Monthly,0 Annual,0', '']);
  // Every other calculator of the group: the message is about a field that the page shows.
  for (const [id, field] of [['conversion-rate', 'visits'], ['ctr-calculator', 'impressions'], ['cpm-calculator', 'impressions'], ['cpc-calculator', 'clicks']]) {
    const { fields, run } = tools[id], values = Object.fromEntries(fields.map((own) => [own.id, own.value]));
    await assert.rejects(async () => run({ ...values, [field]: 0 }), { message: `Enter a number above 0 for ${fields.find((own) => own.id === field).label}.` }, id);
  }
});

test('what a pasted text is, is guessed in a moment also for a long text without spaces', async () => {
  for (const [start, part, end] of [['a@', 'b.', '@'], ['a', 'a', '@b'], ['eyJ', 'a.', ''], ['+1', ' ', '1234567'], ['x="', '"', ''], ['https://', 'a', ' x']]) {
    assert.ok(await seconds(() => textKind(start + part.repeat(100000 / part.length) + end)) < 1, start);
  }
  assert.equal(textKind(` ${'a'.repeat(64)}@mail.example.com `).label, 'Looks like an email address');
  assert.equal(textKind(`${'a'.repeat(250)}@example.com`).label, 'Plain text');
});

test('header, footer and page number stay on low pages and apart from each other', () => {
  const measured = (text, { size }) => text.length * 0.5 * size, wanted = { header: 'Head', footer: 'Foot', numbers: true, place: 'br', format: 'of', number: 1, last: 3, align: 'left' };
  for (const size of [6, 10, 36]) for (const height of [3, 12, 20, 30, 50, 64, 72, 100, 792]) for (const some of [{}, { header: '' }, { footer: '', numbers: false }, { header: '', footer: '', place: 'tr' }]) {
    const spans = pageStamps({ width: 200, height }, { ...wanted, size, ...some }, measured).map(({ text, y, size: high }) => ({ text, from: y - 0.21 * high, to: y + 0.73 * high, high }));
    for (const { from, to } of spans) assert.ok(from > 0 && to < height, `${size} on ${height}: ${from} to ${to}`);
    const [header, footer] = ['Head', 'Foot'].map((text) => spans.find((span) => span.text === text));
    if (header && footer) assert.ok(footer.to < header.from, `${size} on ${height}: the header stands on the footer`);
    for (const place of ['br', 'tr']) {
      const [top, bottom, label] = pageStamps({ width: 200, height }, { ...wanted, size, place, align: 'right' }, measured).map(({ y, size: high }) => ({ from: y - 0.21 * high, to: y + 0.73 * high }));
      const order = [bottom, label, top];
      assert.ok(order[0].from > 0 && order[0].to < order[1].from && order[1].to < order[2].from && order[2].to < height, `${size} on ${height}: the page number ${place} stands on another line`);
    }
  }
  // Letters are made smaller only when smaller edges are not enough, and usual pages stay as they are.
  const places = (height, size = 10) => pageStamps({ width: 612, height }, { ...wanted, size }, measured).map((stamp) => [stamp.y, stamp.size]);
  assert.deepEqual(places(792), [[764, 10], [24, 10], [24, 10]]);
  assert.deepEqual(places(72), [[44, 10], [24, 10], [24, 10]]);
  assert.deepEqual(places(30).map(([, size]) => size), [10, 10, 10]);
});
