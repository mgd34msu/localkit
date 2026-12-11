# Changelog

## 1.1.0 — 2026-12-11

Competitor-parity release, measured against IT-Tools, DevToys, CyberChef, Stirling-PDF, iLovePDF, and Photopea.

- 48 new tools (902 total): ASCII banners, crontab and meta-tag generators, IBAN validation, IPv4 range expansion, device info, ETA calculator, math evaluator, safelink decoder, XML/TOML/YAML converters, list tools, numeronyms, string obfuscation and escaping, char codes, quoted-printable, hex dump viewer, mnemonic and token generators, password strength, the classical ciphers (Caesar, Atbash, Vigenère, Beaufort, Affine, Playfair, A1Z26), RC4, repeating-key XOR, legacy hashes (FNV, DJB2, Jenkins, MurmurHash3), and full AES modes (CBC, GCM, CTR, key wrap) via WebCrypto.
- Stirling-PDF parity: attach files to PDFs, scale page content, split PDFs by bookmark, validate PDFs, and adjust page colors (grayscale, invert, black-and-white).
- Recipe pipelines (new Recipes page): chain any runnable tools headlessly with per-step values, saved recipes, built-in PDF presets, input auto-detection, and batch mode that runs per file and packs results into a ZIP. Legacy two-step pipelines and folder-watch recipes keep working.
- Clipboard smart detection: pasting JSON, JWTs, URLs, CSV, math, and more into a tool suggests the matching tools; pasting outside a field routes straight to the best tool.
- Image Editor reads and writes Photoshop PSD files with layers (opacity, blend modes, visibility, offsets preserved; groups flattened, text and shapes rasterized).
- Platform: optional server password (Settings or `LOCALKIT_PASSWORD`, scrypt-hashed), Your Files backup as a single ZIP download, opt-in update check on the Server page, and a slim Docker build (`--build-arg LOCALKIT_PROFILE=slim`).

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
