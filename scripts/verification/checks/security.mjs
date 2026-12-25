// Security tools through the page: what Secret Scanner and Metadata Scrubber leave in a text or file, photos with damaged
// metadata, and the IV in the text of AES Cipher.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { gpsJpeg, pixel } from '../metadata-samples.mjs';
import { pemBlock } from '../scanner-samples.mjs';

const folder = mkdtempSync(join(tmpdir(), 'security-'));
process.on('exit', () => rmSync(folder, { recursive: true, force: true }));

export const checks = [
  {
    tool: 'secret-scanner',
    name: 'keys in Base64 with short lines or in parts, and both logins of a curl command over several lines, are hidden',
    async run({ open }) {
      const { runTool } = await open({ plainHttp: true }), pem = pemBlock('PRIVATE KEY');
      const short = Buffer.from(pem).toString('base64').match(/.{1,40}/g).join('\n  '), parts = pem.trimEnd().split('\n').map((line) => Buffer.from(line + '\n').toString('base64')).join('\n  ');
      const { text, table } = await runTool('secret-scanner', { mode: 'Text', input: `one: |\n  ${short}\ntwo: |\n  ${parts}\ncurl "https://x/?a=1&b=2" \\\n  --proxy-user ada:geheim77 \\\n  --user bob:second22\n` });
      assert.equal(text.replace(/\[REDACTED ([A-Z])[^\]]*\]/g, '<$1>').trim(), 'one: |\n  <P>\ntwo: |\n  <P>\ncurl "https://x/?a=1&b=2" \\\n  --proxy-user ada:<P> \\\n  --user bob:<P>');
      assert.doesNotMatch(JSON.stringify(table), /geheim77|second22/);
    },
  },
  {
    tool: 'secret-scanner',
    name: 'a private key behind a certificate, the parameters of a curve or attributes in the same Base64 text is hidden',
    async run({ open }) {
      const { runTool } = await open({ plainHttp: true }), key = pemBlock('PRIVATE KEY'), certificate = `${pemBlock('CERTIFICATE').trimEnd()}\n\n`, parameters = '-----BEGIN EC PARAMETERS-----\nBggqhkjOPQMBBw==\n-----END EC PARAMETERS-----\n';
      for (const width of [64, 76]) for (const text of [certificate + key, parameters + key, `Bag Attributes\n    friendlyName: ada\n${certificate}Bag Attributes\n    friendlyName: ada\n${key}`]) {
        const lines = Buffer.from(text).toString('base64').match(new RegExp(`.{1,${width}}`, 'g'));
        const { text: clean, stats } = await runTool('secret-scanner', { mode: 'Text', input: `tls.pem: |\n  ${lines.join('\n  ')}\nname: a` });
        assert.match(clean, /^tls\.pem: \|\n(?:  [A-Za-z\d+/]+\n)*  [A-Za-z\d+/]*\[REDACTED Private key\]\nname: a$/);
        assert.equal(stats.Findings, '1');
        // The attributes in front of the first block may stay.
        assert.ok(clean.length < 160, clean);
      }
    },
  },
  {
    tool: 'metadata-scrubber',
    name: 'the author of an article thread that only a page refers to is removed and named',
    async run({ open }) {
      const document = await PDFDocument.create(), { context } = document, page = document.addPage([200, 200]), bead = context.register(context.obj({}));
      delete context.trailerInfo.Info;
      const thread = context.register(context.obj({ Type: 'Thread', F: bead, I: { Title: PDFString.of('Leading story'), Author: PDFString.of('Ada Lovelace') } }));
      context.assign(bead, context.obj({ Type: 'Bead', T: thread, N: bead, V: bead, P: page.ref, R: [0, 0, 9, 9] }));
      page.node.set(PDFName.of('B'), context.obj([bead]));
      const path = join(folder, 'article.pdf');
      writeFileSync(path, await document.save({ useObjectStreams: false }));
      const { table, files } = await (await open({ plainHttp: true })).runTool('metadata-scrubber', { files: path });
      assert.match(JSON.stringify(table), /titles and authors of article threads/);
      assert.doesNotMatch(Buffer.from(files[0].bytes).toString('latin1'), /Lovelace|Leading/);
    },
  },
  {
    tool: 'gps-map-plot',
    name: 'a JPEG with a damaged EXIF part is named and counted as not readable',
    async run({ open }) {
      const photo = gpsJpeg(59.9139, 10.7522), nameless = Buffer.from(photo);
      nameless.fill(0, photo.indexOf('Exif'), photo.indexOf('Exif') + 4);
      const paths = Object.entries({ 'oslo.jpg': photo, 'none.jpg': pixel, 'broken.jpg': Buffer.concat([Buffer.from([255, 0xd8, 255, 0xe1]), Buffer.alloc(40)]), 'nameless.jpg': nameless }).map(([name, bytes]) => { writeFileSync(join(folder, name), bytes); return join(folder, name); });
      const { runTool } = await open({ plainHttp: true }), { stats, content } = await runTool('gps-map-plot', { files: paths });
      assert.deepEqual([stats.Photos, stats['With GPS'], stats['Not readable']], ['4', '1', '2']);
      assert.match(content, /The metadata of 2 photos could not be read, so they may still hold a position: broken\.jpg, nameless\.jpg/);
      assert.match((await runTool('exif-viewer', { files: paths[3] })).content, /metadata block that could not be read/);
      assert.match((await runTool('exif-viewer', { files: paths[1] })).content, /No EXIF, GPS, XMP or IPTC data was found/);
    },
  },
  {
    tool: 'aes-cipher',
    name: 'a cut line with the IV in the text is named',
    async run({ open }) {
      const key = '00112233445566778899aabbccddeeff', { runTool } = await open({ plainHttp: true });
      const { text } = await runTool('aes-cipher', { mode: 'Encrypt GCM', key, iv: '', input: 'Meet me at the park' }), decrypt = (input) => runTool('aes-cipher', { mode: 'Decrypt GCM', key, iv: '', input });
      assert.equal((await decrypt(text)).text.trim(), 'Meet me at the park');
      for (const left of ['', ' 123', ' 12345678']) assert.match((await decrypt(text.replace(/(IV \(hex\):).*/, `$1${left}`))).error, /The IV in the text (?:is not|may not be) complete\. Copy the line that begins with/, left);
    },
  },
];
