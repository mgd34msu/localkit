// The LocalKit server under test, and what this computer needs to test it.
//
// LOCALKIT_TEST_ORIGIN    address of the server, default http://127.0.0.1:8318. A user name and password in it are
//                         used to sign in, as in https://me:secret@192.168.1.5:8443. A % in them is written as %25.
//                         Self-signed certificates are accepted.
// LOCALKIT_TEST_PASSWORD  the server's password, when it is not part of the address
// LOCALKIT_TEST_CHROMIUM  browser to use, default Playwright's own or an installed Chromium or Chrome
import { constants, accessSync, existsSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

export const defaultOrigin = 'http://127.0.0.1:8318';
export const programs = ['magick', 'ffmpeg', 'ffprobe', 'qpdf', 'pdftotext', 'pdftoppm', 'pdfinfo', 'ssh-keygen', 'ssh', 'openssl', 'gpg', 'tar'];
const browsers = ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable'];

export function testServer(env = process.env) {
  const value = env.LOCALKIT_TEST_ORIGIN || defaultOrigin;
  if (!/^https?:\/\//i.test(value) || !URL.canParse(value))
    throw new Error(`LOCALKIT_TEST_ORIGIN must be an address such as ${defaultOrigin}, not "${value}".`);
  const address = new URL(value);
  const read = (part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      throw new Error('LOCALKIT_TEST_ORIGIN has a % in its user name or password. Write it as %25.');
    }
  };
  const password = read(address.password) || env.LOCALKIT_TEST_PASSWORD;
  return {
    origin: address.origin,
    ...(password ? { credentials: { username: read(address.username) || 'localkit', password } } : {}),
  };
}

export function findProgram(name, env = process.env) {
  for (const folder of (env.PATH || '').split(delimiter)) {
    const path = join(folder, name);
    try {
      accessSync(path, constants.X_OK);
      return path;
    } catch {}
  }
}

export const missingPrograms = (env = process.env) => programs.filter((name) => !findProgram(name, env));

// The browser to start, or an error that says what to install.
export async function browserPath(env = process.env) {
  const chosen = env.LOCALKIT_TEST_CHROMIUM;
  if (chosen) {
    if (existsSync(chosen)) return chosen;
    throw new Error(`LOCALKIT_TEST_CHROMIUM names ${chosen}, which does not exist.`);
  }
  const { chromium } = await import('playwright');
  const path = [
    chromium.executablePath(),
    ...browsers.map((name) => findProgram(name, env)),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ].find((path) => path && existsSync(path));
  if (path) return path;
  throw new Error('No Chromium found. Install it, run "npx playwright install chromium" or set LOCALKIT_TEST_CHROMIUM.');
}

// One line that says why the browser at `path` did not start. Playwright's own message is a page of settings, and what the
// browser said itself is somewhere in it.
export function startProblem(error, path, folder = tmpdir()) {
  const message = stripVTControlCharacters(String(error?.message ?? error));
  const said = [...message.matchAll(/^.*\[err\] (.+)$/gm)].map((match) => match[1].trim());
  const library = message.match(/error while loading shared libraries: ([^:\s]+)/)?.[1];
  const reason = /Socket path too long/i.test(message)
    ? `The path of the folder for temporary files, ${folder}, is too long for it. Set TMPDIR to a shorter one`
    : library
      ? `The system library ${library} is missing`
      : /\b(EACCES|ENOEXEC)\b/.test(message)
        ? 'This file is not a program that can be started'
        : /\bENOSPC\b|No space left/i.test(message)
          ? `No space is left in ${folder}`
          : /\bENOENT\b.*mkdtemp/.test(message)
            ? `The folder for temporary files, ${folder}, does not exist`
            : /Timeout \d+ms exceeded/.test(message)
              ? 'It gave no answer in time. The computer may be too busy'
              : /has been closed/.test(message)
                ? 'It ended at once' + (said.length ? `: ${said.at(-1).slice(0, 200)}` : '. It may not be Chromium or Chrome')
                : message.split('\n')[0].slice(0, 200);
  return notStarted(path, reason);
}
export const notStarted = (path, reason) => `The browser ${path} did not start. ${reason.replace(/\.$/, '')}. LOCALKIT_TEST_CHROMIUM selects another browser.`;

// Opens a request to the server under test: with its password, and with a certificate that nobody vouches for.
// http.request alone would know neither, nor would fetch(). `origin` may be the address without the password.
export function serverRequest(origin, path, { headers = {}, credentials = signIn(origin), ...options } = {}, onAnswer) {
  if (credentials) headers = { ...headers, authorization: 'Basic ' + Buffer.from(`${credentials.username}:${credentials.password}`).toString('base64') };
  return (origin.startsWith('https:') ? https : http).request(new URL(origin), { path, headers, rejectUnauthorized: false, ...options }, onAnswer);
}
// The user name and password for the server under test, nothing for another address.
export function signIn(origin) {
  const server = testServer();
  return server.origin === new URL(origin).origin ? server.credentials : undefined;
}
// The complete answer to a GET request: { status, headers, body }
export const askServer = (origin, path, { credentials } = {}) =>
  new Promise((resolve, reject) => {
    const call = serverRequest(origin, path, { credentials, timeout: 10000 }, (response) => {
      const parts = [];
      response.on('data', (part) => parts.push(part)).on('error', reject);
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(parts).toString() }));
    });
    call.on('timeout', () => call.destroy(new Error('no answer after 10 seconds'))).on('error', reject).end();
  });

// Asks the server for its start page. Returns nothing when it answers, otherwise one line that says what to do.
export async function serverProblem({ origin, credentials }) {
  let page;
  try {
    page = await askServer(origin, '/', { credentials });
  } catch (error) {
    return `No LocalKit server answers at ${origin} (${error.code || error.message}). Start it with "npm start" or set LOCALKIT_TEST_ORIGIN.`;
  }
  if (page.status === 401)
    return credentials
      ? `The server at ${origin} does not accept this password.`
      : `The server at ${origin} asks for a password. Set LOCALKIT_TEST_PASSWORD.`;
  if (page.status !== 200 || !/LocalKit/i.test(page.body))
    return `The server at ${origin} answers, but not with LocalKit. Set LOCALKIT_TEST_ORIGIN to the address of LocalKit.`;
}
