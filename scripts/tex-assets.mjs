import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, copyFile, mkdir, rename, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { download, takeUnfinished } from './download.mjs';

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
  if (hash.digest('hex') !== digest) throw new Error(`The checksum of ${file} does not match the pinned BusyTeX release.`);
}
if (source === local && !await access(local).then(() => true, () => false)) {
  await mkdir(cache, { recursive: true });
  const temp = await takeUnfinished(cache, `busytex-${version}.tar.gz`);
  console.log('Downloading the pinned TeX Live assets for the local build…');
  try { await download(versionedURL, temp); }
  catch (error) {
    console.error(`${error.message}\nThe next build goes on from there. To build without this download, set LOCALKIT_TEX_ARCHIVE to a copy of\n${versionedURL}\nor leave TeX out with LOCALKIT_PROFILE=slim.`);
    process.exit(1);
  }
  // A damaged file is of no use to the next build.
  try { await verify(temp); } catch (error) { await rm(temp, { force: true }); throw error; }
  await rename(temp, local);
} else await verify(source);
await new Promise((resolve, reject) => {
  const command = spawn('tar', ['-xzf', source, '-C', destination], { stdio: 'inherit' });
  command.once('error', reject);
  command.once('exit', code => code === 0 ? resolve() : reject(new Error('Could not unpack the TeX Live assets.')));
});
await copyFile('node_modules/texlyre-busytex/LICENSE', 'dist/busytex/LICENSE.txt');
