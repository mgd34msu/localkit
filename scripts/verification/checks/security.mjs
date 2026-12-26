// Security tools through the page: what Secret Scanner and Metadata Scrubber leave in a text or file, photos with damaged
// metadata, the date of a photo, and the IV in the text of AES Cipher.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { gpsJpeg, pixel } from '../metadata-samples.mjs';
import { onMac } from '../other-browsers.mjs';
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
    tool: 'secret-scanner',
    name: 'the lines of a key in Base64 are hidden with every usual sign between them',
    async run({ open }) {
      const { runTool } = await open({ plainHttp: true }), lines = Buffer.from(pemBlock('PRIVATE KEY')).toString('base64').match(/.{1,64}/g);
      for (const [start, join, end] of [['k = "', '"\n  + "', '";'], ["$k = '", "' .\n  '", "';"], ['k = "', '\\n" +\n  "', '";'], ['# ', '\n# ', '\nname: a'], ['> ', '\n> ', '\nname: a'], ['', ' \n', '\nname: a'], ['KEY=', ' ', '\nNAME=a']]) {
        const { text, stats } = await runTool('secret-scanner', { mode: 'Text', input: start + lines.join(join) + end });
        assert.equal(text.trim(), `${start}[REDACTED Private key]${end}`, join);
        assert.equal(stats.Findings, '1');
      }
    },
  },
  {
    tool: 'secret-scanner',
    name: 'a single login of curl is found however it is written, and the user of a docker command is none',
    async run({ open }) {
      const { runTool } = await open({ plainHttp: true });
      for (const [input, clean] of [
        ['RUN ["curl","-u","bob:second22","https://x"]', 'RUN ["curl","-u","bob:#","https://x"]'], ['{"scripts":{"ping":"curl -u \\"bob:second22\\" https://x"}}', '{"scripts":{"ping":"curl -u \\"bob:#\\" https://x"}}'],
        ['curl -u \\\n  bob:second22 https://x', 'curl -u \\\n  bob:# https://x'], ["curl -X POST -d '{\n  \"a\": 1\n}' -u bob:second22 https://x", "curl -X POST -d '{\n  \"a\": 1\n}' -u bob:# https://x"],
        ['curl -u bob:"second 22" https://x', 'curl -u bob:"#" https://x'],
      ]) assert.equal((await runTool('secret-scanner', { mode: 'Text', input })).text.replace(/\[REDACTED [^\]]*\]/g, '#').trim(), clean);
      const { stats } = await runTool('secret-scanner', { mode: 'Text', input: 'docker run --name curl-test \\\n  -u 1000:1000 \\\n  nginx' });
      assert.equal(stats.Findings, '0');
    },
  },
  {
    tool: 'secret-scanner',
    name: 'a curl login in a container is found behind any option, a password with \\" is hidden whole, and docker users stay',
    async run({ open }) {
      const { runTool } = await open({ plainHttp: true });
      for (const [input, clean = input] of [
        ['podman run --tls-verify curlimages/curl -u bob:second22 https://x', 'podman run --tls-verify curlimages/curl -u bob:# https://x'], ['docker run --disable-content-trust curlimages/curl -u bob:second22 https://x', 'docker run --disable-content-trust curlimages/curl -u bob:# https://x'],
        ['docker run --health-cmd "curl -u bob:second22 http://localhost" nginx', 'docker run --health-cmd "curl -u bob:# http://localhost" nginx'], ['curl -u bob:se\\"cond22 https://x', 'curl -u bob:# https://x'],
        ['docker run -dp 8080:80 --name curl-test -u 1000:1000 nginx'], ['docker run -itv /a:/b --name curl-test -u 1000:1000 nginx'],
      ]) assert.equal((await runTool('secret-scanner', { mode: 'Text', input })).text.replace(/\[REDACTED [^\]]*\]/g, '#').trim(), clean);
    },
  },
  {
    tool: 'gps-map-plot',
    name: 'a photo with a block of the camera maker besides its EXIF block is not called unreadable',
    async run({ open }) {
      const photo = gpsJpeg(59.9139, 10.7522), at = photo.indexOf('Exif'), behind = at + photo.readUInt16BE(at - 2) - 2, paths = [];
      for (const [name, marker] of [['Meta\0\0', 0xe3], ['EPPIM\0', 0xe6]]) {
        paths.push(join(folder, `maker-${marker}.jpg`));
        writeFileSync(paths.at(-1), Buffer.concat([photo.subarray(0, behind), Buffer.from([255, marker, 0, 34]), Buffer.from(`${name}II*\0\x08\0\0\0`), Buffer.alloc(18), photo.subarray(behind)]));
      }
      const { runTool } = await open({ plainHttp: true }), { stats, content } = await runTool('gps-map-plot', { files: paths });
      assert.deepEqual([stats.Photos, stats['With GPS'], stats['Not readable']], ['2', '2', undefined]);
      assert.doesNotMatch(content, /could not be read/);
      for (const path of paths) assert.doesNotMatch((await runTool('exif-viewer', { files: path })).content, /could not be read/);
    },
  },
  ...['localhost', 'plain HTTP'].map(where => ({
    tool: 'aes-cipher',
    name: `a complete IV counts whatever stands around it, and an output without line ends or encrypted text is not decrypted to nothing, ${where}`,
    async run({ open }) {
      const { runTool } = await open({ plainHttp: where !== 'localhost' }), key = '00112233445566778899aabbccddeeff';
      for (const mode of ['GCM', 'CBC', 'CTR']) {
        const { text } = await runTool('aes-cipher', { mode: `Encrypt ${mode}`, key, iv: '', input: 'Meet me' }), iv = /IV \(hex\): (.*)/.exec(text)[1].trim();
        for (const [name, input] of Object.entries({
          'line end lost': text.replace(`${iv}\n`, iv), underscore: text.replace(iv, `${iv}_`), 'words on the next line': text.replace(` ${iv}`, `\n${iv} (keep)`), 'blank line': text.replace(` ${iv}`, `\n\n${iv}`), 'one line': text.trim().replace(/\n+/g, ' '),
        })) assert.equal((await runTool('aes-cipher', { mode: `Decrypt ${mode}`, key, iv: '', input })).text, 'Meet me', `${mode}, ${name}`);
        assert.match((await runTool('aes-cipher', { mode: `Decrypt ${mode}`, key, iv: '', input: text.split('\n\n')[0] })).error || '', /No encrypted text was found/, mode);
      }
    },
  })),
  {
    tool: 'metadata-scrubber',
    name: 'the author of an article thread that only a link or a part without its name leads to is removed and named',
    async run({ open }) {
      const paths = [];
      for (const kind of ['link', 'part']) {
        const document = await PDFDocument.create(), { context } = document, page = document.addPage([200, 200]), [first, second] = [context.register(context.obj({})), context.register(context.obj({}))];
        delete context.trailerInfo.Info;
        const thread = context.register(context.obj({ Type: 'Thread', F: first, I: { Title: PDFString.of('Leading story'), Author: PDFString.of('Ada Lovelace') } }));
        context.assign(first, context.obj({ Type: 'Bead', T: thread, N: second, V: second }));
        context.assign(second, context.obj({ Type: 'Bead', N: first, V: first, P: page.ref, R: [0, 0, 9, 9] }));
        if (kind === 'part') page.node.set(PDFName.of('B'), context.obj([second]));
        else page.node.set(PDFName.of('Annots'), context.obj([{ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 9, 9], A: { S: 'Thread', D: thread } }]));
        paths.push(join(folder, `thread-${kind}.pdf`));
        writeFileSync(paths.at(-1), await document.save({ useObjectStreams: false }));
      }
      const { runTool } = await open({ plainHttp: true });
      for (const path of paths) {
        const { table, files } = await runTool('metadata-scrubber', { files: path });
        assert.match(JSON.stringify(table), /titles and authors of article threads/, path);
        assert.doesNotMatch(Buffer.from(files[0].bytes).toString('latin1'), /Lovelace|Leading/, path);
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
    tool: 'gps-map-plot',
    name: 'a photo whose EXIF part contradicts itself is named and counted as not readable',
    async run({ open }) {
      const photo = gpsJpeg(59.9139, 10.7522), at = photo.indexOf('Exif'), hurt = (change) => { const copy = Buffer.from(photo); change(copy); return copy; };
      const paths = Object.entries({
        'good.jpg': photo, 'pointer.jpg': hurt((bytes) => bytes.writeUInt32BE(5000, at + 24)), 'zeros.jpg': hurt((bytes) => bytes.fill(0, at + 30, at + 134)), 'short.jpg': hurt((bytes) => bytes.writeUInt16BE(photo.readUInt16BE(at - 2) - 1, at - 2)),
      }).map(([name, bytes]) => { writeFileSync(join(folder, name), bytes); return join(folder, name); });
      const { runTool } = await open({ plainHttp: true }), { stats, content } = await runTool('gps-map-plot', { files: paths });
      assert.deepEqual([stats.Photos, stats['With GPS'], stats['Not readable']], ['4', '1', '3']);
      assert.match(content, /The metadata of 3 photos could not be read, so they may still hold a position: pointer\.jpg, zeros\.jpg, short\.jpg/);
      for (const id of ['exif-viewer', 'image-metadata']) {
        // macOS does not open such a photo at all.
        const short = await runTool(id, { files: paths[3] });
        if (onMac) assert.equal(short.error, 'short.jpg could not be opened. This JPEG file could not be read. It may be damaged.', id);
        else assert.match(short.content, /metadata block that could not be read/, id);
        assert.doesNotMatch((await runTool(id, { files: paths[0] })).content, /could not be read/, id);
      }
    },
  },
  {
    tool: 'exif-viewer',
    name: 'the date of a photo is shown as it stands in the file, also in the hour that the clock skips, and an empty one not at all',
    async run({ open }) {
      const { runTool } = await open({ plainHttp: true, context: { timezoneId: 'America/Chicago' } });
      const photo = (name, date) => {
        const exif = Buffer.concat([Buffer.from('Exif\0\0MM\0*\0\0\0\x08\0\x02', 'latin1'), Buffer.from('010f000200000004', 'hex'), Buffer.from('Cam\0'), Buffer.from('013200020000001400000026', 'hex'), Buffer.alloc(4), Buffer.from(`${date}\0`)]), size = Buffer.alloc(2);
        size.writeUInt16BE(exif.length + 2);
        writeFileSync(join(folder, name), Buffer.concat([pixel.subarray(0, 2), Buffer.from([255, 0xe1]), size, exif, pixel.subarray(2)]));
        return join(folder, name);
      };
      assert.match((await runTool('exif-viewer', { files: photo('march.jpg', '2024:03:10 02:30:00') })).tree, /ModifyDate "2024-03-10 02:30:00"/);
      const { tree, content } = await runTool('exif-viewer', { files: photo('empty.jpg', '0000:00:00 00:00:00') });
      assert.match(tree, /Make "Cam"/);
      assert.doesNotMatch(content, /1899|ModifyDate/);
      for (const [name, date] of [['blank.jpg', ' '.repeat(19)], ['signs.jpg', '    :  :     :  :  ']]) assert.match((await runTool('exif-viewer', { files: photo(name, date) })).tree, /^Root Object · 1Make "Cam"$/, name);
    },
  },
  {
    tool: 'json-viewer',
    name: 'a tree has the same entries as its copied text, also when a value is missing',
    async run({ open }) {
      const custom = [{ id: 'some-tree', name: 'Some tree', group: 'data', description: '', fields: [], run: '() => ({ tree: { a: 1, gone: undefined, list: [undefined, null, { gone: undefined }] } })' }];
      const { runTool } = await open({ context: { bypassCSP: true }, init: `if (location.protocol !== 'about:') localStorage.setItem('localkit:custom-tools', ${JSON.stringify(JSON.stringify(custom))})` });
      assert.equal((await runTool('some-tree', {})).tree, 'Root Object · 2a 1list Array · 30 null1 null2 Object · 0');
    },
  },
  {
    tool: 'aes-cipher',
    name: 'a key in hex with separators is read as hex, and refused when it is not complete',
    async run({ open }) {
      const { runTool } = await open({ plainHttp: true }), pairs = '00112233445566778899aabbccddeeff'.match(/../g), encrypt = (key) => runTool('aes-cipher', { mode: 'Encrypt CBC', key, iv: '000102030405060708090a0b0c0d0e0f', input: 'hi' });
      // openssl enc -aes-128-cbc -K 00112233445566778899aabbccddeeff -iv 000102030405060708090a0b0c0d0e0f -base64
      for (const key of [pairs.join(''), pairs.join(' '), pairs.join(':'), pairs.join('-'), pairs.map((pair) => `0x${pair}`).join(', ')]) assert.match((await encrypt(key)).text, /Key bits: 128\s+RtbZ3BztgKzjT\+mIVIdCNg==\s*$/, key);
      // The first has the length of 24 bytes in Base64, the second that of 32 bytes.
      assert.match((await encrypt(pairs.slice(0, 11).join('-'))).error, /Key is 11 bytes; AES needs 16, 24, or 32 bytes/);
      assert.match((await encrypt([...pairs, ...pairs].slice(0, 22).join(' ').slice(0, -1))).error, /The key is not complete hexadecimal text/);
    },
  },
  {
    tool: 'pem-der-converter',
    name: 'a text file with DER bytes as digits, as a list or as program code is converted like the typed text',
    async run({ open }) {
      const { runTool } = await open({ plainHttp: true });
      for (const digits of ['30 03 02 01 05', '0x30, 0x03, 0x02, 0x01, 0x05', '\\x30\\x03\\x02\\x01\\x05']) for (const values of [{ input: digits }, { files: { name: 'a.der', mimeType: 'text/plain', buffer: Buffer.from(digits) } }]) assert.match((await runTool('pem-der-converter', { mode: 'DER to PEM', ...values })).text, /\nMAMCAQU=\n/, digits);
      assert.match((await runTool('pem-der-converter', { mode: 'DER to PEM', files: { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('nothing here') } })).error, /notes\.txt is a text file without complete PEM blocks or hexadecimal digits/);
    },
  },
  {
    tool: 'aes-cipher',
    name: 'a cut line with the IV in the text is named, and what stands behind a complete one does not matter',
    async run({ open }) {
      const key = '00112233445566778899aabbccddeeff', { runTool } = await open({ plainHttp: true });
      const { text } = await runTool('aes-cipher', { mode: 'Encrypt GCM', key, iv: '', input: 'Meet me at the park' }), decrypt = (input) => runTool('aes-cipher', { mode: 'Decrypt GCM', key, iv: '', input });
      assert.equal((await decrypt(text)).text.trim(), 'Meet me at the park');
      for (const left of ['', ' 123', ' 12345678']) assert.match((await decrypt(text.replace(/(IV \(hex\):).*/, `$1${left}`))).error, /The IV in the text (?:is not|may not be) complete\. Copy the line that begins with/, left);
      for (const [left, right] of [['', ','], ['', ' (keep this)'], ['', '\u200b'], ['\n', '']]) assert.equal((await decrypt(text.replace(/(IV \(hex\):) (.*)/, (all, label, value) => `${label} ${left}${value}${right}`))).text?.trim(), 'Meet me at the park', left + right);
    },
  },
];
