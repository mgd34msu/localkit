// The programs that test LocalKit: what they do when a copy, a program or a server does not behave.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CURRENCIES, moneyText } from '../../src/shared/invoice.js';
import { tools } from '../../src/tools/developer.js';
import { alteredServer } from '../verification/altered-server.mjs';
import { checkResult, exact } from '../verification/check-result.mjs';
import { imageDimensions } from '../verification/images.mjs';
import { ownSamples, sampleProblem, sharedSamples } from '../verification/samples.mjs';
import { schedule } from '../verification/schedule.mjs';
import { askServer, serverProblem } from '../verification/target.mjs';
import { shownPages } from '../verification/shown-pages.mjs';

const address = (name) => new URL(`../${name}`, import.meta.url);
const temporary = async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'localkit-programs-test-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  return folder;
};
// Puts a program of our own in front of the ones of this computer.
async function program(folder, name, script) {
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, name), '#!/bin/sh\n' + script);
  await chmod(join(folder, name), 0o755);
}

// Runs jobs in copies whose `run` has this source. Returns what the run was told, in order.
async function scheduled(t, source, options) {
  const script = join(await temporary(t), 'worker.mjs');
  await writeFile(
    script,
    `import { serveJobs, unseenFailure } from ${JSON.stringify(address('verification/schedule.mjs').href)};
     await serveJobs(async () => ({ close: async () => {}, run: async (job, tell) => { ${source}; return job + ' done'; } }));`,
  );
  const seen = [];
  await schedule({
    script,
    env: process.env,
    copies: 1,
    limit: () => 60000,
    lost: (job, reason) => `${job} lost: ${reason}`,
    onResult: (result) => void seen.push(result),
    onNote: (note) => void seen.push('note: ' + note),
    ...options,
  }).done;
  return seen;
}

test('a copy that ends between two jobs is replaced, and no job is blamed or left out', async (t) => {
  const jobs = ['one', 'two', 'three', 'four'];
  const done = jobs.map((job) => job + ' done');
  // The copy ends at once or a little later, while the result is still being written down or not.
  for (const [end, write] of [[0, 0], [0, 300], [5, 20], [40, 0]]) {
    const seen = [];
    await scheduled(t, `if (job === 'two') setTimeout(() => process.exit(7), ${end})`, {
      jobs,
      onResult: async (result) => {
        if (write) await new Promise((resolve) => setTimeout(resolve, write));
        seen.push(result);
      },
    });
    assert.deepEqual(seen.filter((line) => !/two lost: Its process stopped \(exit code 7\)/.test(line)), done.filter((line) => seen.includes(line) || line !== 'two done'), `${end} ms, ${write} ms`);
    assert.equal(seen.length, 4);
  }
});

test('a copy that ends each time before it takes a job does not go on for ever', async (t) => {
  const script = join(await temporary(t), 'worker.mjs');
  await writeFile(script, `process.send({ ready: true }, () => process.exit(3));`);
  const seen = [];
  await schedule({ script, env: process.env, copies: 1, jobs: ['a', 'b'], limit: () => 60000, lost: (job, reason) => `${job}: ${reason}`, onResult: (result) => void seen.push(result) }).done;
  assert.deepEqual(seen, ['a: Its process stopped (exit code 3).', 'b: Its process stopped (exit code 3).']);
});

test('copies that cannot start leave the jobs to the others, and the last one names the reason', async (t) => {
  const folder = await temporary(t);
  const script = join(folder, 'worker.mjs');
  // Only the first copy starts. The others give up at once, or after it has done everything.
  const write = (wait, first) => writeFile(
    script,
    `import { mkdirSync } from 'node:fs';
     import { serveJobs } from ${JSON.stringify(address('verification/schedule.mjs').href)};
     await serveJobs(async () => {
       try { mkdirSync(${JSON.stringify(join(folder, first))}); } catch { await new Promise((resolve) => setTimeout(resolve, ${wait})); throw new Error('No browser is left.'); }
       return { close: async () => {}, run: async (job) => { await new Promise((resolve) => setTimeout(resolve, 60)); if (job === 'end') process.exit(4); return job; } };
     });`,
  );
  const run = (jobs) => {
    const seen = [];
    return schedule({ script, env: process.env, copies: 3, jobs, limit: () => 60000, lost: (job, reason) => `${job}: ${reason}`, onResult: (result) => void seen.push(result) }).done.then(() => seen, (error) => [...seen, error.message]);
  };
  const jobs = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  for (const [wait, first] of [[0, 'one'], [700, 'two']]) {
    await write(wait, first);
    assert.deepEqual(await run(jobs), jobs, first);
  }
  assert.deepEqual(await run(jobs), ['No browser is left.']);
});

test('an error that nobody caught is the reason of the lost job', async (t) => {
  const seen = await scheduled(
    t,
    `if (job === 'thrown') setTimeout(() => { throw new Error('thrown in a timer'); }), await new Promise(() => setTimeout(() => {}, 60000));
     if (job === 'refused') throw new Error('refused by run()')`,
    { jobs: ['a', 'thrown', 'refused', 'b'] },
  );
  assert.deepEqual(seen, ['a done', 'thrown lost: thrown in a timer', 'refused lost: refused by run()', 'b done']);
});

test('a failure that nobody waited for does not end the copy, and the job can ask for it', async (t) => {
  const seen = await scheduled(
    t,
    `if (job === 'later') { const wait = Promise.reject(new Error('handled later')); await new Promise((resolve) => setTimeout(resolve, 20)); await wait.catch(() => {}); }
     if (job === 'never') { Promise.reject(new Error('never handled')); }
     job += ' ' + (await unseenFailure())`,
    { jobs: ['later', 'never', 'none'] },
  );
  assert.deepEqual(seen, ['later undefined done', 'never never handled done', 'none undefined done']);
});

test('what a copy tells besides its results arrives, also from the last job', async (t) => {
  const seen = await scheduled(t, `tell('during ' + job)`, { jobs: ['a', 'b'], last: 'end' });
  assert.deepEqual(seen, ['note: during a', 'a done', 'note: during b', 'b done', 'note: during end']);
});

test('sample files are made once, and again when their maker was stopped in the middle', async (t) => {
  const folder = await temporary(t);
  const code = (make) => `import { sharedSamples } from ${JSON.stringify(address('verification/samples.mjs').href)}; console.log(await sharedSamples(${JSON.stringify(folder)}, ${make}));`;
  const stopped = spawn(process.execPath, ['--input-type=module', '-e', code(`async () => { console.log('making'); await new Promise((resolve) => setTimeout(resolve, 60000)); }`)], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve) => stopped.stdout.once('data', resolve));
  let made = 0;
  const make = async (samples) => void (made++, await writeFile(join(samples, 'a.txt'), 'a'));
  const [first, second] = [sharedSamples(folder, make), sharedSamples(folder, make)];
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(made, 0, 'another process is at work');
  stopped.kill('SIGKILL');
  assert.equal(await first, await second);
  assert.equal(made, 1);
  assert.equal(await readFile(join(await first, 'a.txt'), 'utf8'), 'a');
});

test('two checks can write files with the same name and change a sample at the same time', async (t) => {
  const folder = await temporary(t), samples = await sharedSamples(folder, async (samples) => { await mkdir(join(samples, 'more')); await writeFile(join(samples, 'more', 'a.txt'), 'sample'); });
  const own = await Promise.all([1, 2].map(() => ownSamples(samples, folder))), names = ['own.txt', join('more', 'a.txt')];
  for (const [i, path] of own.entries()) for (const name of names) await writeFile(join(path, name), `check ${i}`);
  for (const [i, path] of own.entries()) assert.deepEqual(await Promise.all(names.map((name) => readFile(join(path, name), 'utf8'))), [`check ${i}`, `check ${i}`]);
  assert.equal(await readFile(join(samples, 'more', 'a.txt'), 'utf8'), 'sample');
});

test('the reason why sample files cannot be made is named', async (t) => {
  const folder = await temporary(t);
  const refused = () => Promise.reject(Object.assign(new Error('Command failed'), { stderr: Buffer.from("magick: no encode delegate for this image format `AVIF'\nmore") }));
  const reason = { message: "The sample files could not be made: magick: no encode delegate for this image format `AVIF'" };
  await assert.rejects(sharedSamples(folder, refused), reason);
  await assert.rejects(sharedSamples(folder, refused), reason);
  // A program that says nothing
  assert.equal(sampleProblem(Object.assign(new Error('spawnSync magick ETIMEDOUT'), { stderr: Buffer.alloc(0) })), 'The sample files could not be made: spawnSync magick ETIMEDOUT');
});

test('npm run verify ends with exit code 2 when the sample files cannot be made', async (t) => {
  const folder = await temporary(t);
  await mkdir(join(folder, 'tmp'));
  await program(join(folder, 'bin'), 'magick', 'echo "magick: no encode delegate" >&2\nexit 1\n');
  const server = createServer((request, response) => response.end('LocalKit'));
  t.after(() => server.close());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const env = {
    ...process.env,
    PATH: join(folder, 'bin') + delimiter + process.env.PATH,
    TMPDIR: join(folder, 'tmp'),
    LOCALKIT_TEST_RESULTS: '',
    LOCALKIT_TEST_PASSWORD: '',
    LOCALKIT_TEST_CHROMIUM: process.execPath,
    LOCALKIT_TEST_ORIGIN: `http://127.0.0.1:${server.address().port}`,
  };
  const { code, stderr } = await new Promise((resolve) =>
    execFile(process.execPath, [fileURLToPath(address('verify-tools.mjs')), 'word-counter'], { env, timeout: 120000 }, (error, stdout, stderr) => resolve({ code: error?.code, stderr })),
  );
  assert.equal(stderr, 'The sample files could not be made: magick: no encode delegate\n');
  assert.equal(code, 2);
  assert.deepEqual(await readdir(join(folder, 'tmp')), []);
});

// Runs one of the two programs with other modules in place of its own, given by the end of their address, so that it
// needs no browser and no sample files.
async function withModules(t, script, args, modules) {
  const folder = await temporary(t);
  await mkdir(join(folder, 'tmp'));
  const hooks = `const modules = ${JSON.stringify(modules)};
    export async function load(url, context, next) {
      const found = url.includes('/scripts/') && Object.keys(modules).find((end) => url.endsWith(end) || (end.endsWith('/*') && url.includes(end.slice(0, -1))));
      return found ? { format: 'module', source: modules[found], shortCircuit: true } : next(url, context);
    }`;
  await writeFile(join(folder, 'hooks.mjs'), hooks);
  await writeFile(join(folder, 'start.mjs'), `import { register } from 'node:module'; register('./hooks.mjs', import.meta.url);`);
  const server = createServer((request, response) => response.end('LocalKit'));
  t.after(() => server.close());
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { LOCALKIT_TEST_RESULTS, LOCALKIT_TEST_PASSWORD, ...inherited } = process.env;
  const env = { ...inherited, NODE_OPTIONS: `--no-deprecation --import=${pathToFileURL(join(folder, 'start.mjs'))}`, TMPDIR: join(folder, 'tmp'), LOCALKIT_TEST_CHROMIUM: process.execPath, LOCALKIT_TEST_ORIGIN: `http://127.0.0.1:${server.address().port}` };
  return new Promise((resolve) =>
    execFile(process.execPath, [fileURLToPath(address(script)), ...args], { env, timeout: 120000 }, (error, stdout, stderr) => resolve({ code: error ? (error.code ?? error.signal) : 0, lines: stdout.trim().split('\n'), stderr })),
  );
}

test('npm run verify counts each result once, and an error that comes after a result reaches the tool it belongs to', async (t) => {
  const fixtures = await readFile(address('verification/fixtures.mjs'), 'utf8');
  const { code, lines, stderr } = await withModules(t, 'verify-tools.mjs', ['--jobs', '6', 'text', 'data'], {
    '/verification/fixtures.mjs': fixtures.replace('function makeFixtures(', 'function makeFixtures(folder) { await mkdir(folder); await writeFile(join(folder, "encrypted.txt.lkit"), ""); }\nasync function unused('),
    '/verification/run-tool.mjs': `
      let last;
      export const toolRunner = async () => ({
        close: async () => {},
        async run(id, tell) {
          await new Promise((resolve) => setTimeout(resolve));
          if (last === 'word-counter') tell({ id: last, error: 'After the result: late' });
          last = id;
          return id && { id, category: 'text', status: 'pass', external: id === 'json-formatter' ? ['http://example.test'] : [], ms: 1 };
        },
      });`,
  });
  assert.equal(stderr, '');
  const total = Number(lines.find((line) => / tools checked: /.test(line)).split(' ')[0]);
  const progress = lines.filter((line) => line.startsWith('Progress')).map((line) => line.split(',')[0]);
  assert.ok(total > 100);
  assert.deepEqual(progress, Array.from({ length: Math.ceil(total / 50) - 1 }, (_, i) => `Progress ${(i + 1) * 50} / ${total}`));
  assert.deepEqual(lines.filter((line) => line.startsWith('FAIL')).map((line) => line.trim()).sort(), ['FAIL json-formatter Sent a request to http://example.test', 'FAIL word-counter After the result: late']);
  assert.equal(code, 1);
});

test('npm run verify:checks names the real reason of a failure, and finds what a check did not wait for', async (t) => {
  const { code, lines } = await withModules(t, 'verify-checks.mjs', ['--jobs', '1', 'planted'], {
    '/verification/browser.mjs': `
      export const slower = 1;
      export const hasEnded = async () => false;
      export const launchBrowser = async () => ({ isConnected: () => true, close: async () => {} });
      export const openSession = async () => {
        let refuse;
        const closed = new Promise((_, reject) => (refuse = reject));
        closed.catch(() => {});
        return { waitForDownload: () => closed.then(() => {}), close: async () => refuse(new Error('The page was closed')) };
      };`,
    '/checks/text-tools.mjs': `
      const later = () => new Promise((resolve) => setTimeout(resolve, 20));
      export const checks = [
        { name: 'planted reason', async run({ open }) { const session = await open(); const file = session.waitForDownload(); throw new Error('The button is missing'); await file; } },
        { name: 'planted nothing', async run() {} },
        { name: 'planted forgotten', async run() { later().then(() => { throw new Error('forgotten one'); }); await later(); await later(); } },
        { name: 'planted end', async run() { process.exit(5); } },
        { name: 'planted throw', async run() { setTimeout(() => { throw new Error('thrown in a timer'); }); await new Promise((resolve) => setTimeout(resolve, 60000)); } },
        { name: 'planted last', async run() {} },
      ];`,
    '/checks/*': 'export const checks = [];',
  });
  assert.deepEqual(lines, [
    'FAIL text-tools /  / planted reason', '     The button is missing', '     At text-tools.mjs:4',
    'FAIL text-tools /  / planted forgotten', '     Something failed that the check did not wait for: forgotten one',
    'FAIL text-tools /  / planted end', '     Its process stopped (exit code 5).',
    'FAIL text-tools /  / planted throw', '     thrown in a timer',
    '2 of 6 checks passed',
  ]);
  assert.equal(code, 1);
});

test('the report of a failed check says what its pages show', async () => {
  const page = (address, answer) => ({ url: () => address, evaluate: async () => { if (answer instanceof Error) throw answer; return answer; } });
  const session = (pages, log) => ({ context: { pages: () => pages }, log });
  const used = page('http://x.test/#/tool/a', '#/tool/a; message "Saved"'), empty = page('about:blank', 'about:blank');
  assert.equal(await shownPages([session([empty, used], ['a warning: Service Worker registration blocked by Playwright', 'pageerror: x is\n undefined'])]), '\n     The page shows: #/tool/a; message "Saved"\n     The browser says: pageerror: x is undefined');
  assert.equal(await shownPages([session([empty], [])]), '\n     The page shows: about:blank');
  assert.equal(await shownPages([session([page('http://x.test/', new Error('Target closed'))]), {}]), '');
  assert.equal((await shownPages([session(Array(20).fill(used), [])])).split('\n').length, 9, 'not more than 8 lines');
});

test('a stand-in reaches a server with a password, HTTPS and an IPv6 address', async (t) => {
  const started = [];
  const start = async (...args) => {
    const server = await alteredServer(...args);
    t.after(server.close);
    started.push(server.origin);
    return server.origin;
  };
  const behind = createServer((request, response) => response.end('LocalKit ' + request.url));
  t.after(() => behind.close());
  await new Promise((resolve) => behind.listen(0, '127.0.0.1', resolve));
  const plain = `http://127.0.0.1:${behind.address().port}`;
  // One stand-in plays the server under test, the other is what a check puts in front of it.
  const tested = await start(plain, { host: '::1', secure: true, password: 'a secret' });
  assert.match(tested, /^https:\/\/\[::1\]:\d+$/);
  const before = { ...process.env };
  t.after(() => Object.assign(process.env, { LOCALKIT_TEST_ORIGIN: before.LOCALKIT_TEST_ORIGIN ?? '', LOCALKIT_TEST_PASSWORD: before.LOCALKIT_TEST_PASSWORD ?? '' }));
  Object.assign(process.env, { LOCALKIT_TEST_ORIGIN: tested, LOCALKIT_TEST_PASSWORD: 'a secret' });
  const front = await start(tested);
  assert.equal(await serverProblem({ origin: front }), undefined);
  assert.deepEqual([(await askServer(front, '/a?b=1')).body, (await askServer(tested, '//c')).body], ['LocalKit /a?b=1', 'LocalKit //c']);
  // The password goes to the tested server and to no other.
  assert.equal((await askServer(await start(plain, { password: 'a secret' }), '/')).status, 401);
});

test('a picture program that needs longer than 20 seconds is waited for, and what it says stays in the error', async (t) => {
  const folder = await temporary(t);
  const { PATH } = process.env;
  t.after(() => (process.env.PATH = PATH));
  process.env.PATH = join(folder, 'bin') + delimiter + PATH;
  await program(join(folder, 'bin'), 'magick', 'cat > /dev/null\necho "bad filter value" >&2\nexit 1\n');
  assert.throws(() => imageDimensions(Buffer.from('x')), (error) => /bad filter value/.test(error.stderr));
  const source = await readFile(address('verification/images.mjs'), 'utf8');
  assert.deepEqual([...source.matchAll(/timeout: (\d+)/g)].map((match) => Number(match[1])), [240000]);
});

const shown = { pictures: [], files: [], stats: {}, table: [], text: '', content: 'x' };
const accepts = (id, change, context) => checkResult(id, { ...shown, ...change }, { output: tmpdir(), fixture: tmpdir(), values: {}, ...context }).then(() => true, (error) => error.message);
test('NaN, undefined and [object Object] are found in every value that a tool shows', async () => {
  const wrong = [
    { text: 'NaN' }, { text: 'Total NaN kg' }, { text: 'First\nNaN' }, { text: 'Result: undefined' }, { text: 'a [object Object]' },
    { stats: { BMI: 'NaN', Category: 'Normal' }, content: 'BMINaNCategoryNormal' }, { stats: { Name: 'undefined' } }, { stats: { undefined: '1' } },
    { table: [['a', '1'], ['b', 'NaN%']] }, { headers: ['undefined'], table: [['1']] }, { note: 'Saved as undefined.' }, { html: '<b>NaN</b>' }, { error: 'undefined is not a file' },
    { text: '$NaN' }, { text: '-$NaN' }, { stats: { Total: '$NaN' }, content: 'Total$NaN' }, { stats: { Time: 'NaNh NaNm' } }, { text: 'width: NaNpx' }, { table: [['NaNMB']] }, { note: '3 files, NaNMbps' }, { text: 'height: undefinedpx' },
  ];
  for (const change of wrong) assert.match(String(await accepts('no-tool', change)), /^Shows "([A-Z]{3,4}NaN|NaN|undefined|\[object Object\])" in /, JSON.stringify(change));
  // Every currency that the invoice tools and Document Studio offer, and others from stored documents
  for (const currency of [...CURRENCIES, 'SEK', 'PLN', 'XAF']) {
    const amount = moneyText(NaN, currency);
    assert.match(amount, /NaN/);
    for (const change of [{ text: amount }, { text: `Total  ${amount}` }, { stats: { Total: amount }, content: 'Total' + amount }, { table: [['Hosting', amount]] }])
      assert.match(String(await accepts('no-tool', change)), /^Shows ".*NaN" in /, JSON.stringify(change));
  }
  assert.equal(await accepts('no-tool', { text: 'if (Number.isNaN(x) || isNaN(y)) return window.undefined; // Banana, NaNotechnology\nqNaNh/8+NaNxyzab12==', stats: { Name: 'Nan' } }), true);
});

const failing = (id, entry, change, since = Date.now()) => {
  const wanted = [exact[id]].flat()[entry];
  return (async () => wanted.check(change, { since }))().then(() => null, (error) => error);
};
test('a result that was right when the tool ran passes, whatever the clock shows during its check', async (t) => {
  const at = (...parts) => new Date(...parts).getTime();
  const crontab = (first, ...days) => ({ stats: { 'Next run': first }, text: ['', '', '', ...days.map((day) => `- ${day} 2026, 09:00`)].join('\n') });
  const list = crontab('28/12/2026, 09:00:00', 'Mon, 28 Dec', 'Tue, 29 Dec', 'Wed, 30 Dec', 'Thu, 31 Dec').text + '\n- Fri, 01 Jan 2027, 09:00';
  const result = { stats: { 'Next run': '28/12/2026, 09:00:00' }, text: list };
  t.mock.timers.enable({ apis: ['Date'], now: at(2026, 11, 28, 9, 0, 1) });
  assert.equal(await failing('crontab-generator', 0, result, at(2026, 11, 28, 8, 59, 59)), null);
  assert.ok(await failing('crontab-generator', 0, result, at(2026, 11, 28, 9, 0, 0)), 'This list was wrong from the start');
  const report = { stats: { Expired: '0', 'Not yet valid': '0', 'Expiring within 30 days': '1' }, table: [['CN=fixture.example.test', '2027-01-01', '4', 'Expiring soon']] };
  t.mock.timers.setTime(Date.UTC(2026, 11, 28, 0, 5));
  assert.equal(await failing('cert-expiry-report', 0, report, Date.UTC(2026, 11, 27, 23, 55)), null);
  assert.ok(await failing('cert-expiry-report', 0, report, Date.UTC(2026, 11, 28, 0, 1)));
});

test('exact results notice a missing line, a wrong column and shares without their second part', async () => {
  const run = (program, args) => (program === 'ssh' ? 'hostname 192.168.1.30\nuser ada\nport 2200\nidentityfile ~/.ssh/id_ed25519\n' : '');
  const text = (id, value, tools = {}) => (async () => [exact[id]].flat()[0].text(value, tools))().then(() => true, () => false);
  assert.equal(await text('ssh-host-generator', 'Host nas', { run, save: async () => '' }), false);
  assert.doesNotMatch('Host nas\n  HostName 192.168.1.30\n  User ada\n  Port 2200\n', exact['ssh-host-generator'].files['ssh_config.snippet']);
  const inserts = "INSERT INTO data VALUES ('Ada Lovelace','London',8),('Lin Chen','Oslo',12),('Lin Chen','Oslo',12);";
  assert.equal(await text('csv-to-ddl', `CREATE TABLE data ("Name" TEXT, "City" TEXT, "Score" DOUBLE PRECISION);${inserts}`), true);
  for (const columns of ['x BLOB, y BLOB, z TEXT', '"Name" TEXT, "Town" TEXT, "Score" DOUBLE PRECISION', '"Name" TEXT, "City" TEXT, "Score" TEXT'])
    assert.equal(await text('csv-to-ddl', `CREATE TABLE data (${columns});${inserts}`), false, columns);
  const { tools: security } = await import('../../src/tools/security.js');
  const { text: shares } = await security['shamir-secret-sharing'].run({ mode: 'Split secret', secret: 'Correct horse battery staple', shares: 5, threshold: 3, shareInput: '' }, {});
  assert.equal(await text('shamir-secret-sharing', shares), true);
  for (const change of [/\..+/g, /(?<=\.).+/g]) assert.equal(await text('shamir-secret-sharing', shares.replace(change, (found) => (found[0] === '.' ? '' : 'AAAAAAAAAAAA'))), false);
  const scan = [exact['secret-scanner']].flat()[1];
  const right = 'DATABASE_URL=[REDACTED Connection string password]db.local/app\naws_key = [REDACTED AWS access key ID]\nregular line';
  const scanned = (value) => scan.check({ text: value, files: [{ bytes: Buffer.from(value) }] });
  scanned(right);
  assert.throws(() => scanned(right.replace(/\[.*?\]/g, '')));
});

test('a certificate with a wrong signature is refused', async (t) => {
  const { execFileSync } = await import('node:child_process');
  const folder = await temporary(t);
  const [key, path] = ['private.pem', 'certificate.pem'].map((name) => join(folder, name));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '365', '-subj', '/CN=example.local/O=LocalKit Lab', '-addext', 'basicConstraints=critical,CA:FALSE', '-addext', 'subjectAltName=DNS:example.local,IP:192.168.1.20', '-keyout', key, '-out', path], { stdio: 'ignore' });
  const good = await readFile(path, 'utf8');
  const bytes = Buffer.from(good.replace(/-----.*-----|\s/g, ''), 'base64');
  bytes[bytes.length - 9] ^= 1;
  const bad = `-----BEGIN CERTIFICATE-----\n${bytes.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
  const run = (program, args, input) => execFileSync(program, args, { input, stdio: ['pipe', 'pipe', 'pipe'] });
  const save = async (name, text) => (await writeFile(join(folder, 'saved-' + name), text), join(folder, 'saved-' + name));
  const end = new Date(execFileSync('openssl', ['x509', '-noout', '-enddate', '-in', path]).toString().split('=')[1]).toISOString();
  const check = async (text) =>
    exact['self-signed-certificate'].check({ stats: { 'Is CA': 'No', 'Not after': end }, text, files: [{ name: 'certificate.pem', bytes: Buffer.from(text) }, { name: 'private-key.pem', bytes: await readFile(key) }] }, { run, save });
  await check(good);
  await assert.rejects(check(bad), /certificate signature failure/);
});

test('Hash Identifier has a complete bcrypt sample and says when a value is not complete', async () => {
  const rows = async (input) => (await tools['hash-identifier'].run({ input })).table.rows;
  const sample = tools['hash-identifier'].fields[0].value.split('\n')[1];
  assert.match(sample, /^\$2b\$12\$[./A-Za-z0-9]{53}$/);
  const note = async (value) => (await rows(value))[0].slice(1);
  assert.deepEqual(await note(sample), ['bcrypt', 60, 'Password hashing.']);
  assert.deepEqual(await note(sample.slice(0, 10)), ['bcrypt', 10, 'Incomplete. A bcrypt value has 60 characters.']);
  assert.deepEqual(await note(sample + 'x'), ['bcrypt', 61, 'Too long. A bcrypt value has 60 characters.']);
  assert.deepEqual(await note(sample.slice(0, -1) + '!'), ['bcrypt', 60, 'Not valid. After the last $, a bcrypt value has only letters, digits, . and /.']);
});
