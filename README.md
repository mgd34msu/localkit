# LocalKit

LocalKit is a self-hosted, offline-first toolbox that runs entirely in your browser: 900+ tools for images, PDFs, data, developer work, text, design, files, utilities, business, social, security, media, and homelab tasks, plus 11 full-screen editor Studios (Image, GIF, PDF, Data, Video, Audio, Text, Vector, Document, Social, Vault).

The Node server only serves static files; all processing happens in the browser. Your files never leave your device unless you explicitly send a request with a tool (for example the HTTP Client to a LAN address you choose). Tool engines (FFmpeg, TeX, OCR, PDF, archives) are bundled and load lazily; after first use the app works offline as an installable PWA.

## Quick start

Requires Node.js 22.13 or later. The easiest install is the setup script (it checks your Node version, runs `npm ci`, and builds):

```sh
./scripts/setup.sh
npm start
```

The manual equivalent is `npm ci && npm run build && npm start`. Then open `http://<your-ip>:8318/` from a device on your network (or `http://localhost:8318/` on the server machine itself). `curl http://127.0.0.1:8318/healthz` returns the running version, build profile, and listen address as JSON.

The first install and build need internet access (the npm registry, plus a pinned TeX engine archive from GitHub releases, cached in `.cache/localkit/`). To build without network access, point `LOCALKIT_TEX_ARCHIVE` at a local copy of that archive. After the build, nothing needs the network.

On low-power hosts, `LOCALKIT_PROFILE=slim npm run build` leaves out the heaviest engines (TeX, OCR, FFmpeg, DuckDB, SQLite). Tools that need them still appear but report a load error when run.

Installing with an automated agent instead? [AGENTS.md](AGENTS.md) has the exact commands, configuration, and verification steps.

Already-built copies work too: copy `dist/` and `server.mjs` together to any Node host and run `node server.mjs` — no install or internet needed. Keep `dist/busytex/`, `dist/pdf-assets/`, and `dist/ocr/` intact.

## Docker Compose

```sh
docker compose up -d --build
```

Set `LOCALKIT_PORT` or `LOCALKIT_BIND` to change the published port or binding. For the slim build, change the `LOCALKIT_PROFILE` build arg in `compose.yaml` to `slim` (or pass `--build-arg LOCALKIT_PROFILE=slim` to `docker build`). If you upload TLS certificates in Settings, mount a writable volume for them (for example `- /srv/localkit-tls:/app/localkit-tls`); the container filesystem is read-only by default.

## Configuration

Server settings can be changed in **Settings → Server & HTTPS** (applied live, saved on the server), via environment variables, or via a `.env` file next to `server.mjs`. Precedence at startup: environment variables > `.env` > saved settings > defaults.

| Variable | Default | Meaning |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | Listen on all interfaces, or `127.0.0.1` for this machine only |
| `PORT` | `8318` | HTTP port |
| `HTTPS_PORT` | `443` | HTTPS port (used when HTTPS is enabled) |
| `HTTPS_ENABLED` | off unless cert/key set | `1`, `true`, or `yes` serves HTTPS alongside HTTP |
| `TLS_CERT` | — | Path to a PEM certificate file |
| `TLS_KEY` | — | Path to a PEM key file |
| `LOCALKIT_PASSWORD` | — | Optional password every visitor must enter (any username); also settable in Settings |
| `LOCALKIT_PASSWORD_HASH` | — | The same, as a precomputed `scrypt$N$r$p$salt$hash` string instead of plain text |
| `LOCALKIT_ALLOW_CUSTOM_TOOLS` | off | `1` lets user-added custom tools run (relaxes the script policy to allow `eval`); they stay inert otherwise |
| `LOCALKIT_PROFILE` | `full` | Build time only: `slim` drops TeX, OCR, FFmpeg, DuckDB, and SQLite payloads |

Example `.env`:

```ini
HOST=127.0.0.1
PORT=8318
HTTPS_PORT=8443
TLS_CERT=/etc/localkit/cert.pem
TLS_KEY=/etc/localkit/key.pem
```

A password set through the environment cannot be changed in Settings. Passwords are stored scrypt-hashed, and `/healthz` stays reachable without one so container health checks keep working. Settings saved from the UI go to `localkit-server.json`, and uploaded certificates to `localkit-tls/`, next to `server.mjs`.

The self-host guide in the app (sidebar → **Self-host guide**) documents the same options in more detail.

## Highlights

- **Studios** — full editor suites that open like real applications (Pixlr-style Image Editor with layers, Acrobat-style PDF Studio, Excel-style Data Studio, Premiere-style Video Studio, Audacity-style Audio Studio, a Markdown editor with split preview, Illustrator-style Vector Studio, a Document Studio, Canva-style Social Studio, Bitwarden-style Vault, ezgif-style GIF Editor). Work autosaves silently while you edit and is restored when you reopen a Studio.
- **Your Files** — outputs from every tool are kept in your browser profile, grouped by type, with rename, delete, download, open/open-with into the right editor, and a single-ZIP backup of the whole library.
- **Browse by subcategory** — every category page groups its tools (for example Images → Icons & favicons, Edit & effects, Convert & compress), and the sidebar groups related categories.
- **Chaining** — “Send output to” feeds one tool’s result into the next tool automatically, and **Recipes** (sidebar) run whole pipelines headlessly with per-step values, saved recipes, and batch ZIP output.
- **PSD support** — the Image Editor opens and exports layered Photoshop `.psd` files.
- **Smart paste** — pasting JSON, a JWT, a URL, CSV, or math suggests the matching tool instead of landing as plain text.
- **Search** with Ctrl/⌘+K, favorites, recent files, presets, and drop-a-file-anywhere tool matching.
- **Optional password** — set a server password for shared networks, in Settings or with `LOCALKIT_PASSWORD`.

Plain LAN HTTP works for general file processing. Use localhost or HTTPS for camera/microphone tools and service-worker offline caching.

## Screenshots

The workspace, with live server status and drop-a-file routing:

![LocalKit home page](screenshots/home.png)

A typical tool: input on the left, result with download and file actions on the right.

![JSON Formatter tool with result](screenshots/tool.png)

The Image Editor studio with an image loaded: tools on the left, layers and properties on the right. It also opens and exports layered Photoshop PSD files.

![Image Editor studio](screenshots/image-editor.png)

Recipe pipelines: chain tools headlessly, with per-step values, auto-detected input, and batch ZIP output.

![Recipes page](screenshots/recipes.png)

## Verify

With the server running:

```sh
npm run verify            # representative check for every tool
npm run test:unit         # schema unit tests
```

Verification needs Chromium plus ImageMagick, FFmpeg/ffprobe, QPDF, Poppler, and `ssh-keygen`. Set `LOCALKIT_TEST_CHROMIUM` or `LOCALKIT_TEST_ORIGIN` as needed.

## Changelog

Release notes are in [CHANGELOG.md](CHANGELOG.md).

## License

MIT — see [LICENSE](LICENSE).
