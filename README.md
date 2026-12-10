# LocalKit

LocalKit is a self-hosted toolbox for images, PDFs, data, development, text, design, files, utilities, business, social, security, and media. The LAN host serves the application and its engines. Your browser reads files and creates downloads. The HTTP Client is a separate tool for requests you explicitly send to a LAN IP or localhost.

## Run on your LAN

The built copy in `dist/` is ready to serve with Node.js 22.13 or later. Starting it requires no package install and no internet access:

```sh
node server.mjs
```

Open `http://<homelab-ip>:8318/` from a device on your network. Set `PORT=8319` to use a different port or set `HOST` to a specific LAN interface address. `HOST=127.0.0.1` limits the server to this machine.

To move the built app onto an air-gapped Node.js host, copy `dist/` and `server.mjs` together. Keep the `dist/busytex/` and `dist/pdf-assets/` folders intact. A static web server can also serve `dist/` at the root of its origin. The bundled server supplies the appropriate content types and content security policies, including the policy for the LAN request worker.

## Docker Compose

```sh
docker compose up -d --build
```

Set `LOCALKIT_PORT` or `LOCALKIT_BIND` in the environment to change the published port or binding. Building the image requires access to the Node base image, package registry, and pinned TeX Live asset archive. For an offline Docker host, build the image on a connected machine, use `docker save localkit:local -o localkit-image.tar`, transfer the archive, and load it with `docker load -i localkit-image.tar`. Then start it with `docker run -d --name localkit --restart unless-stopped -p 8318:8318 localkit:local`.

## Build from source

```sh
npm ci
npm run build
npm start
```

The first build fetches the pinned BusyTeX asset archive and verifies its SHA-256 digest. Subsequent builds use the cached archive under `.cache/localkit/`. To provide a copy of the archive yourself, set `LOCALKIT_TEX_ARCHIVE` to its path when building. The completed static app is roughly 750 MB with TeX Live collections and the FFmpeg, image, and PDF engines. The browser loads tool engines as needed.

## Browser features

Use **Ctrl+K** or **⌘K** for search. Drop a file on the workspace to open a matching tool. Favorites, preferences, and recent file metadata are local to each browser. Enable file copies in Settings to reopen recent files up to 25 MB.

Plain LAN HTTP works for general file processing, search and downloads. Use localhost or a trusted HTTPS reverse proxy for screen, camera and microphone capture and service-worker caching. The core app and engines used before can be cached on these secure origins. Keep the LAN host available to load engines that are new to that browser.

## Verify the tools

With the production server running, use `npm run verify` to check a representative result from every catalog tool through its browser interface. The suite checks displayed values and opens downloads to compare their contents with known inputs and expected results. It uses Chromium, ImageMagick (`magick`), FFmpeg, FFprobe, QPDF, Poppler (`pdftotext` and `pdftoppm`), and `ssh-keygen`. Set `LOCALKIT_TEST_CHROMIUM` to use an installed Chromium binary. Set `LOCALKIT_TEST_ORIGIN` to test the server on its LAN address.

```sh
LOCALKIT_TEST_CHROMIUM=/usr/bin/chromium npm run verify
LOCALKIT_TEST_CHROMIUM=/usr/bin/chromium npm run verify -- pdf json-path smart-quotes
```

The suite prints the path to a JSON report. Set `LOCALKIT_TEST_RESULTS` to choose its output directory. Recording tests use a synthetic camera and microphone and a simulated screen stream. The report covers the inputs and options supplied by the suite.

## JellyKit coverage

The LocalKit catalog includes the 548 unique English tool routes listed in JellyKit’s public sitemap when audited. The reference identifiers and titles are recorded in [src/reference-catalog.json](src/reference-catalog.json). LocalKit uses an independent interface and shared forms for related workflows.

Some workflows have different depth:

- The photo editor has image overlays, a shape annotation and a preview. PDF editing has a page preview with click-to-place coordinates. JellyKit’s saved photo projects and freeform editor canvases have additional controls.
- DOCX and HTML export preserve basic document structure. PPTX export creates a text-based PDF in slide order.
- SVG imports and web playground previews are isolated. JavaScript examples run in QuickJS with a small DOM interface in the HTML playground.
- The HTTP Client accepts private IP and loopback addresses and follows browser CORS rules. LocalKit’s interface is in English.

The reference audit used JellyKit’s [homepage](https://jellykit.site/), [sitemap](https://jellykit.site/sitemap.xml), [privacy page](https://jellykit.site/privacy/), category listings, and public tool pages. LocalKit’s bundled engines come from their respective open-source projects, including [PDF.js](https://github.com/mozilla/pdf.js), [QPDF WASM](https://github.com/neslinesli93/qpdf-wasm), [FFmpeg WASM](https://github.com/ffmpegwasm/ffmpeg.wasm), and [TeXlyre BusyTeX](https://github.com/TeXlyre/texlyre-busytex).
