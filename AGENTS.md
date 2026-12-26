# LocalKit — agent install & run guide

LocalKit is a self-hosted, offline-first browser toolbox: about 900 tools, 11 of them full-screen editors called Studios. The Node server only serves static files; all tool processing happens in the browser. The version is in `package.json`. MIT license.

## Prerequisites

- Node.js >= 22.13 and npm (`engines` in `package.json`, `.nvmrc` says 22)
- First install + build needs internet: npm registry, plus the pinned BusyTeX archive of 522 MB from GitHub releases (cached in `.cache/localkit/`, and an interrupted download goes on at the next build; or set `LOCALKIT_TEX_ARCHIVE=/path/to/busytex-assets.tar.gz` to build offline)
- After building, everything runs offline — no network, no API keys

## Install and run (fastest path)

```sh
./scripts/setup.sh   # checks Node version, runs npm ci, then npm run build
npm start            # node server.mjs, listens on 0.0.0.0:8318
```

Open `http://127.0.0.1:8318/` (this machine) or `http://<lan-ip>:8318/` (other devices). Health check: `curl http://127.0.0.1:8318/healthz` returns JSON with `ok`, `version`, `host`, `port`, `uptimeSec`.

Equivalent manual steps: `npm ci && npm run build && npm start`.

Update: `git pull && ./scripts/setup.sh`, then start the server again. With Docker: `git pull && docker compose up -d --build`. If `compose.yaml` was edited, keep a copy, run `git checkout compose.yaml` before the pull, and make the changes in the new file.

Prebuilt path (no install): if `dist/` already exists, `node server.mjs` alone is enough — `dist/` plus `server.mjs` is the complete deployable unit.

## Docker

```sh
docker compose up -d --build
curl http://127.0.0.1:8318/healthz
```

Published port/binding come from `LOCALKIT_PORT` / `LOCALKIT_BIND` (defaults 8318 / 0.0.0.0); leave `HOST` and `PORT` inside the container alone. The container is read-only except for the volume `localkit-data` at `/data`, which keeps settings and certificates from the app. For HTTPS, uncomment the `443:443` line under `ports` in `compose.yaml`.

## Configuration

Precedence at startup: defaults < `localkit-server.json` < `.env` < environment variables. The Settings UI (Server & HTTPS) writes `localkit-server.json` and uploaded certs to `localkit-tls/` at runtime, in the folder `LOCALKIT_DATA`; both are gitignored — never commit them. A value that cannot be used ends the start with exit code 1 and a message that names it.

While no password is set, `POST /api/server` works only from the server's own machine or with `"setupCode"` from the server log (`docker compose logs localkit | grep "setup code"`); each code works once. The request must be JSON (`Content-Type: application/json`). The reply states what applies now: `saved: false` means the settings file could not be written, `overridden` lists variables that win again at the next start, and `httpsProblem` says why HTTPS is off although it is switched on.

| Variable | Default | Meaning |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | `127.0.0.1` = this machine only |
| `PORT` | `8318` | HTTP port |
| `HTTPS_PORT` | `443` | HTTPS port |
| `HTTPS_ENABLED` | off unless cert/key set | `1`/`true`/`yes`/`on` enables HTTPS, `0`/`false`/`no`/`off` disables it |
| `TLS_CERT` / `TLS_KEY` | — | PEM cert/key file paths |
| `LOCALKIT_PASSWORD` / `LOCALKIT_PASSWORD_HASH` | — | Password for every visitor, as text or as `scrypt$N$r$p$salt$hash` |
| `LOCALKIT_ALLOW_CUSTOM_TOOLS` | off | `1`/`true`/`yes`/`on` lets custom tools run |
| `LOCALKIT_DATA` | next to `server.mjs` | Folder for saved settings and uploaded certificates |
| `LOCALKIT_CONTAINER` | off | Set by the Dockerfile: Settings refuses addresses that Docker cannot reach |
| `LOCALKIT_PROFILE` | `full` | Build time only: `slim` leaves out TeX, OCR, FFmpeg, DuckDB, and SQLite |

## Build and verify

```sh
npm run build          # vite build + tex assets + service worker (scripts/offline.mjs)
npm run test:unit      # unit tests, no browser needed
npm run verify         # runs every catalog tool in a browser and compares its result with other programs
npm run verify:checks  # browser checks of the pages, the Studios and the cases that failed before
```

`npm run verify` and `npm run verify:checks` need a running server, Chromium, and the programs whose results they compare with: ImageMagick (`magick`), FFmpeg, QPDF, Poppler, OpenSSL and about 20 more. The `apt-get` line in `.github/actions/prepare/action.yml` installs all of them on Debian. Point the checks at your server and browser with:

```sh
LOCALKIT_TEST_ORIGIN=http://127.0.0.1:8318 LOCALKIT_TEST_CHROMIUM=/usr/bin/chromium npm run verify [tool-id ...]
```

To run them in Firefox or WebKit, the engine of Safari, get the browser once and set `ENGINE`. The name `lan.test` must lead to this computer, for the checks over plain HTTP:

```sh
npx playwright install firefox webkit
echo '127.0.0.1 lan.test' | sudo tee -a /etc/hosts
ENGINE=firefox npm run verify:checks    # or ENGINE=webkit, also for npm run verify
```

Playwright's WebKit needs Debian or Ubuntu, or a Mac. `LOCALKIT_TEST_SLOWER=3` gives every check three times as long, for a slow computer. `scripts/verification/other-browsers.mjs` lists the checks that a browser cannot do, with the reason.

Tool ids, or words from the name of a check, limit the run. Exit code 0 means that everything passed. `node scripts/verify-docker.mjs full` (or `slim`) builds the Docker image and checks a container of it.

GitHub runs all of this for every push and pull request (`.github/workflows/ci.yml`).

## Layout

- `index.html`, `src/main.js` — app shell, browse, tool forms, chains of tools, settings
- `src/recipes-page.js`, `src/result-view.js`, `src/your-files.js` — the Recipes page, how a result is shown and sent to another tool, the Your Files library; `src/page-parts.js` holds what they share with `main.js`
- `src/styles/*.css` — the styles, by area
- `src/catalog.js` + `src/subcategories.json` — tool registry and taxonomy
- `src/tools/*.js` — the tools with a form: fields and run function, by area; `src/shared/*.js` — code they share
- `src/tool-worker.js`, `src/shared/long-work.js` — run tools for YAML, SQL, Markdown, CSS, HTML, and other code in a worker when the text is longer than 2,000 characters
- `src/widgets.js` — tools that stay open, such as timers, recorders, trackers, and the GIF Editor (lazy-loaded)
- `src/image-editor.js`, `src/suite-*.js` — the other ten Studios
- `server.mjs` — static server, PWA headers, `/healthz`, `/api/bind`, `/api/server` (live rebind + TLS)
- `scripts/` — `setup.sh`, build steps (`offline.mjs`, `tex-assets.mjs` with `download.mjs`), `verify-tools.mjs`, `verify-checks.mjs` with `verification/checks/`, `verify-docker.mjs`, `unit/`
- `.github/workflows/ci.yml` — what GitHub runs for every push

## Gotchas

- `dist/` is large (about 900 MB, most of it for TeX) and gitignored. Vite keeps old hashed chunks (`emptyOutDir: false`) so already-open tabs survive redeploys; `scripts/offline.mjs` removes files of earlier builds a day after the build that replaced them.
- Browsers keep the old bundle until reload after a redeploy — that is by design.
- Plain HTTP on the network covers nearly everything. Only localhost or HTTPS (a secure context) allow Voice Recorder, Webcam Recorder, Screen Recorder, Webcam Photo, Camera Filters, EyeDropper Picker, Clipboard Manager, Serial Console, and OpenPGP Tool; the camera of Barcode Scanner, the tilt sensor of Bubble Level, and the microphone of Audio Studio; also screen capture, folder watching, saving straight to a file or folder, notifications, keeping the screen on, offline use, and installing as an app.
- Safari on a Mac compiles no scripts and no WebAssembly on pages over plain HTTP from another computer, so calculations take about nine times longer there. HTTPS or localhost removes that.
- A unit test measures every regular expression in `src/` with long texts (`scripts/unit/pattern-list.mjs`). One that needs much longer for twice the text fails it.
- Custom (user-added) tools stay inert unless `LOCALKIT_ALLOW_CUSTOM_TOOLS=1` — intended.
- Names such as LK-123 in tests and comments are numbers of findings from the review of version 1.1.0, which version 1.2.0 fixed.

## Releasing

Bump `version` in `package.json`, add a `CHANGELOG.md` entry, run `npm run test:unit` and a server smoke check (`/healthz`), then commit and tag `vX.Y.Z`.
