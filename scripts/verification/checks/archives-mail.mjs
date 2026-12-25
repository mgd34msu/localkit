import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { sampleFile } from '../archive-mail-samples.mjs';

const upload = (name, value) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(value) });
const named = (files) => files.map((file) => [file.name, file.bytes.toString('latin1')]);
async function zipNames(bytes) {
  const { ZipReader, BlobReader, TextWriter } = await import('@zip.js/zip.js');
  const reader = new ZipReader(new BlobReader(new Blob([bytes])));
  const entries = [];
  for (const entry of await reader.getEntries()) entries.push([entry.filename, entry.directory ? null : await entry.getData(new TextWriter(), { useWebWorkers: false })]);
  await reader.close();
  return entries;
}
// Unpacks an archive with the tar program and hands the folder to `look`.
async function untar(bytes, look) {
  const folder = await mkdtemp(join(tmpdir(), 'localkit-untar-'));
  try {
    await writeFile(join(folder, '..', folder.split('/').at(-1) + '.tar'), bytes);
    execFileSync('tar', ['-xf', folder + '.tar', '-C', folder], { env: { ...process.env, LC_ALL: 'C.UTF-8' }, stdio: 'pipe' });
    await look(folder);
  } finally { await rm(folder + '.tar', { force: true }); await rm(folder, { recursive: true, force: true }); }
}
const check = (tool, name, run, options = {}) => ({ tool, name, ...options, run: async ({ open }) => { const session = await open(options.session); await run((values, id = tool) => session.runTool(id, values), session); } });
const longPath = `long/${[0, 1, 2, 3, 4].map((i) => 'a-folder-with-a-long-name-' + i).join('/')}/annual report final version.txt`;
const russian = 'Документы/Квартальный отчёт за третий квартал 2024 года, ';
// Survey answers in Windows-1252. Read as UTF-16, the digits and tabs would be Chinese characters.
const survey = 'Qualité\tPrix\tService\tDélai\tAccueil\tNote\n' + Array.from({ length: 60 }, (_, row) => [1, 2, 3, 4, 5, 7].map((n) => row * n % 5 + 1).join('\t') + '\n').join('');
const crlf = 'Name;Preis\r\nPrénom;€ 10\r\nZoë;5\r\n';

export const checks = [
  check('tar-browser', 'LK-174 files of different sizes are complete', async (run) => {
    const result = await run({ files: sampleFile('sizes.tar') });
    assert.deepEqual(result.table.map((row) => row.slice(0, 2)), [['a.txt', '5'], ['b.txt', '3000'], ['c.txt', '3']]);
    assert.deepEqual(named(result.files), [['a.txt', 'hello'], ['b.txt', 'B'.repeat(3000)], ['c.txt', 'ccc']]);
  }),
  check('tar-tool', 'LK-174 files of different sizes are complete, over plain HTTP too', async (run) => {
    const result = await run({ mode: 'Browse', archiveFile: sampleFile('sizes.tar.gz') });
    assert.deepEqual(named(result.files), [['a.txt', 'hello'], ['b.txt', 'B'.repeat(3000)], ['c.txt', 'ccc']]);
  }, { session: { plainHttp: true } }),
  ...['tar-browser', 'tar-tool'].map((tool) => check(tool, 'LK-175 long and accented names, links and folders', async (run) => {
    for (const name of ['gnu.tar', 'python.tar']) {
      const result = await run(tool === 'tar-tool' ? { mode: 'Browse', archiveFile: sampleFile(name) } : { files: sampleFile(name) });
      assert.deepEqual(result.table, [
        ['links/target.txt', '12', 'File'], ['links/hard', '12', 'Same file as links/target.txt'], ['links/sym', '0', 'Link to target.txt'], ['links/empty/', '0', 'Directory'],
        [longPath, '15', 'File'], ['names/résumé.txt', '7', 'File'], ['names/日本語.txt', '8', 'File'],
      ]);
      assert.deepEqual(named(result.files), [['links/target.txt', 'target data\n'], ['links/hard', 'target data\n'], [longPath, 'long path data\n'], ['names/résumé.txt', 'resume\n'], ['names/日本語.txt', 'nihongo\n']]);
      assert.match(result.content, /1 link or special file is listed but cannot be downloaded/);
    }
    // Written by TAR Tool in LocalKit 1.1.0
    const old = await run(tool === 'tar-tool' ? { mode: 'Browse', archiveFile: sampleFile('old-localkit.tar') } : { files: sampleFile('old-localkit.tar') });
    assert.deepEqual(named(old.files), ['one', 'two'].map((name) => [`folder-${name}/${'x'.repeat(100)}/a.txt`, name]));
  })),
  check('tar-tool', 'LK-176 all 40 files are extracted', async (run) => {
    const { files } = await run({ mode: 'Browse', archiveFile: sampleFile('forty.tar') });
    const entries = await zipNames(files[0].bytes);
    assert.equal(entries.length, 40);
    assert.deepEqual(entries[39], ['file-39.txt', 'content 39\n']);
  }),
  check('iso-browser', 'LK-176 all 31 files are extracted', async (run) => {
    const { files } = await run({ files: sampleFile('files31.iso') });
    const entries = await zipNames(files[0].bytes);
    assert.equal(entries.length, 31);
    assert.deepEqual(entries[30], ['FILE30.TXT', 'iso 30\n']);
  }),
  check('tar-tool', 'LK-176 files beyond the 512 MB limit are counted in a message', async (run) => {
    const result = await run({ mode: 'Browse', archiveFile: sampleFile('huge.tar') });
    assert.deepEqual(result.table, [['huge.bin', '629145600', 'File'], ['small.txt', '5', 'File']]);
    assert.deepEqual(named(result.files), [['small.txt', 'small']]);
    assert.match(result.content, /1 file did not fit in the 512 MB limit and was not extracted/);
    assert.match((await run({ files: sampleFile('huge.tar') }, 'tar-browser')).error, /expands beyond 512 MB/);
  }),
  check('tar-browser', 'LK-557 damaged and cut archives give a message, foreign files an error', async (run) => {
    assert.match((await run({ files: sampleFile('cut.tar') })).error, /cut off: "big\.bin" should have 5000 bytes, but only 988/);
    assert.match((await run({ files: sampleFile('damaged.tar') })).content, /damaged after "a\.txt"/);
    assert.match((await run({ files: sampleFile('notes.tar') })).error, /may not be a TAR archive/);
    assert.match((await run({ mode: 'Browse', archiveFile: sampleFile('cut.tar') }, 'tar-tool')).error, /cut off/);
  }),
  check('tar-browser', 'a filter without a match says so', async (run) => {
    assert.match((await run({ files: sampleFile('sizes.tar'), filter: 'zzz' })).error, /No entry name contains "zzz"/);
    assert.deepEqual(named((await run({ files: sampleFile('sizes.tar'), filter: 'C.T' })).files), [['c.txt', 'ccc']]);
  }),
  check('tar-browser', 'repeated paths are all offered and the last keeps its name', async (run) => {
    const result = await run({ files: sampleFile('dup.tar') });
    assert.deepEqual(named(result.files), [['same (1).txt', 'first'], ['same.txt', 'second!'], ['o.txt', 'other']]);
    assert.match(result.content, /"same\.txt" is in this archive 2 times/);
  }),
  ...[true, false].map((gzip) => check('tar-tool', `LK-555 created archives keep non-English names, gzip ${gzip}`, async (run) => {
    const { files, content } = await run({ mode: 'Create', gzip, files: [upload('café.txt', 'one'), upload('日本語.txt', 'two'), upload('Ünicode ✓ Ā.txt', 'three'), upload('n'.repeat(120) + '.txt', 'four'), upload('café.txt', 'five')] });
    assert.equal(files[0].name, gzip ? 'archive.tar.gz' : 'archive.tar');
    assert.match(content, /Some chosen files have the same name, for example "café\.txt"\. The first one keeps it/);
    await untar(files[0].bytes, async (folder) => {
      const found = {};
      for (const name of await readdir(folder)) found[name] = await readFile(join(folder, name), 'utf8');
      assert.deepEqual(found, { 'café.txt': 'one', 'café (1).txt': 'five', '日本語.txt': 'two', 'Ünicode ✓ Ā.txt': 'three', ['n'.repeat(120) + '.txt']: 'four' });
    });
  })),
  check('tar-tool', 'LK-556 long paths of files sent from another tool are complete', async (run, session) => {
    const page = await session.openTool('tar-tool');
    const path = 'Projects/client-documents/' + 'quarterly/'.repeat(8) + 'report-final.txt';
    await page.evaluate((name) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File(['report'], name));
      const input = document.querySelector('#tool-form [name="files"]');
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, path);
    await page.locator('#tool-form #run').click();
    const link = page.locator('#result a.download-link');
    await link.waitFor();
    const bytes = Buffer.from(await link.evaluate(async (node) => Array.from(new Uint8Array(await (await fetch(node.href)).arrayBuffer()))));
    await untar(bytes, async (folder) => assert.equal(await readFile(join(folder, path), 'utf8'), 'report'));
  }),
  check('archive-converter', 'LK-552 long Russian and Chinese paths stay different and complete', async (run) => {
    await untar((await run({ files: sampleFile('russian.zip'), target: 'TAR' })).files[0].bytes, async (folder) => {
      assert.equal(await readFile(join(folder, russian + 'финальная версия.docx'), 'utf8'), 'final');
      assert.equal(await readFile(join(folder, russian + 'черновик.docx'), 'utf8'), 'draft');
    });
    await untar((await run({ files: sampleFile('cjk.zip'), target: 'TAR' })).files[0].bytes, async (folder) => {
      for (const letter of 'AB') assert.equal(await readFile(join(folder, '資料'.repeat(20) + letter + '.txt'), 'utf8'), letter);
    });
  }),
  check('archive-converter', 'LK-556 ordinary paths over 100 characters are accepted', async (run) => {
    const { files, error } = await run({ files: sampleFile('longpath.zip'), target: 'TAR' });
    assert.equal(error, undefined);
    await untar(files[0].bytes, async (folder) => {
      assert.equal(await readFile(join(folder, 'Projects/client-documents/' + 'quarterly/'.repeat(8) + 'report-final.txt'), 'utf8'), 'report');
      assert.equal(await readFile(join(folder, 'a'.repeat(60), 'b'.repeat(60) + '.txt'), 'utf8'), 'sixty');
      assert.equal(await readFile(join(folder, 'dir', 'c'.repeat(150) + '.txt'), 'utf8'), 'onefifty');
    });
  }),
  check('archive-converter', 'LK-551 empty folders and repeated paths are kept', async (run) => {
    const zip = await run({ files: sampleFile('emptydir.zip'), target: 'ZIP' });
    assert.deepEqual(await zipNames(zip.files[0].bytes), [['p/', null], ['p/f.txt', 'file'], ['hollow/', null], ['deep/er/hollow/', null]]);
    await untar((await run({ files: sampleFile('emptydir.zip'), target: 'TAR' })).files[0].bytes, async (folder) => {
      for (const name of ['hollow', 'deep/er/hollow']) assert.ok((await stat(join(folder, name))).isDirectory());
    });
    const twice = await run({ files: sampleFile('dup.zip'), target: 'ZIP' });
    assert.deepEqual(await zipNames(twice.files[0].bytes), [['n (1).txt', 'AAA'], ['n.txt', 'BBBBB'], ['o.txt', 'other']]);
    assert.match(twice.content, /"n\.txt" is in this archive 2 times/);
  }),
  check('archive-converter', 'names in a ZIP that are not stored as UTF-8 are kept', async (run) => {
    const names = ['Übersicht Köln.txt', 'Übersicht Bonn.txt', 'Rechnung Müller.pdf', 'Grüße.txt', 'Ordner für alles/', 'plain.txt'];
    const tar = await run({ files: sampleFile('cp437.zip'), target: 'TAR' });
    assert.match(tar.content, /Some file names in this ZIP do not say which encoding they use/);
    await untar(tar.files[0].bytes, async (folder) => {
      for (const name of names) if (!name.endsWith('/')) assert.equal(await readFile(join(folder, name), 'utf8'), 'data of ' + name);
      assert.ok((await stat(join(folder, 'Ordner für alles'))).isDirectory());
    });
    assert.deepEqual((await zipNames((await run({ files: sampleFile('cp437.zip'), target: 'ZIP' })).files[0].bytes)).map(([name]) => name), names);
    const list = await run({ files: sampleFile('cp437.zip') }, '7z-browser');
    assert.deepEqual(list.table.map((row) => row[0]), names);
    assert.deepEqual(named(list.files), names.filter((name) => !name.endsWith('/')).map((name) => [name, Buffer.from('data of ' + name).toString('latin1')]));
    // Names in other encodings with the UTF-8 name beside them, as WinRAR writes them
    const both = await run({ files: sampleFile('unicode-path.zip') }, '7z-browser');
    assert.deepEqual(both.table.map((row) => row[0]), ['отчёт.txt', '資料.txt']);
    assert.ok(!/do not say which encoding/.test(both.content));
    for (const name of ['russian.zip', 'dup.zip']) assert.ok(!/do not say which encoding/.test((await run({ files: sampleFile(name) }, '7z-browser')).content), name);
  }),
  check('archive-converter', 'links in a TAR stay links, or are reported when left out', async (run) => {
    await untar((await run({ files: sampleFile('gnu.tar'), target: 'TAR' })).files[0].bytes, async (folder) => {
      assert.equal(await readFile(join(folder, 'links/sym'), 'utf8'), 'target data\n');
      assert.equal(await readFile(join(folder, 'links/hard'), 'utf8'), 'target data\n');
      assert.equal(Math.round((await stat(join(folder, 'names/résumé.txt'))).mtimeMs / 1000), 1700000000);
    });
    const zip = await run({ files: sampleFile('gnu.tar'), target: 'ZIP' });
    assert.equal((await zipNames(zip.files[0].bytes)).length, 6);
    assert.match(zip.content, /1 link or special file was left out/);
  }),
  check('archive-converter', 'dates of a ZIP are kept, also when its list has another order', async (run) => {
    const date = (year) => new Date(year, 1, 3, 4, 5, 6).getTime() / 1000;
    const expected = { 'b.txt': 2001, 'same (1).txt': 2002, 'a.txt': 2003, 'same.txt': 2004, folder: 2005, 'été.txt': 2006 };
    await untar((await run({ files: sampleFile('dates.zip'), target: 'TAR' })).files[0].bytes, async (folder) => {
      for (const [name, year] of Object.entries(expected)) assert.equal(Math.round((await stat(join(folder, name))).mtimeMs / 1000), date(year), name);
      assert.equal(await readFile(join(folder, 'same (1).txt'), 'utf8'), 'first');
    });
  }),
  check('archive-converter', 'unknown and impossible dates become the current time', async (run) => {
    for (const [name, file, said] of [['links.tar.xz', 'd/orig.txt', true], ['far-future.tar', 'a.txt', false]]) {
      const tar = await run({ files: sampleFile(name), target: 'TAR' });
      assert.equal(/dates of the files could not be read/.test(tar.content), said, name);
      await untar(tar.files[0].bytes, async (folder) => assert.ok(Math.abs((await stat(join(folder, file))).mtimeMs - Date.now()) < 600000, name));
      assert.ok((await zipNames((await run({ files: sampleFile(name), target: 'ZIP' })).files[0].bytes)).some(([path]) => path === file));
    }
  }),
  ...['links.tar.xz', 'links.tar.bz2'].map((name) => check('7z-browser', `LK-551 hard links in ${name} are named`, async (run) => {
    const { table, content } = await run({ files: sampleFile(name) });
    assert.deepEqual(table.map((row) => [row[0], row[2]]), [['d/orig.txt', 'File'], ['d/hard.txt', 'Hard link'], ['d/sym', 'Link'], ['empty/', 'Directory']]);
    assert.match(content, /1 hard link \(a second name for a file in this archive\) cannot be unpacked/);
    assert.match((await run({ files: sampleFile(name), target: 'TAR' }, 'archive-converter')).content, /1 link or special file was left out\. 1 hard link/);
  })),
  check('7z-browser', 'LK-551 empty folders and repeated paths are listed', async (run) => {
    const folders = await run({ files: sampleFile('emptydir.zip') });
    assert.deepEqual(folders.table.map((row) => row[0]), ['p/', 'p/f.txt', 'hollow/', 'deep/er/hollow/']);
    const twice = await run({ files: sampleFile('dup.zip') });
    assert.deepEqual(named(twice.files), [['n (1).txt', 'AAA'], ['n.txt', 'BBBBB'], ['o.txt', 'other']]);
    assert.match(twice.content, /"n\.txt" is in this archive 2 times/);
  }),
  check('7z-browser', 'cut and foreign files give an error instead of empty files', async (run) => {
    assert.match((await run({ files: sampleFile('cut.zip') })).error, /"cut\.zip" is a ZIP archive that is cut off/);
    assert.match((await run({ files: upload('text.7z', 'just text\n') })).error, /No files could be read/);
  }),
  check('decompress-tool', 'LK-893 joined gzip parts', async (run) => {
    const { files } = await run({ files: sampleFile('joined.txt.gz') });
    assert.deepEqual(named(files), [['joined.txt', 'first\nsecond\n']]);
    assert.deepEqual(named((await run({ files: sampleFile('joined.tar.gz') }, 'tar-browser')).files).map(([name]) => name), ['a.txt', 'b.txt', 'c.txt']);
  }),
  check('decompress-tool', 'cut gzip files and other formats give an error, one part still works', async (run) => {
    const whole = gzipSync('hello '.repeat(500));
    assert.equal((await run({ files: upload('a.txt.gz', whole) })).files[0].bytes.toString(), 'hello '.repeat(500));
    assert.match((await run({ files: upload('a.txt.gz', whole.subarray(0, 30)) })).error, /cut off/);
    assert.match((await run({ files: upload('a.txt.gz', 'hello') })).error, /could not be decompressed as gzip/);
    const packed = await run({ files: upload('a.txt', 'hello'), mode: 'Compress' });
    assert.equal(gunzipSync(packed.files[0].bytes).toString(), 'hello');
  }),
  check('eml-viewer', 'LK-169 attachments of every length', async (run) => {
    assert.deepEqual(named((await run({ files: sampleFile('attachments.eml') })).files), [['n3.bin', 'ABC'], ['n4.bin', 'ABCD'], ['n5.bin', 'ABCDE']]);
    assert.match((await run({ files: sampleFile('broken.eml') })).content, /"a\.pdf": its encoded data is damaged or incomplete/);
  }),
  check('eml-viewer', 'LK-170 text inside a nested section', async (run) => {
    const result = await run({ files: sampleFile('nested.eml') });
    assert.match(result.text, /\n\nplain body here\n$/);
    assert.deepEqual(named(result.files), [['x.pdf', '%PDF-1.4 fake']]);
  }),
  check('eml-viewer', 'LK-171 the multi-part notice is not the body', async (run) => {
    const result = await run({ files: sampleFile('preamble.eml') });
    assert.equal(result.text, 'From: a@b.test\nSubject: Preamble\n\nthe real body\n');
  }),
  check('eml-viewer', 'LK-545 long subjects are decoded completely', async (run) => {
    const { stats } = await run({ files: sampleFile('subject.eml') });
    assert.equal(stats.Subject, 'Réunion de planification trimestrielle — préparation des budgets, présentation des résultats et clôture de l’année été');
    assert.equal(stats.From, 'José Núñez de la Torre y Fernández García <jose@example.test>');
  }),
  check('eml-viewer', 'LK-545 LK-546 long Japanese subjects and attachment names', async (run) => {
    const result = await run({ files: sampleFile('iso-2022-jp-long.eml') });
    assert.deepEqual([result.stats.Subject, result.stats.From], ['次回の会議についての重要なお知らせと資料の送付について', '山田 <y@example.test>']);
    assert.match(result.text, /\n\n本文です。\n$/);
    assert.deepEqual(named(result.files), [['次回の会議についての重要なお知らせと資料.pdf', '%PDF-1.4']]);
  }),
  check('mbox-viewer', 'LK-170 lines inside <pre> stay, after text without a tag too', async (run) => {
    const mail = 'From a@b.c Mon Jan  1 10:00:00 2024\nSubject: log\nContent-Type: text/html\n\nBackup log<pre>disk 1 ok\ndisk 2 ok\n  disk 3 FAILED</pre>\n';
    assert.match((await run({ files: upload('pre.mbox', mail) })).text, /\n\nBackup log\ndisk 1 ok\ndisk 2 ok\n {2}disk 3 FAILED$/);
  }),
  check('eml-viewer', 'LK-546 attachments with a name in any form or none', async (run) => {
    const result = await run({ files: sampleFile('names.eml') });
    assert.equal(result.stats.Attachments, '4');
    assert.deepEqual(named(result.files), [['Résumé 2024.pdf', 'resume'], ['plain.pdf', 'plain'], ['attachment-3.pdf', 'noname'], ['Très long nom de fichier — compte rendu détaillé de la réunion annuelle à Besançon, été 2024 (version finale).pdf', 'long']]);
  }),
  check('eml-viewer', 'LK-547 mail in other encodings', async (run) => {
    for (const [name, text] of [['windows-1252-8bit', 'Café déjà vu, prix 10 €\n'], ['windows-1252-quoted-printable', 'Café déjà vu, prix 10 €\n'], ['iso-8859-15-base64', 'Café déjà vu, prix 10 €\n'], ['koi8-r', 'Привет, как дела?\n'], ['iso-2022-jp', 'こんにちは世界\n'], ['gb2312', '你好，世界\n']]) {
      assert.equal((await run({ files: sampleFile(name + '.eml') })).text, 'Subject: c\n\n' + text, name);
    }
  }),
  check('eml-viewer', 'LK-547 LK-548 attachments without base64 keep every byte', async (run) => {
    assert.deepEqual(named((await run({ files: sampleFile('eightbit.eml') })).files), [['raw.bin', '\0\xff\xe9\x80=\r\n\x01'], ['mid.csv', 'a,b\r\n1,2'], ['last.csv', 'line one\r\nline  two\xc3\xa9']]);
  }),
  check('eml-viewer', 'HTML-only mail shows its text without styles, and other files give an error', async (run) => {
    assert.match((await run({ files: sampleFile('html.eml') })).text, /\n\nHello & welcome back\nPrix\u202f: 10 € été$/);
    assert.match((await run({ files: upload('x.eml', 'no mail at all') })).error, /No mail headers were found/);
  }),
  check('eml-viewer', 'LK-170 text with a file name, UTF-16 files and Windows-1252 codes', async (run) => {
    const head = 'From: a@x.org\nSubject: ';
    const one = await run({ files: upload('named.eml', head + 'one\nContent-Type: text/plain; charset=utf-8; name="message.txt"\n\nThe message itself.') });
    assert.match(one.text, /\n\nThe message itself\.$/);
    assert.deepEqual(named(one.files), [['message.txt', 'The message itself.']]);
    const two = await run({ files: { name: 'u16.eml', mimeType: '', buffer: Buffer.from('\ufeffSubject: héllo\r\n\r\nbody é\r\n', 'utf16le') } });
    assert.equal(two.text, 'Subject: héllo\n\nbody é\n');
    const three = await run({ files: upload('ent.eml', head + 'three\nContent-Type: text/html\n\n<p>It&#146;s &#147;ok&#148; &#150; 5 &#128;</p>') });
    assert.match(three.text, /\n\nIt’s “ok” – 5 €$/);
  }),
  check('mbox-viewer', 'LK-549 all 13 messages are shown', async (run) => {
    const { text, stats } = await run({ files: sampleFile('thirteen.mbox') });
    assert.equal(stats.Messages, '13');
    for (let i = 1; i <= 13; i++) assert.ok(text.includes(`Body number ${i} here.`), 'message ' + i);
  }),
  check('mbox-viewer', 'LK-549 mailing list separators, and an error without messages', async (run) => {
    assert.equal((await run({ files: sampleFile('mailman.mbox') })).stats.Messages, '3');
    assert.match((await run({ files: upload('x.mbox', 'no mailbox') })).error, /No messages were found/);
  }),
  check('mbox-viewer', 'LK-549 a very large mailbox says how much is shown and offers all of it', async (run) => {
    const message = (i) => `From a@b.c Mon Jan  1 10:00:00 2024\nSubject: M${i}\n\n${'x'.repeat(99)}\n`.replace(/x{99}\n$/, ('x'.repeat(99) + '\n').repeat(3000)) + `end ${i}\n\n`;
    const { text, content, files, stats } = await run({ files: upload('big.mbox', [1, 2, 3, 4, 5].map(message).join('')) });
    assert.equal(stats.Messages, '5');
    assert.match(content, /The text shows the first 3 of 5 messages\. The file holds all of them/);
    assert.ok(text.includes('end 3') && !text.includes('end 4'));
    assert.equal(files[0].name, 'big.txt');
    assert.ok(files[0].bytes.toString().trimEnd().endsWith('end 5'));
  }),
  check('mbox-viewer', 'LK-169 LK-170 LK-171 LK-545 LK-547 mails in a mailbox', async (run) => {
    const result = await run({ files: sampleFile('py.mbox') });
    assert.deepEqual(result.table.map((row) => row[1]), ['Größe one', 'Größe two']);
    assert.match(result.text, /\n\nCafé 10 €\nFrom the start\n/);
    const separator = '\n\nFrom a@b.c Mon Jan  1 10:00:00 2024\n';
    const joined = Buffer.concat(['nested', 'preamble', 'subject'].flatMap((name) => [Buffer.from(separator.slice(name === 'nested' ? 2 : 0)), sampleFile(name + '.eml').buffer]));
    const { text } = await run({ files: { name: 'three.mbox', mimeType: '', buffer: joined } });
    assert.ok(text.includes('Attachments: x.pdf\n\nplain body here\n'));
    assert.ok(text.includes('Attachments: p.pdf\n\nthe real body\n'));
    assert.ok(text.includes('clôture de l’année été'));
    assert.ok(!text.includes('Content-Type') && !text.includes('multi-part message'));
  }),
  ...['eol-fixer', 'line-ending-converter'].map((tool) => check(tool, 'LK-560 files keep their encoding', async (run) => {
    const expected = { 'cp1252.csv': Buffer.from(crlf.replaceAll('€', '\x80'), 'latin1'), 'utf8bom.csv': Buffer.from('\ufeff' + crlf), 'u16le.csv': Buffer.from('\ufeff' + crlf, 'utf16le'), 'u16be.csv': Buffer.from('\ufeff' + crlf, 'utf16le').swap16(), 'u16le-nobom.csv': Buffer.from(crlf, 'utf16le') };
    for (const [name, bytes] of Object.entries(expected)) {
      const { files } = await run({ files: sampleFile(name), [tool === 'eol-fixer' ? 'eol' : 'target']: 'CRLF' });
      assert.equal(files[0].bytes.toString('hex'), bytes.toString('hex'), name);
    }
    const { files, table } = await run({ files: upload('survey.tsv', Buffer.from(survey, 'latin1')), [tool === 'eol-fixer' ? 'eol' : 'target']: 'CRLF' });
    assert.equal(files[0].bytes.toString('latin1'), survey.replaceAll('\n', '\r\n'));
    if (tool === 'line-ending-converter') assert.deepEqual(table[0].map(String), ['survey.tsv', '61', '0', '0']);
  })),
  check('encoding-detector', 'LK-560 the sample is readable in every encoding', async (run) => {
    for (const [name, encoding, mark] of [['cp1252.csv', 'Windows-1252 (likely)', 'None'], ['u16le-nobom.csv', 'UTF-16 LE', 'None'], ['u32le.csv', 'UTF-32 LE', 'UTF-32 LE'], ['u16be.csv', 'UTF-16 BE', 'UTF-16 BE']]) {
      const { stats, text } = await run({ files: sampleFile(name) });
      assert.deepEqual([stats.Encoding, stats['Byte order mark'], text], [encoding, mark, crlf.replaceAll('\r', '')]);
    }
  }),
  check('encoding-converter', 'LK-560 UTF-16 without a mark and UTF-32 become UTF-8', async (run) => {
    for (const [name, detected] of [['u16le-nobom.csv', 'UTF-16LE without BOM'], ['u32le.csv', 'UTF-32LE with BOM'], ['u16le.csv', 'UTF-16LE with BOM'], ['cp1252.csv', 'Windows-1252 (fallback)']]) {
      const { stats, files } = await run({ files: sampleFile(name) });
      assert.deepEqual([stats.Detected, files[0].bytes.toString()], [detected, crlf.replaceAll('\r', '')]);
    }
    // Russian, both byte orders
    const swapped = Buffer.from('Аргументом опции', 'utf16le').swap16();
    const russian = await run({ files: upload('be.txt', swapped) });
    assert.deepEqual([russian.stats.Detected, russian.files[0].bytes.toString()], ['UTF-16BE without BOM', 'Аргументом опции']);
    // Short texts: the zero byte of the colon shows the order, and without one both readings can be words.
    for (const [text, bytes, order] of [['警告:', Buffer.from('警告:', 'utf16le'), 'LE'], ['上海\n', Buffer.from('上海\n', 'utf16le'), 'LE'], ['你好。', Buffer.from('你好。', 'utf16le').swap16(), 'BE'], ['警告:', Buffer.from('警告:', 'utf16le').swap16(), 'BE']]) {
      const short = await run({ files: upload('short.txt', bytes) });
      assert.deepEqual([short.stats.Detected, short.files[0].bytes.toString()], [`UTF-16${order} without BOM`, text]);
    }
    const unclear = await run({ files: upload('unclear.txt', Buffer.from('가이아나', 'utf16le')) });
    assert.deepEqual([unclear.stats.Detected, unclear.files[0].bytes.toString()], ['UTF-16LE without BOM (likely)', '가이아나']);
    assert.match(unclear.content, /does not say in which order its bytes are stored/);
    assert.match((await run({ files: sampleFile('cp1252.csv') })).content, /does not name its encoding, so it was read as Windows-1252/);
    const answers = upload('survey.tsv', Buffer.from(survey, 'latin1')), table = await run({ files: answers });
    assert.deepEqual([table.stats.Detected, table.files[0].bytes.toString()], ['Windows-1252 (fallback)', survey]);
    assert.equal((await run({ files: answers }, 'encoding-detector')).stats.Encoding, 'Windows-1252 (likely)');
    // UTF-8 with zero bytes, as written by find -print0, is not UTF-16.
    const text = 'привет.txt\0мир.txt\0\nстрока\n', list = upload('list.txt', text);
    assert.equal((await run({ files: list })).files[0].bytes.toString(), text);
    assert.equal((await run({ files: list }, 'encoding-detector')).stats.Encoding, 'UTF-8');
    assert.equal((await run({ files: list, target: 'CRLF' }, 'line-ending-converter')).files[0].bytes.toString(), text.replaceAll('\n', '\r\n'));
    assert.equal((await run({ files: list, eol: 'CRLF' }, 'eol-fixer')).files[0].bytes.toString(), text.replaceAll('\n', '\r\n'));
  }),
  check('mojibake-fixer', 'LK-178 the usual damage is repaired and other characters stay', async (run) => {
    for (const [input, text] of [['Donâ€™t', 'Don’t'], ['10 â‚¬', '10 €'], ['naÃ¯ve 你 😀 €5', 'naïve 你 😀 €5'], ['It’s a cafÃ©', 'It’s a café'], ['2024ë…„ 10ì›” 30ì\u009d¼', '2024년 10월 30일'], ['Le mot «\u00a0café\u00a0» est donnÃ©', 'Le mot «\u00a0café\u00a0» est donné']]) assert.equal((await run({ input })).text, text);
    for (const input of ['你好', '“CAFÉ”', 'Le mot «\u00a0café\u00a0» est correct', '„MENÜ“']) assert.match((await run({ input })).error, /could not be repaired/);
    assert.equal((await run({ input: 'plain' })).stats.Changed, 'No');
  }),
];
