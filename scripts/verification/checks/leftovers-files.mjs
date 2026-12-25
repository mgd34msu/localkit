// Damaged and unusual archives, medical pictures and checksum files in the tools that open them.
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { BlobWriter, TextReader, ZipWriter } from '@zip.js/zip.js';
import { writeTar } from '../../../src/shared/tar-files.js';
import { dicomFile, picture, zipFile } from '../file-samples.mjs';

const upload = (name, value, mimeType = '') => ({ name, mimeType, buffer: Buffer.from(value) });
const named = (result) => result.files.map((file) => [file.name, file.bytes.toString('latin1')]);
const check = (tool, name, run, options = {}) => ({ tool, name, run: async ({ open }) => { const session = await open(options); await run((values, id = tool) => session.runTool(id, values), session); } });
const six = Array.from({ length: 6 }, (_, i) => ({ name: `f${i}.txt`, data: new Uint8Array(2800).fill(65 + i) }));
const tar = Buffer.concat(writeTar(six)), STEP = 512 + 3072, whole = (...list) => list.map((i) => [six[i].name, Buffer.from(six[i].data).toString()]);
async function lockedZip() {
  const writer = new ZipWriter(new BlobWriter(), { password: 'right', useWebWorkers: false });
  await writer.add('e.txt', new TextReader('secret'));
  return Buffer.from(await (await writer.close()).arrayBuffer());
}

export const checks = [
  check('tar-browser', 'the complete files of a cut or damaged TAR are offered, with a message', async (run) => {
    const damaged = Buffer.from(tar);
    damaged[3 * STEP + 5] ^= 1;
    for (const [id, values] of [['tar-browser', (files) => ({ files })], ['tar-tool', (archiveFile) => ({ mode: 'Browse', archiveFile })], ['7z-browser', (files) => ({ files })]]) {
      for (const bytes of [tar.subarray(0, 9000), gzipSync(tar.subarray(0, 9000))]) {
        const cut = await run(values(upload('cut.tar', bytes)), id);
        assert.deepEqual(named(cut), whole(0, 1), id);
        assert.match(cut.content, /cut off: "f2\.txt" should have 2800 bytes, but only 1320 are there/, id);
      }
      const rest = await run(values(upload('damaged.tar', damaged)), id);
      assert.deepEqual(named(rest), whole(0, 1, 2, 4, 5), id);
      assert.match(rest.content, /damaged after "f2\.txt".*files are missing/, id);
    }
  }, { plainHttp: true }),
  check('archive-converter', 'a TAR without its end is converted with a message', async (run) => {
    for (const target of ['ZIP', 'TAR']) assert.match((await run({ files: upload('edge.tar', tar.subarray(0, 2 * STEP)), target })).content, /The archive has no end mark\. If it was cut off, files are missing/);
    assert.match((await run({ files: upload('edge.tgz', Buffer.concat([gzipSync(tar), Buffer.from('1234567')])) }, '7z-browser')).content, /7 bytes after the gzip data were ignored/);
  }),
  check('archive-converter', 'a ZIP with a name outside its folder keeps its dates and opens in ZIP Browser', async (run) => {
    const files = upload('odd.zip', zipFile([['../up.txt', 'one'], ['C:/x.txt', 'two']]));
    const packed = await run({ files, target: 'TAR' }), bytes = packed.files[0].bytes;
    assert.doesNotMatch(packed.content, /dates of the files could not be read/);
    assert.match(packed.content, /2 names lead out of the folder that an archive is unpacked into and were changed, for example "\.\.\/up\.txt"/);
    assert.equal(new Date(parseInt(bytes.toString('latin1', 136, 147), 8) * 1000).toISOString().slice(0, 10), '2020-05-06');
    const zip = await run({ files, target: 'ZIP' }), back = await run({ files: upload('odd.zip', zip.files[0].bytes), extract: true }, 'zip-browser');
    assert.deepEqual(named(back), [['up.txt', 'one'], ['C_/x.txt', 'two']]);
  }),
  check('zip-tool', 'unusual and repeated names', async (run) => {
    for (const id of ['zip-tool', 'zip-browser']) assert.deepEqual(named(await run({ files: upload('abs.zip', zipFile([['/abs.txt', 'one'], ['b.txt', 'two']])), extract: true }, id)), [['abs.txt', 'one'], ['b.txt', 'two']]);
    const twice = await run({ files: upload('rep.zip', zipFile([['a.txt', 'OLD'], ['b.txt', 'b'], ['a.txt', 'NEW!']])) });
    assert.deepEqual(named(twice), [['a (1).txt', 'OLD'], ['b.txt', 'b'], ['a.txt', 'NEW!']]);
    assert.match(twice.content, /"a\.txt" is in this archive 2 times\. All copies are offered\. The last one keeps the plain name/);
    assert.match((await run({ files: upload('old.zip', zipFile([[Buffer.from([0x93, 0xfa, 0x2e, 0x74]), 'x']])) })).content, /read as CP437/);
  }, { plainHttp: true }),
  check('zip-browser', 'files that are not a ZIP or need a password give a plain message', async (run) => {
    const pdf = upload('contract.pdf', '%PDF-1.4\n' + 'x'.repeat(300)), locked = upload('locked.zip', await lockedZip());
    for (const [id, more] of [['zip-browser'], ['zip-tool'], ['zip-doctor'], ['cbz-reader'], ['secret-scanner', { mode: 'ZIP archive' }]]) assert.equal((await run({ files: pdf, ...more }, id)).error, '"contract.pdf" is not a ZIP archive.', id);
    assert.equal((await run({ files: locked }, 'zip-tool')).error, '"e.txt" is protected by a password. Enter the password of the archive.');
    for (const id of ['7z-browser', 'archive-converter']) assert.equal((await run({ files: locked }, id)).error, '"locked.zip" is protected by a password, which cannot be entered here. ZIP Tool can extract its files with the password.', id);
  }),
  check('7z-browser', 'files whose checksum does not match are named', async (run) => {
    const files = [['a.txt', 'hello'], ['b.txt', 'two']], wrong = upload('wrong.zip', zipFile(files, { wrong: 0 }));
    for (const id of ['7z-browser', 'archive-converter']) {
      assert.match((await run({ files: wrong }, id)).content, /This file is damaged, because the checksum does not match: a\.txt\./, id);
      assert.doesNotMatch((await run({ files: upload('right.zip', zipFile(files)) }, id)).content, /checksum/, id);
    }
  }),
  check('decompress-tool', 'a large gzip file that is cut off gives a message', async (run) => {
    const packed = gzipSync(Buffer.from(Array.from({ length: 700000 }, (_, i) => (Math.imul(i, 2654435761) >>> 0).toString(36) + ' line\n').join('')));
    assert.match((await run({ files: upload('big.txt.gz', packed.subarray(0, packed.length - 1000)) })).error, /This gzip file is cut off, so part of its data is missing/);
  }),
  check('dicom-viewer', 'pictures whose lowest value is white, and filler stored as an unsigned number', async (run) => {
    const PIXELS = 0x7fe00010, words = (...values) => Buffer.from(Int16Array.from(values).buffer);
    const white = await run({ files: upload('white.dcm', dicomFile('.1', [...picture(4, 1, 8, { colours: 'MONOCHROME1' }), [PIXELS, 'OB', Buffer.from([0, 1, 19, 255])]])) });
    assert.equal(white.stats['Black to white'], '255 to 0');
    const filler = await run({ files: upload('ct.dcm', dicomFile('.1', [...picture(4, 1, 16, { signed: 1, more: [[0x00280120, 'US', [63536]]] }), [PIXELS, 'OW', words(-2000, 20, 150, 279)]])) });
    assert.equal(filler.stats['Black to white'], '20 to 279');
  }),
  // As in Firefox, which gives the files of a folder no type.
  check('file-size-analyzer', 'files without a type get one from their name', async (run, { page, openTool }) => {
    await openTool('file-size-analyzer');
    await page.evaluate(() => {
      const list = new DataTransfer(), input = document.querySelector('#tool-form [name="files"]');
      for (const [i, name] of ['a.txt', 'b.json', 'c.md', 'd.zzz'].entries()) list.items.add(new File(['x'.repeat(9 - i)], name));
      input.files = list.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.click('#tool-form #run');
    await page.waitForSelector('#result td');
    assert.deepEqual(await page.locator('#result tbody tr td:last-child').allTextContents(), ['text/plain', 'application/json', 'text/markdown', 'Unknown']);
  }),
  check('home', 'a SHA256SUMS file opens Checksum File Verifier', async (run, session) => {
    const { page } = session;
    await page.goto('about:blank');
    await page.goto(session.origin + '/#/');
    await page.waitForSelector('#main > *');
    await page.setInputFiles('#universal-file', upload('SHA256SUMS', '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824  a.txt\n'));
    await page.waitForFunction(() => location.hash.startsWith('#/tool/') && document.querySelector('.drop-banner'));
    assert.equal(await page.evaluate(() => location.hash), '#/tool/sums-verifier');
  }),
];
