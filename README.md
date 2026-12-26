# LocalKit

LocalKit is a self-hosted, offline-first toolbox that runs entirely in your browser: about 900 tools for images, PDFs, data, developer work, text, design, files, utilities, business, social, security, media, and homelab tasks. 11 of them are full-screen editors, called Studios (Image, GIF, PDF, Data, Video, Audio, Text, Vector, Document, Social, Vault).

The Node server only serves static files; all processing happens in the browser. Your files never leave your device unless you explicitly send a request with a tool (for example the HTTP Client to a LAN address you choose). Tool engines (FFmpeg, TeX, OCR, PDF, archives) are bundled and load when a tool needs them. On localhost or HTTPS, the browser keeps LocalKit for offline use and can install it as an app.

## Quick start

Requires Node.js 22.13 or later. The easiest install is the setup script (it checks your Node version, runs `npm ci`, and builds):

```sh
./scripts/setup.sh
npm start
```

The manual equivalent is `npm ci && npm run build && npm start`. Then open `http://<your-ip>:8318/` from a device on your network (or `http://localhost:8318/` on the server machine itself). `curl http://127.0.0.1:8318/healthz` returns the running version, build profile, and listen address as JSON.

The first install and build need internet access (the npm registry, plus a pinned TeX engine archive of 522 MB from GitHub releases, cached in `.cache/localkit/`). If that download is interrupted, the next build goes on where it stopped. To build without network access, point `LOCALKIT_TEX_ARCHIVE` at a local copy of that archive. After the build, nothing needs the network.

On low-power hosts, `LOCALKIT_PROFILE=slim npm run build` leaves out the heaviest engines (TeX, OCR, FFmpeg, DuckDB, SQLite). Tools that need one of them still appear and say so when they run.

Installing with an automated agent instead? [AGENTS.md](AGENTS.md) has the exact commands, configuration, and verification steps.

Already-built copies work too: copy `dist/` and `server.mjs` together to any Node host and run `node server.mjs` — no install or internet needed. Keep `dist/busytex/`, `dist/pdf-assets/`, and `dist/ocr/` intact.

## Docker Compose

```sh
docker compose up -d --build
```

Set `LOCALKIT_PORT` or `LOCALKIT_BIND` in the environment, or in a `.env` file next to `compose.yaml`, to change the published port or binding; `LOCALKIT_BIND=127.0.0.1` offers LocalKit on this machine only. Compose reads that file, LocalKit does not: list LocalKit's own variables, such as `LOCALKIT_PASSWORD`, under `environment` in `compose.yaml`. Leave `HOST` and `PORT` inside the container alone, because Docker forwards to port 8318 on all addresses of the container. For the slim build, change the `LOCALKIT_PROFILE` build arg in `compose.yaml` to `slim` (or pass `--build-arg LOCALKIT_PROFILE=slim` to `docker build`).

**Settings and certificates.** The container's file system is read-only, except for `/data`. A password, HTTPS settings and certificates from Settings are kept there, in the volume `localkit-data`, and survive restarts and updates. To use a folder of the host instead, write for example `- /srv/localkit:/data` and give it to user 1000 (`chown 1000 /srv/localkit`). Certificates in the volume of earlier versions, `/app/localkit-tls`, are still read.

**HTTPS.** Uncomment the `443:443` line under `ports` in `compose.yaml`, then upload a certificate and key in Settings.

**First change of a setting.** While no password is set, Settings asks for a one-time setup code (see [Who can change server settings](#who-can-change-server-settings)). The container prints it in its log:

```sh
docker compose logs localkit | grep "setup code"
docker logs <container> 2>&1 | grep "setup code"    # without Compose
```

## Updating

Read "Before you update" in [CHANGELOG.md](CHANGELOG.md) first. For a local install, run these commands and start the server again:

```sh
git pull
./scripts/setup.sh
```

With Docker Compose:

```sh
git pull
docker compose up -d --build
```

If you changed `compose.yaml`, keep a copy of it, run `git checkout compose.yaml` before the pull, and make your changes in the new file. Settings, certificates, and everything that browsers store stay. An open page keeps the old version until you reload it. The Server page in Settings can ask GitHub whether there is a newer release.

## Configuration

Server settings can be changed in **Settings → Server & HTTPS** (applied live, saved on the server), via environment variables, or via a `.env` file next to `server.mjs`. Precedence at startup: environment variables > `.env` > saved settings > defaults. A change in Settings applies at once, also to a value that comes from the environment; Settings then says that the environment decides again at the next start.

| Variable | Default | Meaning |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | Listen on all interfaces (`::` adds IPv6), or `127.0.0.1` for this machine only |
| `PORT` | `8318` | HTTP port |
| `HTTPS_PORT` | `443` | HTTPS port (used when HTTPS is enabled) |
| `HTTPS_ENABLED` | off unless cert/key set | `1`, `true`, `yes` or `on` serves HTTPS alongside HTTP; `0`, `false`, `no` or `off` does not. For a certificate uploaded in Settings, the HTTPS switch there decides |
| `TLS_CERT` | — | Path to a PEM certificate file |
| `TLS_KEY` | — | Path to a PEM key file |
| `LOCALKIT_PASSWORD` | — | Optional password every visitor must enter (any username); also settable in Settings |
| `LOCALKIT_PASSWORD_HASH` | — | The same, as a precomputed `scrypt$N$r$p$salt$hash` string instead of plain text (salt and hash in hexadecimal, any N) |
| `LOCALKIT_ALLOW_CUSTOM_TOOLS` | off | `1`, `true`, `yes` or `on` lets user-added custom tools run (relaxes the script policy to allow `eval`); they stay inert otherwise |
| `LOCALKIT_DATA` | next to `server.mjs` | Folder for settings saved in the app (`localkit-server.json`) and uploaded certificates (`localkit-tls/`); `/data` in the container |
| `LOCALKIT_PROFILE` | `full` | Build time only: `slim` drops TeX, OCR, FFmpeg, DuckDB, and SQLite payloads |

Example `.env`:

```ini
HOST=127.0.0.1
PORT=8318
HTTPS_PORT=8443
TLS_CERT=/etc/localkit/cert.pem   # a comment starts with " #"
TLS_KEY=/etc/localkit/key.pem
LOCALKIT_PASSWORD="a password with # in it"
```

A value that cannot be used, such as `PORT=abc`, or a damaged `localkit-server.json` ends the start with a message that names it. If only HTTPS cannot start, LocalKit runs without it, and Settings shows the reason.

`localkit-server.json` holds the password hash, so LocalKit creates it readable only for its own user. A file from version 1.1.0 or earlier keeps its permissions: run `chmod 600 localkit-server.json` if other accounts on the machine should not read it. The file may be a symbolic link.

A password set through the environment cannot be changed in Settings. Passwords are stored scrypt-hashed, and `/healthz` stays reachable without one so container health checks keep working. To make a `LOCALKIT_PASSWORD_HASH`:

```sh
node -e "const c=require('crypto'),s=c.randomBytes(16);console.log(['scrypt',16384,8,1,s.toString('hex'),c.scryptSync(process.argv[1],s,64).toString('hex')].join('$'))" 'your password'
```

In `.env` paste it as it is. In a shell, put it in single quotes, and in `compose.yaml` write every `$` as `$$`.

### Who can change server settings

With a password, everyone who knows it. Without one, everybody on the network can use the tools, but server settings can be changed only

- from the machine that runs LocalKit, or
- from another device with the one-time setup code. LocalKit prints it in its log when it starts, and a new one after each use. Settings asks for it when it is needed.

LocalKit cannot recognize its own machine through Docker or a reverse proxy, so there the code is always needed. A proxy or port forwarder on the same machine that adds neither `X-Forwarded-For` nor another header of this kind makes every visitor look local: set `LOCALKIT_PASSWORD` in that case. A proxy should also pass on the original host name (nginx: `proxy_set_header Host $http_host;`), because LocalKit accepts settings only from its own page.

The self-host guide in the app (sidebar → **Self-host guide**) documents the same options in more detail.

## Highlights

- **Studios** — full editor suites that open like real applications (Pixlr-style Image Editor with layers, Acrobat-style PDF Studio, Excel-style Data Studio, Premiere-style Video Studio, Audacity-style Audio Studio, a Markdown editor with split preview, Illustrator-style Vector Studio, a Document Studio, Canva-style Social Studio, Bitwarden-style Vault, ezgif-style GIF Editor). Work autosaves silently while you edit and is restored when you reopen a Studio.
- **Your Files** — the results of the tools you run are kept in your browser profile, grouped by type, with rename, delete, download, open/open-with into the right editor, and a single-ZIP backup of the whole library. Results that hold passwords, keys, or decrypted text are never kept, and a setting turns keeping results off.
- **Browse by subcategory** — every category page groups its tools (for example Images → Icons & favicons, Edit & effects, Convert & compress), and the sidebar groups related categories.
- **Chaining** — “Send output to” feeds one tool’s result into the next tool automatically, and **Recipes** (sidebar) run whole pipelines headlessly with per-step values, saved recipes, and batch ZIP output.
- **PSD support** — the Image Editor opens and exports layered Photoshop `.psd` files.
- **Smart paste** — pasting JSON, a JWT, a URL, CSV, or math suggests the matching tool instead of landing as plain text.
- **Search** with Ctrl/⌘+K, favorites, recent files, presets, and drop-a-file-anywhere tool matching.
- **Optional password** — set a server password for shared networks, in Settings or with `LOCALKIT_PASSWORD`. Without one, only the server's own machine or a setup code from its log can change server settings.

Plain HTTP on your network is enough for nearly everything. Browsers allow a few things only on localhost or over HTTPS: Voice Recorder, Webcam Recorder, Screen Recorder, Webcam Photo, Camera Filters, EyeDropper Picker, Clipboard Manager, Serial Console, and OpenPGP Tool; the camera of Barcode Scanner, the tilt sensor of Bubble Level, and the microphone of Audio Studio. The same goes for screenshots of the screen, watching a folder, saving straight to a file or folder, notifications, keeping the screen on, offline use, and installing LocalKit as an app.

Safari on a Mac runs scripts much slower on a page over plain HTTP from another computer, because it does not compile them there. Tools that calculate a lot, such as RSA keys or large pictures, take several times longer. HTTPS removes that.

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
npm run verify            # runs every tool and compares its result with other programs
npm run verify:checks     # browser checks of the pages and Studios
npm run test:unit         # unit tests, no server needed
```

The first two need Chromium and the programs they compare with, such as ImageMagick, FFmpeg, QPDF, Poppler and OpenSSL. The `apt-get` line in [`.github/actions/prepare/action.yml`](.github/actions/prepare/action.yml) installs all of them on Debian. Set `LOCALKIT_TEST_CHROMIUM` or `LOCALKIT_TEST_ORIGIN` as needed. With `ENGINE=firefox` or `ENGINE=webkit` the checks run in Firefox or in the engine of Safari, see [AGENTS.md](AGENTS.md). GitHub runs all of it for every push.

## Changelog

Release notes are in [CHANGELOG.md](CHANGELOG.md).

## License

MIT — see [LICENSE](LICENSE).
