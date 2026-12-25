# LocalKit — agent install & run guide

LocalKit is a self-hosted, offline-first browser toolbox (850+ tools, 11 full-screen editor Studios). The Node server only serves static files; all tool processing happens in the browser. Version 1.0.0, MIT license.

## Prerequisites

- Node.js >= 22.13 and npm (`engines` in `package.json`, `.nvmrc` says 22)
- First install + build needs internet: npm registry, plus the pinned BusyTeX archive from GitHub releases (cached in `.cache/localkit/`; or set `LOCALKIT_TEX_ARCHIVE=/path/to/busytex-assets.tar.gz` to build offline)
- After building, everything runs offline — no network, no API keys

## Install and run (fastest path)

```sh
./scripts/setup.sh   # checks Node version, runs npm ci, then npm run build
npm start            # node server.mjs, listens on 0.0.0.0:8318
```

Open `http://127.0.0.1:8318/` (this machine) or `http://<lan-ip>:8318/` (other devices). Health check: `curl http://127.0.0.1:8318/healthz` returns JSON with `ok`, `version`, `host`, `port`, `uptimeSec`.

Equivalent manual steps: `npm ci && npm run build && npm start`.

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

Tool ids, or words from the name of a check, limit the run. Exit code 0 means that everything passed. `node scripts/verify-docker.mjs full` (or `slim`) builds the Docker image and checks a container of it.

GitHub runs all of this for every push and pull request (`.github/workflows/ci.yml`).

## Layout

- `index.html`, `src/main.js` — app shell, browse, settings, tool forms, chains of tools
- `src/recipes-page.js`, `src/result-view.js`, `src/your-files.js` — Recipes page, how a result is shown and sent to another tool, Your Files library; `src/page-parts.js` holds what these and `main.js` share
- `src/catalog.js` + `src/subcategories.json` — tool registry and taxonomy
- `src/widgets.js` — the interactive tools that draw their own page, such as clocks and games (lazy-loaded); `src/tools/` holds the tools that run from a form
- `src/image-editor.js`, `src/suite-*.js` — the 11 Studios
- `server.mjs` — static server, PWA headers, `/healthz`, `/api/bind`, `/api/server` (live rebind + TLS)
- `scripts/` — `setup.sh`, build steps (`offline.mjs`, `tex-assets.mjs`), `verify-tools.mjs`, `unit/`

## Gotchas

- `dist/` is large (~750 MB with TeX/FFmpeg engines) and gitignored. Vite keeps old hashed chunks (`emptyOutDir: false`) so already-open tabs survive redeploys; `scripts/offline.mjs` prunes chunks older than a day.
- Browsers keep the old bundle until reload after a redeploy — that is by design.
- Camera/microphone tools need localhost or HTTPS (secure context); plain LAN HTTP covers everything else.
- Custom (user-added) tools stay inert unless `LOCALKIT_ALLOW_CUSTOM_TOOLS=1` — intended.

## Releasing

Bump `version` in `package.json`, add a `CHANGELOG.md` entry, run `npm run test:unit` and a server smoke check (`/healthz`), then commit and tag `vX.Y.Z`.
