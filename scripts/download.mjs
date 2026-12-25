// Downloads one large file for the build. Even on a fast line a single connection can crawl for hours or stand still. Such a
// connection is given up, and a new one goes on at the same byte.
import { constants, open, readdir, rename, rm, stat } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';

const MB = 1e6;
const inMB = (bytes) => (bytes < 10 * MB ? (bytes / MB).toFixed(1) : String(Math.round(bytes / MB)));
const perSecond = (bytes, ms) => { const speed = Math.max(0, bytes) / ms * 1000; return `${speed < MB ? `${Math.round(speed / 1000)} KB` : `${inMB(speed)} MB`} per second`; };

// Asks for `url`, also when the server names another address, and gives the answer. Each request gets a connection of its own:
// fetch() can send several over one connection, and then the next request would crawl as well.
const ask = (url, options, more = 5) => new Promise((resolve, reject) => {
  const { Agent, get, globalAgent } = url.protocol === 'http:' ? http : https;
  // `proxyEnv` is set when Node was told to use the proxy of the system (NODE_USE_ENV_PROXY=1).
  get(url, { ...options, agent: new Agent({ proxyEnv: globalAgent.options.proxyEnv }) }, (answer) => {
    const { statusCode, headers: { location } } = answer;
    if (statusCode < 300 || statusCode > 399 || !location || !more) { resolve(answer); return; }
    answer.resume();
    ask(new URL(location, url), options, more - 1).then(resolve, reject);
  }).on('error', reject);
});

// Writes the file behind `url` to `file` and goes on with what is there already. `say` gets the lines about the progress, one
// every `every` ms.
// A connection that brings less than `slow` bytes per second for `look` ms is replaced. After `tries` of them in a row the line
// itself may be slow, so each further one gets twice the time of the one before, up to 30 times `look`. One that brings nothing for
// `silence` ms is a failure, as one that breaks off. After a failure it waits before it asks again. `pauses` are these waits in ms,
// one for each failure in a row, and after the last one it stops with an error.
export async function download(url, file, { say = console.log, every = 10_000, look = 10_000, slow = MB, tries = 5, silence = 30_000, pauses = [1000, 2000, 5000, 10_000, 30_000] } = {}) {
  const handle = await open(file, constants.O_RDWR | constants.O_CREAT);
  let have = (await handle.stat()).size, total, inParts = true, slowOnes = 0, failures = 0;
  let told = Date.now(), toldBytes = have;
  const amount = () => `${inMB(have)}${total ? ` of ${inMB(total)}` : ''} MB`;
  const tell = () => {
    const now = Date.now();
    if (now - told < every) return;
    say(`  ${amount()}, ${perSecond(have - toldBytes, now - told)}`);
    told = now; toldBytes = have;
  };
  // A new connection does not help against an error of the disk, for example a full one.
  const onDisk = (work) => work.catch((error) => { throw Object.assign(error, { isFinal: true }); });
  const write = async (part) => {
    for (let done = 0; done < part.length;) done += (await onDisk(handle.write(part, done, part.length - done, have + done))).bytesWritten;
    have += part.length;
  };
  const startAgain = async () => { await onDisk(handle.truncate(0)); have = 0; };
  // One connection. Returns nothing when the file is complete, and otherwise why it is not.
  const connect = async () => {
    const giveUp = new AbortController(), from = have;
    const patience = look * Math.min(30, 2 ** Math.max(0, slowOnes + 1 - tries));
    let reason, last = Date.now(), lookFrom = last, lookBytes = have;
    const watch = setInterval(() => {
      const now = Date.now();
      tell();
      if (now - last >= silence) { reason = 'nothing arrives any more'; giveUp.abort(); }
      else if (inParts && now - lookFrom >= patience) {
        if ((have - lookBytes) / (now - lookFrom) * 1000 >= slow) slowOnes = 0;
        else { slowOnes++; reason = 'slow'; giveUp.abort(); }
        lookFrom = now; lookBytes = have;
      }
    }, Math.min(look, silence, 1000) / 4);
    try {
      const answer = await ask(new URL(url), { headers: from ? { range: `bytes=${from}-` } : {}, signal: giveUp.signal });
      const { statusCode: status, headers } = answer;
      const [, start, size] = /^bytes (?:(\d+)-\d+|\*)\/(\d+)$/.exec(headers['content-range'] || '') || [];
      // The build before was ended after the last byte.
      if (status === 416 && Number(size) === have) return;
      if (status === 416 || status === 206 && Number(start) !== from) { await startAgain(); return 'the server sent another part of the file'; }
      if (status !== 200 && status !== 206) {
        const isFinal = status < 500 && status !== 408 && status !== 429;
        throw Object.assign(new Error(`the server answered with status ${status}`), { isFinal });
      }
      // A server that cannot send a part sends the whole file. Then a new connection would lose what has arrived.
      if (status === 200 && have) { await startAgain(); inParts = false; }
      total = Number(size || headers['content-length']) || undefined;
      for await (const part of answer) { await write(part); last = Date.now(); }
      if (total && have !== total) return 'the connection broke off';
    } catch (error) {
      if (error.isFinal) throw error;
      return reason || (error.code === 'ECONNRESET' ? 'the connection broke off' : error.message || error.code);
    } finally { clearInterval(watch); giveUp.abort(); if (have - from >= MB) failures = 0; }
  };
  try {
    for (let ended; (ended = await connect());) {
      if (ended === 'slow') { say('  This connection is slow. Going on with a new one.'); continue; }
      if (failures === pauses.length) throw new Error(ended);
      say(`  Interrupted: ${ended}. Going on with a new connection.`);
      await pause(pauses[failures++]);
    }
  } catch (error) { throw new Error(`The download stopped at ${amount()}: ${error.message}.`, { cause: error }); }
  finally { await handle.close(); }
}

const isRunning = (id) => { try { process.kill(id, 0); return true; } catch (error) { return error.code === 'EPERM'; } };

// The file that this process downloads to is `name`-<process>.partial in `folder`. If builds that were ended have left such files,
// this process goes on with the longest one, and the others are deleted.
export async function takeUnfinished(folder, name, own = process.pid) {
  const mine = join(folder, `${name}-${own}.partial`), left = [];
  for (const entry of await readdir(folder)) {
    const id = entry.startsWith(name) ? Number(/^-(\d+)\.partial$/.exec(entry.slice(name.length))?.[1]) : 0;
    if (!id || id !== own && isRunning(id)) continue;
    const file = join(folder, entry);
    left.push({ file, size: await stat(file).then((one) => one.size, () => 0) });
  }
  left.sort((a, b) => b.size - a.size);
  // Another build that starts at the same moment can be faster. Then this one begins with an empty file.
  for (const [i, { file }] of left.entries()) await (i ? rm(file, { force: true }) : rename(file, mine).catch(() => {}));
  return mine;
}
