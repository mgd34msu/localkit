// Security tools through the page: what Secret Scanner and Metadata Scrubber leave in a text or file.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';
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
];
