# Changelog

## 1.2.2 — 2026-12-26

Patch release. 46 tools that did the same as another tool are now part of that tool. LocalKit has 857 tools, and each job has one name.

### Merged tools

The tool on the left does what the tools on the right did, with the same fields and the same results. The search finds it by the former names as well. LocalKit no longer knows those names in favorites, recipes, presets, drop rules, and links, so choose the tool on the left there.

| Tool | Tools that are now part of it |
| --- | --- |
| Add Text to Image | Image Watermark, Meme Generator, Add Caption to Image |
| Batch Resize | Batch Image Processor |
| Battery Runtime Calculator | UPS Runtime Calculator |
| Color Blindness Simulator | Color Blindness Check (Image) |
| Color Extractor | Palette from Image |
| Countdown Timer | Countdown |
| CSS clamp() Generator | Responsive Font Calculator |
| CSV to SQL INSERT | SQL INSERT Generator |
| Diff Checker | Text Diff, Markdown Diff |
| Favicon Generator | Image to ICO, PNG to ICO |
| File Inspector | Hex Viewer |
| GIF Maker | Images to GIF |
| Gradient Generator | Background Generator |
| Image Combiner | Contact Sheet |
| Image Filters | Image Effects |
| Image Metadata | EXIF Viewer |
| Image Viewer | Image Dimensions |
| JWT Decoder | Token Inspector |
| Loan Calculator | EMI Calculator |
| Markdown Editor | Markdown Preview |
| Mock Data Generator | Mock JSON Generator |
| Nginx Generator | Reverse Proxy Generator |
| Noise Texture Generator | CSS Noise Generator |
| Pattern Generator | CSS Pattern Generator |
| PDF Editor | PDF Quick Edit |
| Protect PDF | Change PDF Password |
| Remove Metadata | EXIF Remover |
| Remove Solid Background | Remove White Background, Signature Extractor |
| Reorder Pages | Page Organizer |
| Resize PDF Pages | Add Margins to PDF |
| Scientific Calculator | Scientific Calculator Pro, Math Evaluator |
| Social Image Maker | Social Image Resizer |
| Statistics Calculator | Standard Deviation Calculator |
| Steganography | Steganography Tool |
| SVG Viewer | SVG Inspector |
| Text ⇄ Unicode Code Points | Unicode Escape Converter |
| Time Calculator | Duration Calculator |
| Timestamp Converter | Unix Timestamp, ISO 8601 Formatter |
| URL Cleaner | UTM Cleaner |

### Other changes

- Scientific Calculator also gives the formula with its result as text to copy.
- Steganography names the new picture after the original. It says that anyone can reveal the message, and why a message can be missing.
- PDF Screenshot no longer shows a search field that did nothing.
- A filtered list of tools has the same order when you go back to it. Before, a tool moved up in the list when it was opened.
- The search puts Diff Checker first for "text diff" and Mock Data Generator first for "json generator".
- Links and stored lists with the former id of Split PDF by Bookmarks, `pdf-split-outline`, no longer lead to that tool.

## 1.2.1 — 2026-12-26

Patch release. It repairs what 1.2.0 left open, and the faults that showed in Safari and Firefox, in simulators of iPhone, iPad, and Android, and with the screen readers VoiceOver and NVDA. Everything that 1.2.0 and 1.1.0 stored still opens.

### Results of 1.2.0 to make again

- Text from Text Redactor: the first digits of an Indian phone number can still be in it when a postcode follows the number. "99198 03404 10115" became "99198 [phone]".
- Copies without values from Env Studio and Env Example Generator: comments can still hold lines of a wrapped key, tokens of GitHub, Stripe, or AWS, and passwords in a curl command.
- Files that image tools made from camera files or TIFF files in Safari on a Mac: they can show the small preview in the file instead of the photo.
- Files that image tools made from photos in Firefox on a screen with a color profile: their colors are slightly wrong.
- Pictures with fine patterns, such as fabric or a photographed screen, that LocalKit made smaller in Safari: they can have stripes that the original does not have.

### Studios and saved work

- In Safari and Firefox, the Studios keep the last change and a project just begun when the tab closes or the browser quits. When something is too large for that, the browser asks first. Text typed into a tool, Scratchpad, or Vault Studio right before is kept too.
- Studios no longer stay at "Loading…" in Safari after a page was left while it was storing something.
- A change made while a stored project is still opening is no longer lost when the page closes at that moment. PDF Studio and GIF Editor no longer take back what you typed meanwhile.
- Firefox stores pictures of more than 2 million pixels reliably. Before, the autosave of such a picture could stop without a message.
- When a tab closes after another tab has opened its project, its last changes become one earlier project. When there is no room for them, the Studio says so and keeps them until there is. They are no longer replaced by the older project when the page is left while they are brought back.
- When the storage is full, LocalKit deletes files that it only kept for a crashed tab. Erasing data says when files that another open tab uses will go.
- A tab that still runs 1.1.0 no longer replaces newer work without a word. Studios keep both projects. Lists and notes name what that tab dropped or brought back, and ask. Vault Studio asks before it deletes entries, and keeps the vault from before under "Earlier vaults" when that tab changed the master password.
- Pictures stay when the browser has to start its graphics process again, for example after the computer slept. A tool that works at that moment no longer gives an empty picture.
- Image Editor: strokes in Safari no longer store the whole picture with every movement, and the picture stays in place after a tap with the Text tool.
- Tables: the whole cell that you reach with Tab or the arrow keys is in view in Safari and Firefox, and long numbers fit into narrow cells.
- Easing Curve Editor: the handles can leave 0 to 1 vertically, as CSS allows, so curves can overshoot. Three presets do that, and the keyboard moves both handles.

### Images and vector drawings

- Vector Studio and the image tools treat the svg element of a file as a web page does. Background, padding, border, round corners, margin, position, transform, clip path, filter, and shadows are in the preview and in the files. Vector Studio names an outline as left out.
- Vector Studio applies style rules about neighboring elements, gradients, and patterns to drawings of every size.
- Drawings look like the original in Safari and Firefox too: blend modes, reused shapes, shadows, photos, drawings inside of drawings, and the clip paths and masks of very large files.
- SVG Optimizer keeps the style rules that Safari reads differently for reused shapes.
- PNG files with a wrong checksum show all of their rows in every browser, and in PDFs, when the pixels are all there.
- Safari on a Mac no longer opens camera files and TIFF files as the small preview that they contain.
- Pictures with fine patterns no longer get false stripes when they are made smaller in Safari.
- Gray pictures no longer get a faint noise when an iPhone or iPad opens them.
- Cut-off GIF, AVIF, and HEIC files open in Safari as far as they go, or get a message. Before, they were black or refused without a reason.
- In Firefox on a screen with a color profile, such as the screen of every Mac, files made from photos, scans, AVIF, and BMP files have the right colors.
- Brackets in lines that mix Hebrew or Arabic with English stand at the right place in pictures made in Safari.

### Films and sound

- Films from the video tools and Video Studio state their colors, so browsers and players show them like the original. Films recorded in Chrome no longer change their brightness and colors when they are converted.
- Pictures, GIFs, WebP files, contact sheets, and stickers made from a film have the colors of the film, and so do joined films. This also counts for films with wide or PAL colors.
- Colored subtitles that are burned into a film have the colors of their file.
- The previews of Video Studio and Trim Video show the same colors as the result in Firefox and Safari too.
- Video Studio shows films whose times do not begin at 0 at the right moment in Safari and Firefox, and says there too where a cut-off film ends.
- A film that the browser cannot open no longer holds up the other files added to Video Studio. On a Mac without AV1, AV1 films are always added, with a note.
- The preview reaches the end of recordings that do not state their length.
- In Firefox on a busy computer, the preview of Video Studio sometimes played a clip from the beginning of its file. It now always begins at the trim start.
- WebM and MKV films no longer freeze the tab in Safari 27. LocalKit shows them with its own controls there.
- In Safari, recordings of the camera, the screen, and the microphone are kept when you press Stop within the first second, and longer ones no longer miss their last second.
- The recorders and Audio Studio say "Recording…" when the browser has begun to record, not before. Firefox can take two seconds until then, and what was said in that time is missing in the recording.
- Films recorded in Safari no longer state a length of 1988 hours now and then. Older recordings with this fault open with the right length in Video Studio and Trim Video.
- Video Studio saves pictures of clips that the browser cannot show, such as HEVC films, and no longer calls a film damaged when the page was busy at the end of a clip.
- Progress no longer says 100% before the work has begun.
- Audio Trimmer, BPM and Key Finder, and Audio Studio say when a sound file is empty. Audio Studio says when the browser finds no sound output. Before, they waited without end.
- The short fades at the edges of trimmed sounds are the same in Firefox as in other browsers.

### PDF and documents

- PDFs show Hebrew, Arabic, Persian, Urdu, and Yiddish with joined letters, vowel marks, and the right order of words, numbers, and brackets. Lines begin at the right side of the page, and the text can be searched and copied. This also counts for form values and text from PDF Studio.
- Letters for which LocalKit has no font, such as Thai, Georgian, Chinese, Japanese, Korean, and emoji, are in PDFs as pictures that can be searched and copied. Only letters that your device lacks as well become ? and are named.
- Hebrew and Arabic paragraphs and tables from Word, OpenDocument, RTF, and PowerPoint files keep the direction that the file states.
- A long form value or typed signature with letter pairs such as AV is no longer cut off at its end when the form is flattened or signed.
- Fixed-width PDF text with Arabic, Hebrew, or Thai lines up, Burmese vowel signs stay with their letters, and PDF to Text reads Adlam in the right order.
- Markdown with pictures of any size in the text, or with paragraphs of millions of characters, is read in the Markdown tools, Text Studio, and all exports. Before, it was refused.
- EPUB Builder no longer guesses the language of a book from pictures written into its text.
- Mermaid Studio names the line of an error as you typed it. A line that holds only spaces no longer breaks treemaps, tree views, and Sankey diagrams.

### Text, data, and personal data

- PII Scanner and Redactor and Text Redactor can also hide every uncertain number that could be a phone number, card, postcode, or ID. The result says how many of them stay readable, and one button hides them.
- PII Scanner and Redactor finds local phone numbers in two groups, such as 171 2431424, when the words around them show what they are. Counts, order numbers, and lists of figures stay readable.
- When the bytes of a text file do not decide its encoding, tools, recipes, and Studios say how they read it and show how it would look otherwise. One press reads it again. Email Viewer and MBOX Viewer do the same for messages that do not name their encoding.
- UTF-16 and UTF-32 text without a mark at its start opens in more cases, also with control characters and in Indian scripts.
- A chosen file that has changed on disk since is refused with its name in every browser, also when a result that holds it is saved. Some tools said "network error" or that the file may be damaged.
- Env Studio and Env Example Generator say when a short line behind a long value can be read in two ways, and a new field sets the reading.
- Working Days Calculator reads ranges in ten more languages. It refuses ranges with words that it does not know in many others, where it counted them as two single days.
- Tables and date tools read dates such as "torsdag den 1. august 2024", and timestamp tools accept a weekday in brackets behind a date in nine more languages.
- Charts no longer cut long names that begin alike to the same words, and never cut a number so that it shows another one. The full names are listed under the chart and in its picture, and appear at the pointer, on a tap, and with the arrow keys.
- Ctrl+Z works in number, date, and time fields after changes by arrow keys, the mouse wheel, or the small buttons.
- A result that you edit keeps its last line break. TOML tools name a day that does not exist in Firefox and Safari too.

### Speed and long texts

- Long YAML, SQL, Markdown, CSS, HTML, GraphQL, and TOML texts no longer block the page while they are read, and Stop ends the work. A text that is nested too deeply gets a message that names the place, where it could end the tab.
- LocalKit's own text searches no longer hang on long runs of the same character, or on quotes, brackets, comments, or tags that are never closed.
- Results of more than a million characters are shown in parts with a Show more button. Copying, files, and the next tool use all of the text.
- Very long lines and words no longer freeze the page. Text Studio turns Wrap off for a word of hundreds of thousands of letters.
- Tables with thousands of equal column names, long captions, long links in PDFs, and long Hebrew and Arabic paragraphs are done in seconds.
- QR Label Sheet shows its progress and can be stopped.

### Safari, Firefox, iPhone, iPad, and Android

- Safari on a Mac compiles no code on pages over plain HTTP from another computer. What needs much calculation there is several times faster now: Encrypt Text takes 6 seconds instead of 24, and Self-Signed Certificate 2 instead of 73. HTTPS removes the limit.
- LocalKit starts again in browsers without Intl.Segmenter, such as Firefox before version 125.
- The picture of a camera or a shared screen no longer stays black in Safari when it begins late. When none comes, OCR Studio says so and ends the sharing.
- iPhones and iPads: the page no longer zooms in when a field gets the focus, films show a picture before they play, PDF Presentation Mode fills the window, and menus and buttons have a text color that is easy to read.
- iPhones and iPads never ask before a page closes, so the page says when it has to stay open because something is not saved yet.
- Phones: a finger scrolls the page beside a shape in Vector Studio and Social Studio, the drawing stays under the finger, and a double tap no longer presses what has moved under it.
- Android: Back closes an open dialog, menu, or navigation before it leaves the tool, and dialogs open without the keyboard over them. The marker on the start page lies behind its word.
- Bubble Level on an iPad no longer takes sideways for forward. Recorders that do not start say why in plain words.
- Safari keeps your place on the page when a part above it fills in later.
- JavaScript Playground runs 1,000 calls inside each other in Safari too.

### Screen readers and keyboard

- After a run, a screen reader hears in a few words what it gave. Before, it read the whole result while that changed, or only "Working…".
- Short messages are read every time, also when the same words come again, when a dialog is open, and right after one has closed.
- A new page gives the focus to its title. The menus of the Studios are real menus, and their entries are read to the end.
- The keyboard keeps its place where buttons switch off or rows go away, for example after deleting a key or opening an earlier project.
- Buttons with the same name in several rows, such as Delete, are read with the name of their row.
- Messages at the bottom of the page stay for their full time when the page is busy.

### For people who run or change LocalKit

- `npm audit` reports no known problem in the packages that LocalKit ships.
- `ENGINE=firefox` and `ENGINE=webkit` run the tool checks and browser checks in those browsers. GitHub Actions runs the browser checks in Chromium, Firefox, and WebKit with every push.
- The report of a failed check says what the page showed.

## 1.2.0 — 2026-12-25

Correctness release. Every tool, Studio, and server function of 1.1.0 was reviewed. The 972 findings of that review are fixed, and so are the faults that turned up while the fixes were tested. Drafts, presets, recipes, vaults, and Studio projects made with 1.1.0 still open.

### Before you update

- While no server password is set, another device needs the one-time setup code from the server log to change server settings. Settings can be changed only from LocalKit's own page.
- Docker keeps settings, password, and certificates in the volume `localkit-data`, so they survive restarts. `LOCALKIT_DATA` names the folder.
- A server setting that cannot be used, or a damaged `localkit-server.json`, stops the start with a message that names it.
- LocalKit no longer stores passwords, keys, recovery phrases, request headers, cURL commands, HAR files, or text to encrypt in drafts, presets, copied links, recipes, or Studio autosaves. Recipes ask for them when they run. The first start removes values that earlier versions stored.
- Your Files keeps the results of runs that someone starts. Tools that update while you type no longer push older files out, and a new setting turns keeping results off.
- Opening a file in Data Studio adds it as new sheets instead of replacing the workbook.
- In Scientific Calculator Pro, `log` is now the logarithm with base 10, as in Math Evaluator. `ln` is the natural one, and `log(8, 2)` takes a base.

### Results of 1.1.0 to make again

- PDFs from Redact PDF, Delete Pages, Extract Pages, Split PDF, and PDF Studio: pages that were taken out can still be in the file when another page links to them. Replace text in PDF Editor only covered the old words.
- Files from Remove PDF Metadata, PDF Metadata Editor, Remove Metadata, and Metadata Scrubber: names of people and companies, content credentials, or small previews can still be in them.
- Pictures with a transparent background from Pixelate and Blur & Redact: hidden text can still be read.
- Text from Text Redactor, PII Scanner and Redactor, and Secret Scanner: names in other spellings, phone numbers, card numbers followed by a date, and private keys can still be in it.
- Passwords of the kind Memorable phrase from Vault Studio are much weaker than shown. Replace them.
- Profile backups list Your Files and Studio projects, but do not hold their files. Export a new one.
- Addresses from IPv6 ULA Generator are not valid, and certificates made with CA certificate switched on cannot sign others.
- Totals and averages from Data Studio, CSV Pivot Table, and Bank Statement Normalizer can be wrong, because blank cells counted as 0 and amounts such as 1,200 or $50 were left out.

### Studios

- Autosave in all Studios keeps the last edit even when the page is reloaded or closed right after it, never mixes two projects, and works in two tabs. Opening a file or starting a new project keeps the one before, and the last five can be opened again.
- All Studios share one way to open files (by content, including SVG, TIFF, HEIC, and ICO), handle keys, and show dialogs. Undo covers every change, one step per action.
- Drawing, cropping, selecting, and placing marks also work with number fields and the keyboard in Image Editor, PDF Studio, and Vector Studio.
- Image Editor has exact moves, working selections for brushes, filters, and adjustments, a real clone stamp and healing brush, rotation of the whole picture, renamed and locked layers, several files at once, and photos up to 52 megapixels in full size.
- Photoshop files open and export with the right layer order, all 27 blend modes, groups, masks, and a finished preview picture. Files that 1.1.0 exported upside down are recognized and put back in order.
- PDF Studio exports look like the page on screen, ink stays sharp, protected files open, any script can be used, and deleted pages are gone from the file. On phones the page list is one row.
- Data Studio has exact formulas, SQL with real numbers and dates, pivot tables, sorting, and charts with scales. It opens tables with hundreds of thousands of rows, reads dates and decimal commas the same way everywhere, and keeps the formulas and number formats of Excel files. Other programs read its exports back the same.
- Video Studio shows the same timeline in preview, export, and saved frames, with the times and frame rate of the files, speeds from 0.1x to 4x, crop, rotation, overlay text, and custom shapes.
- Audio Studio and the Trim Studios export what the preview plays. Changes are heard at once while the mix plays, mono and surround files keep their channels, and long mixes export as MP3.
- Vector Studio opens SVG files as browsers show them and keeps the parts that cannot be edited. The pen draws curves, nodes move precisely, and shapes, text, and anchors can be added, moved, and deleted with a finger or the keyboard.
- Vault Studio: two open tabs keep each other's entries, importing a backup asks first and checks the file, and nothing readable stays on the page after locking. Password strength follows from how a password was made.
- Text Studio has safe undo, keeps the encoding and line endings of a file, searches and counts in all scripts, and opens files with hundreds of thousands of lines. Bold and the list buttons leave code and tables whole. Find, Transform, and Analyze stay in reach on phones.
- In Document Studio and the business tools, line items, discount, tax, and total always add up, dates are local dates, and every change is saved.
- GIF Editor keeps exact colors, transparency, loop count, and timing, and shows the animation beside its Play button on a phone. Social Studio fits headlines, exports without guides, and knows the limits of each platform.

### PDF and documents

- Deleted, redacted, and left-out pages are no longer stored in the new file. Removing metadata clears it in the whole file, and replaced text is taken out of the page.
- Merging, splitting, and reordering keep form fields, bookmarks, page labels, and layers. Stamps, page numbers, and signatures land in the right place on rotated and cropped pages.
- PDFs with editing restrictions open in all tools, and a wrong or missing password gives one clear message. PDFs whose end is missing open with a note. Protect PDF and Change PDF Password ask for a reader password, because the file would open for everybody without one.
- PDF forms take values in any alphabet, and other programs show them too. Pictures of pages show the barcodes of forms, and very large pages open.
- Images to PDF keeps JPEG photos as they are, so the files are much smaller. Pictures with their own color profile keep their colors in created PDFs.
- PDFs from Markdown, HTML, and Word files keep bold, italic, struck-out, raised, and lowered text, whole tables, nested lists, and code, and links can be clicked. They print Latin, Greek, Cyrillic, Vietnamese, and Hindi letters and name characters that no font has. RTF and ODT files keep their text styles and links too. Word to PDF leaves out hidden text and names what the PDF does not show, such as headers, equations, and charts.
- Text of Arabic, Hebrew, and Japanese PDFs comes out in reading order. A PDF whose pages are pictures says so. Comparisons show how much differs and where, down to a single digit.
- RTF, ODT, Word, PowerPoint, Markdown, and EPUB tools read more of a document, such as accents, links, tables, lists, pictures, and chapters.
- LaTeX Editor finds the classes it needs, explains errors in plain words, and never returns an old PDF.

### Images, audio, and video

- Pictures open by their content, whatever their names say. All image tools read TIFF, ICO, HEIC, AVIF, and WebP files correctly, and they name cut-off files and moving pictures that become still ones.
- Tools that remove metadata remove every block that is not needed to show the picture, and keep the rotation of phone photos. EXIF Viewer, Image Metadata, and GPS Map Plot say when damaged metadata could not be read, GPS Map Plot reads the position of photos, and dates are shown as the photo states them.
- Smaller copies keep fine detail in every browser, PNG-8 Quantize keeps every pixel of a picture with few colors, text on a picture is drawn whole, and device mockups draw the device they name. OCR Studio reads the words in tables with lines and gives no words for blank pages.
- Codes from Logo QR Generator and QR Art Generator can be scanned.
- Color Blindness Simulator and Color Vision Comparison use the published matrices.
- Audio and video runs no longer stop after three minutes. They show progress with the time left and have a Stop button.
- Joining, converting, and trimming keep subtitles, cover pictures, chapters with their exact times, tags, and surround sound. WAV files keep 24 and 32 bits. Burned-in subtitles are visible in every script.
- Sound tools say when a recording gets too loud for its format, and sound and video tools say when a file breaks off before its stated end.
- Frames, thumbnails, and GIFs are taken at exactly the requested times, and Crop Video cuts at the exact pixels. A message says that videos in AV1 cannot be decoded here.
- Subtitle tools read old files in the text encoding you choose, and converting keeps positions, fades, karaoke timing, and colors.
- Audio Spectrogram looks at the whole recording, so short sounds in long recordings are visible.

### Data, text, and developer tools

- Whole numbers of any length stay exact in JSON, YAML, TOML, SQL, XML, and binary formats. Comments survive formatting, keys such as 200 or 2024 keep their original order, JSON tools name repeated keys, and YAML tools resolve the merge key `<<`.
- CSV tools read amounts such as 1,200, $50, and (3.50), leave blank cells out instead of counting them as 0, and name cells they cannot read.
- CSV Charts, Sankey Diagram Generator, GeoJSON Studio, GPX Analyzer, and JSON Graph Viewer also save their picture as PNG.
- Parquet, Avro, BSON, CBOR, MessagePack, and SQLite viewers open more files and show every value.
- Text Redactor, PII Scanner and Redactor, and the extract tools find names, card and phone numbers, and addresses in tables, logs, and mixed scripts, and leave dates and order numbers alone. The extract tools say so when they find nothing.
- Metadata Scrubber removes the names of people and companies from every part of Office, OpenDocument, and PDF files, and lists what stays. Secret Scanner hides whole private keys and finds passwords in .env, YAML, and JSON files. Unicode Spoof Checker finds many more look-alike and hidden characters and leaves words with accents or Japanese text alone.
- Password Strength Analyser recognizes words, names, dates, and patterns that are easy to guess.
- Word counts, readability, title case, slugs, and character limits are right for Chinese, Japanese, Thai, Hindi, abbreviations, and emoji.
- Recipe Scaler leaves pans such as 9 x 13, times, and temperatures as they are and names them.
- Docker, Compose, cURL, SSH, systemd, DNS, Nginx, and .env tools read and quote commands the way a shell does, and name what they could not convert. Systemd Unit Generator, Alert Rules Validator, and Dockerfile Linter name values that systemd, Prometheus, and Docker refuse.
- WireGuard Generator gives the server an address in the network of its peer and offers both config files. The rules that UFW Builder advises keep the port, protocol, and action that were typed.
- Request generators name a header line that has no colon instead of leaving it out. OpenAPI Explorer writes required parameters and the document's own examples into cURL commands and Postman collections.
- Hash Identifier, HAR Viewer, Patch Applier, Regex Explainer, GitHub URL Parser, Dig Output Parser, and Network Scan Parser read more kinds of input. MIME Type Lookup, HTTP Headers Reference, Common Ports Reference, and Git Command Reference have many more entries.
- Certificate tools read PEM and DER in all common key types, and recovery phrases are checked before use.
- Playgrounds run real scripts, promises, and queries in a separate frame without access to LocalKit or the network. Flexbox Playground and Grid Playground copy their CSS.
- Contrast ratios are rounded down, so 4.4975 is no longer shown as 4.50 next to "Fail".
- Archives, mail, disc images, and DICOM pictures open completely, with long names, subfolders, large files, and attachments. When a file is damaged or cut off, the complete parts are offered and the damaged one is named. Files in a ZIP keep their dates.
- All calculators for typed expressions give the same results, read signs such as ×, ², and √, and name the place of a mistake. Others keep amounts such as 1,234.50 whole and name the field that must not be 0.
- Barcode Generator, Contact QR Code, and IBAN Validator follow their standards. Letters such as ü are read as typed, names are saved in two parts, and all countries of the IBAN registry are known.
- Calendar files, timers, trackers, games, and music widgets give exact results and keep their data when they are open in two tabs. Timers go on while another page is open. Date Extractor and the calendar export read 24.12.2026 and month names in ten languages, and Diff Checker and Text Diff copy their result with + and - in front of the lines.
- Timestamp Converter reads 5.12.2026 as 5 December in every browser, no longer as 12 May. World Clock and the other tools for time zones show present names such as Asia/Kolkata and Europe/Kyiv.
- Text and table tools refuse a picture or another file that is not text. Before, they showed it as rows of odd letters. A text that is too long for the browser gets a message in plain words.

### App, offline use, and server

- A first visit loads about 690 KB instead of about 970 KB, and later visits download nothing again. The server sends text files and engines compressed.
- On localhost and HTTPS all tools work offline after the first visit, and LocalKit can be installed as an app and opens files from the system.
- Chained tools, recipes, and folder watches use the chosen files and settings, go on while other pages are open, and stop at once. Closing a tool in the middle of a chain keeps the ones behind it, and Copy link copies the whole chain. Tools that unpack files hand the text of the files to the next tool.
- Own recipes can be changed, their results can be copied and downloaded, and the results of a batch are named after their files. LocalKit asks before it replaces or deletes presets, collections, services, and recipes.
- Profile backups include stored files up to 50 MB, and an import counts in every open tab. LocalKit says when browser storage is full instead of reporting a change as saved.
- Every page fits on phones down to 320 pixels, works with the keyboard and screen readers, and prints completely. On a phone the page moves to the result of a run. Settings can switch single-letter shortcuts off.
- Search finds a tool by what you want to do, such as "open rar file", "blur faces", or "mp4 to mp3", by its former name, and with small typing mistakes, and puts the best match first. Tools do what their names say, and a few got clearer names. The two bookmark splitters are one tool. Old links, favorites, and recipes lead to it.
- Dropped and chosen files open a tool that can read them, watched folders process every new file, and saving to a folder never overwrites one. Chosen files can be moved up and down before a merge, and more can be added. Your Files offers the same tools for a file as the home page.
- Typing or picking in a field also sets the choice that belongs to it. Hebrew and Arabic text runs from the right in fields and results.
- PDF tools and Vector Studio also work in browsers from early 2024, such as Firefox 121.
- LocalKit starts in browsers that block site data.
- When a part of LocalKit cannot be loaded, because the server stopped or the device left the network, the tool says so and can be run again. Before, most tools kept waiting.
- Broken addresses, canceled downloads, and malformed settings no longer end the server process. After an update, open tabs can still load the files of the earlier release for a day.
- The update check on the Server page reaches GitHub. In 1.1.0 the page's own policy blocked the request, so 1.1.0 does not announce this release.
- The build shows the progress while it downloads the TeX engine, and replaces a connection that crawls. After an interruption the next build goes on where the download stopped. Before, it began again.

### For contributors

- `npm run verify` compares every tool with an exact expected result, and `npm run verify:checks` repeats the browser checks for all fixed findings. Both take `--part 2/4` to run a part of the tests.
- GitHub Actions run the unit tests, the build, every tool, all browser checks, and the Docker images for every push.

## 1.1.0 — 2026-12-11

Competitor-parity release, measured against IT-Tools, DevToys, CyberChef, Stirling-PDF, iLovePDF, and Photopea.

- 50 new tools (904 total): ASCII banners, crontab and meta-tag generators, IBAN validation, IPv4 range expansion, device info, ETA calculator, math evaluator, safelink decoder, XML/TOML/YAML converters, list tools, numeronyms, string obfuscation and escaping, char codes, quoted-printable, hex dump viewer, mnemonic and token generators, password strength, the classical ciphers (Caesar, Atbash, Vigenère, Beaufort, Affine, Playfair, A1Z26), RC4, repeating-key XOR, legacy hashes (FNV, DJB2, Jenkins, MurmurHash3), and full AES modes (CBC, GCM, CTR, key wrap) via WebCrypto.
- Stirling-PDF parity: attach files to PDFs, scale page content, split PDFs by bookmark, validate PDFs, and adjust page colors (grayscale, invert, black-and-white).
- Recipe pipelines (new Recipes page): chain any runnable tools headlessly with per-step values, saved recipes, built-in PDF presets, input auto-detection, and batch mode that runs per file and packs results into a ZIP. Legacy two-step pipelines and folder-watch recipes keep working.
- Clipboard smart detection: pasting JSON, JWTs, URLs, CSV, math, and more into a tool suggests the matching tools; pasting outside a field routes straight to the best tool.
- Image Editor reads and writes Photoshop PSD files with layers. Opacity, visibility, offsets, and the most common blend modes are kept; groups are flattened, and text and shapes become pixels. Other blend modes and the settings of groups are lost.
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
