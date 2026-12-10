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

Published port/binding come from `LOCALKIT_PORT` / `LOCALKIT_BIND` (defaults 8318 / 0.0.0.0). The container is read-only; uploading TLS certificates in Settings needs a writable volume — see the commented `volumes:` example in `compose.yaml`.

## Configuration

Precedence at startup: defaults < `localkit-server.json` < `.env` < environment variables. The Settings UI (Server & HTTPS) writes `localkit-server.json` and uploaded certs to `localkit-tls/` at runtime; both are gitignored — never commit them.

| Variable | Default | Meaning |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | `127.0.0.1` = this machine only |
| `PORT` | `8318` | HTTP port |
| `HTTPS_PORT` | `443` | HTTPS port |
| `HTTPS_ENABLED` | off | `1`/`true`/`yes` enables HTTPS |
| `TLS_CERT` / `TLS_KEY` | — | PEM cert/key file paths |

## Build and verify

```sh
npm run build        # vite build + tex assets + service worker (scripts/offline.mjs)
npm run test:unit    # schema unit tests, no browser needed
npm run verify       # full browser verification of every catalog tool
```

`npm run verify` needs a running server plus system tools: Chromium, ImageMagick (`magick`), FFmpeg/ffprobe, QPDF, Poppler (`pdftotext`, `pdftoppm`), `ssh-keygen`. Point it at your server/binary with:

```sh
LOCALKIT_TEST_ORIGIN=http://127.0.0.1:8318 LOCALKIT_TEST_CHROMIUM=/usr/bin/chromium npm run verify [tool-id ...]
```

Passing tool ids limits the run. Exit code 0 means all checked tools passed.

## Layout

- `index.html`, `src/main.js` — app shell, browse, settings, Your Files library
- `src/catalog.js` + `src/subcategories.json` — tool registry and taxonomy
- `src/widgets.js` — tool forms/engines (lazy-loaded), chaining ("Send output to")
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
