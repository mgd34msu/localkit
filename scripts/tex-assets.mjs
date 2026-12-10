import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { access, copyFile, mkdir, rename, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

if (process.env.LOCALKIT_PROFILE === 'slim') {
  console.log('Slim profile: skipping TeX assets.');
  process.exit(0);
}
const version = '1.4.1';
const digest = '4f63731fe4ec9238d877846074ab424350add6f6e956944def389e6752d2c78b';
const cache = '.cache/localkit';
const local = `${cache}/busytex-${version}.tar.gz`;
const source = process.env.LOCALKIT_TEX_ARCHIVE || local;
const destination = 'dist';
const versionedURL = `https://github.com/TeXlyre/texlyre-busytex/releases/download/assets-v${version}/busytex-assets.tar.gz`;

async function verify(file) {
  const hash = createHash('sha256');
  for await (const data of createReadStream(file)) hash.update(data);
  if (hash.digest('hex') !== digest) throw new Error('BusyTeX archive checksum does not match the pinned release.');
}
if (source === local && !await access(local).then(() => true, () => false)) {
  await mkdir(cache, { recursive: true });
  const temp = local + '-' + process.pid + '.partial';
  try {
    console.log('Downloading the pinned TeX Live assets for the local build…');
    const response = await fetch(versionedURL);
    if (!response.ok || !response.body) throw new Error('BusyTeX download failed (' + response.status + ').');
    await pipeline(Readable.fromWeb(response.body), createWriteStream(temp, { flags: 'wx' }));
    await verify(temp);
    await rename(temp, local);
  } finally { await rm(temp, { force: true }); }
} else await verify(source);
await new Promise((resolve, reject) => {
  const command = spawn('tar', ['-xzf', source, '-C', destination], { stdio: 'inherit' });
  command.once('error', reject);
  command.once('exit', code => code === 0 ? resolve() : reject(new Error('Could not unpack the TeX Live assets.')));
});
await copyFile('node_modules/texlyre-busytex/LICENSE', 'dist/busytex/LICENSE.txt');
