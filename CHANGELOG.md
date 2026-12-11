# Changelog

## 1.0.1 — 2026-12-11

- Transparent periodic autosave in every Studio: work saves silently while you edit (and immediately when you switch away, reload, or close the tab) and is restored when you reopen the Studio. Covers Text, Data, Document, Vector, Social, PDF, GIF, Audio, Video, and Image Editor; the Vault already persisted encrypted.

## 1.0.0 — 2026-12-10

First release.

- 850+ browser tools across images, PDFs, data, developer, text, design, files, utilities, business, social, security, media, and homelab categories, each grouped into subcategories for browsing.
- 11 full-screen Studios: Image Editor, GIF Editor, PDF Studio, Data Studio, Video Studio, Audio Studio, Text Studio (Markdown with split preview), Vector Studio, Document Studio, Social Studio, and Vault.
- Your Files library: every tool output is kept locally, grouped by type, with rename, delete, download, and open/open-with into the matching editor.
- Tool chaining via "Send output to", favorites, presets, search (Ctrl/⌘+K), and drop-a-file-anywhere matching.
- Fully offline PWA: bundled engines (FFmpeg, TeX, OCR, PDF, archives) load lazily and work without internet after first use.
- Server settings in the UI: network binding (localhost vs all interfaces), HTTP/HTTPS ports, and TLS certificate upload with live reload — also configurable via environment variables or a `.env` file.
- Self-hosted serving with a dependency-free Node server, or Docker Compose.
