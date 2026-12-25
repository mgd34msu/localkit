// The search with the real tool list: what stands first, filters, unfinished words, speed, and the words in search-words.json.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createToolSearch, useSearchWords } from '../../src/shared/search.js';
import { processorTime } from './processor-time.mjs';

const source = new URL('../../src/', import.meta.url);
const read = (path) => readFileSync(new URL(path, source), 'utf8');
// Node cannot import JSON the way Vite does, so the lists are put into the text of catalog.js.
const listed = read('catalog.js').replace(/^import (\w+) from '\.\/([^']+\.json)';$/gm, (_, name, file) => `const ${name} = ${read(file)};`);
const { aliases, groups, referenceEntries } = await import('data:text/javascript,' + encodeURIComponent(listed));
const definitions = {};
for (const file of readdirSync(new URL('tools/', source))) {
  if (file.endsWith('.js') && !file.endsWith('-worker.js') && file !== 'schema.js') Object.assign(definitions, (await import(new URL('tools/' + file, source))).tools);
}
const catalog = [...new Map(referenceEntries.filter(([id]) => definitions[id]).map(([id, name, group]) => [id, { id, name, group, ...definitions[id] }])).values()];
const words = JSON.parse(read('search-words.json'));
useSearchWords(words);
const options = { groupName: (id) => groups[id]?.name || '', opens: aliases };
const find = createToolSearch(catalog, options);
const ids = (query, how) => (find(query, how) || []).map((tool) => tool.id);
// All searches whose first result is not the wanted one, so that a changed rule shows everything it makes worse at once.
const wrongFirst = (searches) => searches.filter(([query, wanted]) => !wanted.includes(ids(query)[0])).map(([query, wanted]) => `${query}: ${ids(query)[0]} instead of ${wanted.join(' or ')}`);

// Everyday searches by the tool that has to come first.
const FIRST = `
  # business
  address-labels: address labels | shipping labels
  bank-statement-normalizer: bank csv
  break-even-calculator: break even point | break even
  budget-tracker: budget | track spending | monthly budget
  cpc-calculator: cost per click
  expense-report: expense report
  freelance-rate-calculator: hourly rate freelancer
  invoice-generator: invoice | invoice templates | create invoice | invoice maker
  invoice-hours: timesheet | invoice for hours worked
  late-fee-calculator: late payment interest
  packing-slip: delivery note
  profit-margin: profit margin | profit
  purchase-order: purchase order
  quote-generator: price quote | quote for customer
  receipt-generator: make a receipt | receipt
  salary-calculator: hourly wage to salary | hourly wage to yearly
  # data
  csv-chart: csv chart | make a chart
  csv-cleaner: csv remove duplicates
  csv-duplicates: remove duplicate rows
  csv-join: merge csv files
  csv-pivot: pivot table
  csv-studio: open csv file | csv viewer
  csv-to-json: csv to json converter | csv to json
  csv-transpose: transpose table | swap rows and columns
  geojson-studio: geojson map
  gpx-analyzer: gpx elevation | gps track
  ini-converter: ini file
  json-diff: compare json | compare two json
  json-formatter: pretty print json | online json formatter | json pretty print
  json-schema: json schema generator | json schema | json schema validator
  json-to-csv: json to csv
  json-to-xml: json to xml
  json-validator: validate json | verify json
  json-viewer: json tree | open json | view json | json viewer | online json viewer | json file viewer
  parquet-viewer: parquet viewer | parquet file
  spreadsheet-studio: excel to csv | open excel file | spreadsheet | open xlsx
  sqlite-viewer: view sqlite database | open sqlite | sqlite browser
  standard-deviation: standard deviation
  toml-converter: toml to json | json to toml
  tsv-to-csv: tsv to csv
  xml-to-json: xml to json
  yaml-to-toml: yaml to toml
  # design
  border-radius: border radius | rounded corners css
  color-tools: color picker | hex to rgb | rgb to hex | hsl converter
  contrast-checker: wcag contrast | is my text readable on this background
  css-shadow: box shadow | box shadow css
  easing-editor: bezier curve
  flexbox-playground: flexbox generator | flexbox
  font-inspector: font viewer | ttf to woff2 | font to woff2 | otf to ttf | open ttf | font preview
  font-pairing: font pairs
  glassmorphism-generator: glass effect css
  golden-ratio: golden ratio
  gradient-generator: css gradient
  grid-calculator: 8px | px grid | 8px grid calculator
  grid-playground: css grid
  keyframes-generator: css loader animation | css animation
  mermaid-studio: mermaid flowchart | flowchart | org chart | organization chart | organisation chart
  palette-generator: color palette generator | color scheme generator
  pattern-generator: seamless pattern
  svg-optimizer: svg optimizer | shrink svg
  svg-to-png: svg to png
  svg-tools: open svg
  # developer
  base64: base64 encode | files to base64
  base64-decode: base64 decode | decode base64
  basic-auth-header: authorization | authorisation | authorization token | bearer authorization
  binary-converter: text to binary | binary to text
  browser-info: what browser do i have
  chmod-calculator: chmod 755 | unix permissions
  code-to-image: code to picture | code to image | code screenshot
  conventional-commit: commit message
  cron-helper: what does this cron mean | explain cron
  crontab-generator: cron job generator | crontab | cron schedule
  css-minifier: minify css
  csv-to-sql: csv to sql insert | csv to sql
  curl-converter: curl to javascript | curl to fetch
  diff-checker: compare code
  docker-compose-converter: docker run to compose | docker compose from docker run
  git-commands: git cheat sheet | undo last commit
  gitignore-generator: gitignore for node | gitignore
  graphql-formatter: graphql
  har-viewer: open har file | har file viewer | har viewer
  hash-generator: md5 hash | sha 256 | sha256 | sha-256 | sha256 hash | sha 1 | sha1 | md 5 | sha 3 | sha 384 | sha256 generator
  hex-decoder: hex to text
  hex-encoder: text to hex
  hmac-signer: hmac
  html-entities: html encode
  html-formatter: beautify html
  http-client: api client
  http-status: http status 404 | status code 404
  ip-converter: ip converter
  javascript-playground: minify javascript
  json-flatten: flatten nested json
  json-minifier: minify json
  json-to-typescript: json to typescript | convert json to typescript types
  jwt-decoder: jwt decode | decode jwt
  keyboard-tester: keycode tester | test my keyboard
  mime-lookup: mime type of pdf
  mock-data-generator: fake data generator
  morse-code: text to morse code | text to morse | morse to text | morse
  openapi-explorer: swagger viewer
  regex-explainer: explain regex
  regex-tester: regex tester | test regex
  semver-calculator: semantic version compare
  semver-parser: semantic version
  sql-formatter: format sql
  sql-playground: run sql on csv file | query csv with sql
  subnet-calculator: subnet calculator | cidr | subnet mask
  timestamp-converter: unix to date
  url-cleaner: remove tracking from link
  url-decoder: decode url
  url-encoder: url encode | encode url
  uuid-generator: uuid v4 | generate guid | uuid maker | make uuid
  xml-formatter: format xml | xml viewer
  yaml-formatter: yaml validator
  yaml-json: yaml to json | json to yaml
  # files
  7z-browser: open rar | extract 7z | open rar file | open 7z file | rar | 7z | rar extractor | extract rar | unrar | open rar archive | 7zip | open 7zip | 7z extractor
  archive-converter: zip to tar | tar to zip | 7z to zip | rar to zip | gz to zip
  base64-file-converter: file to base64 | convert file to base64 | base64 to file | base64 file | base64 to image
  batch-rename: rename many files
  cbz-reader: comic reader | comic book reader
  decompress-tool: open gz | open gz file
  dicom-viewer: x ray viewer | dicom viewer | x-ray image
  duplicate-files: find duplicate files
  eml-viewer: open eml | open email file
  empty-folders: find empty folder
  encoding-converter: convert text file to utf-8 | utf-8 converter
  file-compare: compare files | file compare
  file-inspector: file inspector
  file-type-detector: what type of file is this | what file is this
  filename-sanitizer: clean file names
  folder-compare: compare two folders
  folder-size-report: biggest files in folder | biggest files
  hex-viewer: hex viewer
  iso-browser: open iso file | iso opener | open iso | iso file
  line-ending-converter: crlf to lf | line endings
  mojibake-fixer: fix weird characters | garbled text
  sums-verifier: verify checksum | verify file checksum | verify download checksum
  tar-browser: tar.gz extract | open tar | tar viewer | tar.gz extractor | extract tar.gz
  torrent-viewer: torrent file | open torrent | torrent
  zip-browser: open archive
  zip-create: create zip | make zip file | convert files to zip | folder to zip
  zip-doctor: corrupted zip | broken zip
  zip-tool: unzip file | extract zip | unzip
  # homelab
  battery-runtime-calculator: battery life
  common-ports-reference: port 443 | open ports list | rdp port | mqtt port | port 3389
  compose-generator: docker compose generator
  dig-parser: dns records
  dockerfile-generator: dockerfile
  dockerfile-linter: dockerfile check
  env-studio: env file
  github-actions-generator: github actions
  hosts-file-editor: hosts file
  mac-address-generator: mac address | mac address generator
  mail-auth-records: spf record
  network-scan-parser: nmap output
  prometheus-config-generator: prometheus
  proxy-config-checker: nginx config
  raid-calculator: raid | raid 5 capacity
  rsync-builder: rsync command | backup with rsync
  ssh-config-resolver: ssh config
  systemd-unit-generator: systemd service
  ufw-builder: firewall rules
  ups-runtime-calculator: ups runtime | ups battery time
  url-status-batch: is my website up
  wake-on-lan-builder: wake on lan | wake up my pc over network
  wireguard-generator: wireguard config
  # images
  add-text-to-image: add text on picture | text to image | image text | add text to jpg | add text to png | write on photo
  app-icon-generator: icon maker | make icon | icons | app icon
  avif-to-jpg: avif to jpg
  batch-resize: resize pictures in bulk
  batch-rotate: turn photo sideways
  blur-image: blur image
  bmp-to-png: bmp to png
  circle-crop: make logo round
  color-extractor: colors from a photo
  favicon-generator: favicon | create favicon | favicon maker
  gif-maker: gif maker | how to make gif | create gif | gif creator | animation maker
  gif-to-png: gif to png
  gps-map-plot: where was this photo taken | map with my photos
  ico-extractor: ico to png | icon to png
  id-photo-sheet: passport photo
  image-border: photo with white border | frame | photo frames | add frame
  image-combine: collage | collage maker | make collage
  image-compare: compare two images
  image-compress: make picture file size smaller | make image smaller | make photo smaller | make file smaller | reduce photo | how to compress jpg | make image size smaller | smaller image size | reduce photo size | reduce picture file size | reduce file size | compress photo size | compress photos for email
  image-convert: heic converter | iphone photos to jpg | convert bmp | heic to jpg | convert heic | image converter | svg to jpg | gif to webp | jpg converter | online image converter | free image converter online | photo converter | gif to jpg | heic to webp | heic to png
  image-crop: crop a photo | crop photo
  image-dimensions: picture size in pixels
  image-flip: mirror image
  image-histogram: image histogram
  image-palette: dominant colors of an image
  image-pixelate: censor face
  image-redact: hide license plate | blur faces | face blur
  image-rotate: rotate | turn photo 90 degrees
  image-split: split image into tiles
  image-to-ascii: ascii art from image | image to ascii | picture to ascii
  image-to-base64: image to base64
  image-to-ico: ico file | image to icon | jpg to icon | image to icons
  image-transform: flip and crop | rotate flip crop | crop and flip | rotate, flip & crop (batch)
  image-viewer: image viewer
  jpg-to-png: jpg to png
  meme-generator: meme creator | meme maker | make a meme
  ocr-studio: image to text | ocr scanned pdf | images to text | text from image | read text in a screenshot
  phone-mockup: iphone mockup
  photo-editor: photo editor
  photo-to-sketch: pencil drawing from photo | photo to sketch
  png-to-ico: png to icon | png to icons
  png-to-jpg: png to jpeg | png to jpg | convert to jpg | png 2 jpg | png to jpg converter | convert png to jpg
  png-to-webp: png to webp
  psd-to-png: psd to png
  remove-background: make background transparent | remove background from photo | remove background from image | transparent background
  remove-metadata: remove gps from photo
  remove-white-background: remove background from logo
  scan-corrector: straighten scanned document
  screenshot-stitch-vertical: stitch screenshots | stitch screenshots together
  sepia-filter: sepia
  sharpen-image: sharpen a blurry picture
  sprite-sheet: sprite sheet
  threshold-image: black and white photo | photo black and white
  tiff-converter: convert tiff | tiff to jpg | jpg to tiff | tiff to png | png to tiff
  webp-to-jpg: webp to jpeg | webp to jpg
  webp-to-png: webp to png
  # media
  audio-converter: wav to mp3 | mp3 to wav | convert to mp3 | wav to flac | flac to mp3 | m4a to mp3 | ogg to mp3 | wav to mp3 converter | mp3 converter | audio converter online | mp 3 | mp3 to flac | opus to mp3 | wav to ogg
  audio-fade: fade out music
  audio-joiner: merge audio files | join two songs
  audio-speed: speed up audio
  audio-tempo: slow down song without changing pitch
  audio-trim-widget: how to trim mp3 | cut a song
  audio-trimmer: cut mp3 | mp3 cutter
  audio-volume: make audio louder | make song louder
  chapter-editor: add chapters to mp4
  deshake: stabilize video | shaky video
  extract-audio: extract audio from video | mp4 to mp3 | mp4 to m4a | video to mp3 | video to audio | mp4 2 mp3 | mp4 to wav | converter mp4 to mp3 | mp4 to mp3 converter | mp4 to mp3 online | mp4 to mp3 free | convert mp4 file to mp3 | mp4 file to mp3 file | mp 4 to mp 3 | video to wav | extract audio | audio from video | mp3 from video | music from youtube video file
  gif-frames: gif to frames | gif to images | gif frames | extract frames
  gif-maker-media: png to gif | images to gif | jpg to gif | animated gif from photos
  metronome: metronome
  mute-video: remove sound from video | video without audio
  noise-generator: white noise
  noise-mixer: rain sounds
  reverse-audio: play backwards
  ringtone-maker: ringtone | make ringtone
  screen-recorder: record screen | record my screen
  stereo-to-mono: stereo to mono
  sticker-maker: sticker maker | whatsapp sticker
  subtitle-burner: burn subtitles | burn subtitles into video
  subtitle-muxer: add subtitles to a video | add subtitles to mp4 | add subtitles to video
  subtitle-studio: srt to vtt | vtt to srt | edit subtitles
  timelapse: photo slideshow video | images to video | photos to video | image to video | time lapse from photos
  tone-generator: tuning fork | hearing test
  video-compress: compress video | make video smaller | compress video for whatsapp
  video-converter: convert video to mp4 | mov to mp4 | mov | .mov | convert to mp4 | mkv to mp4 | mp4 to webm | avi to mp4 | video converter | video converter online free | free video converter | converter mp4 | mp 4 | webm to mp4
  video-crop: crop video to vertical
  video-frames: video to jpg | mp4 to jpg | mp4 to frames | video to images | video to frames | frames from video | screenshot from video | split video into pictures | frames | convert frames | frames converter
  video-inspector: video metadata
  video-joiner: merge videos
  video-rotate: rotate video | turn video upright
  video-speed: slow down video | speed up video
  video-to-gif: video to gif | mp4 to gif | mov to gif | mkv to gif | webm to gif | gif from video
  video-to-webp: mp4 to webp
  video-trim-widget: cut video
  video-trim: trim a video
  vocal-remover: remove vocals | karaoke
  voice-recorder: record voice | voice recorder | record my voice | test microphone
  webcam-photo: take a selfie
  # pdf
  docx-to-pdf: word to pdf | words to pdf | docx to pdf | pdf from word | word document to pdf
  epub-builder: create epub
  epub-reader: read ebook | how to open epub | open epub | epub reader | ebook to read
  html-to-pdf: html to pdf
  images-to-pdf: photo to pdf | convert to pdf | svg to pdf | png to pdf | jpg to pdf | images to pdf | heic to pdf | gif to pdf | pdf from images | jpg into pdf
  markdown-to-pdf: markdown to pdf | md to pdf
  pdf-attach-files: attach files to pdf
  pdf-bates: bates stamp
  pdf-booklet: booklet
  pdf-change-password: password on pdf
  pdf-compare: compare two pdf files
  pdf-compress: compress a pdf file | make pdf smaller | make smaller pdf | reduce size of pdf | pdf size reducer | make my pdf smaller
  pdf-crop: crop pdf margins | trim pdf margins
  pdf-delete-blank: remove blank pages from pdf | pdf blank pages remove
  pdf-delete-pages: delete a page from pdf | remove pages by range | delete pages from pdf | take pages out of a pdf
  pdf-editor: edit pdf text
  pdf-extract: extract pages from pdf | extract pages
  pdf-form-filler: fill out pdf form | fill in a pdf form
  pdf-images: extract images from a pdf
  pdf-inspector: pdf author | who wrote this pdf
  pdf-merge: join pdf files | combine two pdfs | how to merge pdf | free pdf merge tool | merge pdf online free
  pdf-n-up: two pages per sheet | print two pages on one sheet
  pdf-page-numbers: page numbers pdf | add page numbers to pdf | number the pages
  pdf-protect: password protect pdf | encrypt pdf
  pdf-redact: black out text in pdf
  pdf-reorder: reorder pages
  pdf-resize: resize pdf to a4
  pdf-rotate: rotate pdf page | how to rotate pdf | turn pdf page sideways
  pdf-sign: sign a pdf | sign a document
  pdf-split: split a pdf | split pdf every 10 pages
  pdf-split-bookmarks: pdf bookmarks
  pdf-studio: edit pdf
  pdf-to-html: pdf to html
  pdf-to-images: pdf to images | image from pdf | images from pdf
  pdf-to-jpg: pdf to jpg
  pdf-to-png: pdf to png
  pdf-to-text: pdf to text | extract text from pdf | text from pdf
  pdf-unlock: remove pdf password | remove password from pdf
  pdf-viewer: open pdf | pdf viewer | view pdf
  pdf-watermark: pdf watermark | add watermark to jpg | add watermark to pdf | pdf draft stamp
  pptx-to-pdf: powerpoint to pdf | pptx to pdf
  rtf-converter: rtf to text
  text-to-pdf: txt to pdf
  # security
  aes-cipher: aes encryption
  bip39-generator: seed phrase generator
  breach-corpus-checker: leaked password check | have i been pwned
  caesar-cipher: caesar cipher | caesar
  cert-expiry-report: ssl certificate expiry
  cert-inspector: ssl certificate checker | verify certificate
  decrypt-file: decrypt file
  decrypt-text: decrypt message
  encrypt-file: encrypt a file | file encryption
  encrypt-text: encrypt message
  exif-viewer: view exif
  file-hash: file checksum | verify md5 | sha 256 file | md5 file | verify sha1 | sha 256 checksum | sha256 checksum | sha256 verify | verify sha 256 | md5 checksum | md 5 checksum
  jwt-inspect: verify signature | verify jwt
  openpgp-tool: pgp
  passphrase-generator: passphrase
  password-generator: strong password | create password | password maker | password generator online
  password-strength: password strength | how safe is my password
  pii-scanner: find personal data in text
  pin-generator: pin code | random pin
  rsa-key-generator: rsa key pair
  secret-scanner: scan for secrets | check for leaked secrets in code
  secure-notes: private notes
  self-signed-certificate: self signed certificate | self signed certificate generator | create ssl certificate
  shamir-secret-sharing: split secret
  ssh-key-generator: generate ssh key | key generator | ssh key generator | ssh key
  steganography-tool: hide message in image | hide message in picture
  token-generator: api key generator
  totp-generator: 2fa code | 2fa
  # social
  content-calendar: posting schedule
  instagram-story-image: instagram story
  line-break-formatter: bio with line breaks
  link-in-bio-generator: link in bio
  linkedin-banner-image: linkedin banner
  og-image-maker: og image
  profile-picture-maker: round avatar | profile picture
  social-character-counter: tweet length
  thread-splitter: split tweet | twitter thread
  x-header-image: twitter header
  youtube-thumbnail-image: youtube thumbnail
  # studios
  audio-suite: audio editor
  data-suite: csv to excel | csv to excel converter | excel to json
  gif-editor: edit gif | convert to gif
  image-editor: image editor | photoshop alternative
  text-suite: text editor
  vault-suite: password manager
  vector-suite: vector drawing
  video-suite: video editor
  # text
  bold-text-generator: bold text | bold text for instagram
  braille-translator: braille
  case-converter: uppercase to lowercase
  character-counter: count characters | count letters
  extract-emails: extract emails from text | emails from text | extract emails
  extract-hashtags: hashtags
  extract-phone-numbers: extract phone numbers
  fancy-text-generator: fancy fonts | fancy letters
  find-replace: find and replace
  html-to-markdown: html to markdown
  invisible-char-inspector: invisible characters | hidden characters
  latex-editor: latex to pdf
  line-counter: count lines
  line-numbers: number lines
  lorem-ipsum: lorem ipsum | lorem ipsum generator | dummy text
  markdown-editor: md
  markdown-link-extractor: extract links
  markdown-preview: md viewer | markdown preview
  markdown-table-generator: markdown table | csv to markdown
  markdown-to-docx: markdown to docx | markdown to word
  markdown-to-html: markdown to html | md to html
  nato-phonetic: nato alphabet
  read-aloud: text to speech | read this to me | speech to text
  readability-scorer: reading level | is this easy to read
  reading-time: reading time | how long to read
  recipe-scaler: scale recipe
  remove-duplicate-lines: remove duplicate lines
  remove-empty-lines: remove line breaks
  reverse-lines: reverse text
  shuffle-lines: shuffle list | random order
  slug-generator: text to slug | url slug
  smart-quotes: curly quotes
  snake-case: snake case
  sort-lines: sort lines alphabetically | sort list alphabetically
  strip-html-tags: strip html | html to text
  text-diff: diff two texts | compare two texts
  text-summarizer: summarize text | summarize article
  title-case: capitalize every word | capitalize each word
  uppercase: uppercase
  upside-down-text: upside down text
  word-counter: word count | count words
  # utilities
  add-days: add 30 days to date
  age-calculator: age calculator | how old am i
  area-converter: square feet to square meters | square meter | square meters to square feet
  aspect-ratio: 16:9
  average-calculator: median | average of numbers
  bandwidth-calculator: download time calculator
  barcode-generator: barcode generator | barcode maker | barcode
  barcode-scanner: barcode scanner | scan barcode | barcode reader
  bmi-calculator: bmi | body mass index
  bpm-key-finder: bpm | bpm of a song
  bubble-level: spirit level | level
  bytes-converter: mb to gb | gb to mb
  calorie-calculator: calorie needs
  chord-library: guitar chords
  compound-interest: compound interest
  cooking-converter: cups to grams
  date-difference: days between two dates
  days-until: how many days until christmas | days till christmas
  dice-roller: flip a coin | roll dice | dice
  discount-calculator: percent off
  dpi-calculator: convert dpi | dpi
  ean-barcode: isbn barcode
  electricity-cost-calculator: electricity bill
  emoji-picker: emoji | smiley | remove emojis
  exponent-calculator: square root
  factorial-calculator: factorial
  flashcards: flash cards | memory cards
  fraction-calculator: fractions
  fuel-cost-calculator: fuel cost
  game-2048: 2048
  gcd-lcm: greatest common divisor
  habit-tracker: habit tracker | habit
  iban-validator: check iban
  ics-generator: calendar event | calendar invite
  ics-parser: open ics file | open ics | ics viewer
  kanban-board: to do list | todo | todo app | to do | task list | task | to-do | to-do app | to-do list | todolist | to do list maker | to do maker
  length-converter: cm to inches | cm to inch | cm to feet | km to miles | m to ft | ft to m | m to cm | meters to feet | yards to meters | inch to mm | feet to inches | mile to km | inches to cm
  loan-calculator: car loan calculator | car loan
  logo-qr-generator: qr code with logo
  m3u-player: play playlist
  meeting-window-finder: meeting across time zones
  minesweeper: minesweeper
  mortgage-calculator: mortgage payment | monthly mortgage payment
  number-base-converter: binary to decimal | decimal to binary | number converter | base converter | hex to decimal
  number-to-words: number to words | numbers to words
  pace-calculator: marathon pace
  percentage-calculator: percentage calculator | percentage of a number
  percentage-change: percent increase | raise in percent
  piano-keyboard: piano
  pomodoro-timer: pomodoro | work timer 25 minutes
  prime-checker: prime number
  qr-generator: qr code | create qr code | qr maker | qr code maker | qr code generator online | url to qr | convert to qr code
  qr-scanner: scan qr code | qr scanner | qr code scanner | read qr code | qr reader | qr code reader
  quadratic-solver: solve equation
  random-number: random number | random number generator | random number between 1 and 100
  random-picker: pick a random name
  roman-numerals: roman numerals | roman to decimal | roman number
  scratchpad: sticky notes
  serial-console: arduino serial
  shoe-size-converter: shoe size | shoe size converter | eu to us shoe size
  sleep-calculator: sleep cycle | bedtime
  snake-game: snake
  speed-converter: km/h to mph | mph to kmh
  split-bill: split the bill | split restaurant bill
  stopwatch: stopwatch | stopwatch app | stop watch
  subscriptions-tracker: subscriptions
  temperature-converter: celsius to fahrenheit | fahrenheit to celsius
  timer: egg timer
  timezone-converter: time zones | timezone converter | time zone converter
  tip-calculator: tip calculator | tip 20 percent
  typing-test: typing speed | learn typing
  unit-converter: unit converter app | conversion table
  unix-timestamp: unix timestamp to date | timestamp to date | date to timestamp | epoch converter
  vat-calculator: vat | sales tax
  vcard-qr: contact qr
  volume-converter: liters to gallons
  week-number: what week is it
  weight-converter: kg to pounds | kg to lb | lb to kg | kg to lbs
  whiteboard: whiteboard | draw
  wifi-qr: wifi qr code | wifi qr
  working-days: business days
  world-clock: current time in tokyo | time in tokyo`;
const searches = FIRST.split('\n').filter((line) => line.includes(': ')).flatMap((line) => {
  const [id, list] = line.trim().split(/: (.*)/);
  return list.split(' | ').map((query) => [query, [id]]);
});

// Searches with several good answers. What stands after the slash has to be among the first five.
const ONE_OF = `
  file name: filename-sanitizer
  file names: filename-sanitizer,batch-rename
  file browser: zip-browser,iso-browser
  unzip: zip-tool,zip-browser
  unzip files: zip-tool,zip-browser
  unzip file: zip-tool,zip-browser
  unzip a file: zip-tool,zip-browser
  open zip file: zip-tool,zip-browser
  image to jpg: image-convert,png-to-jpg,webp-to-jpg,batch-convert
  image to jpg converter: image-convert,png-to-jpg,webp-to-jpg,batch-convert
  images to jpg converter: image-convert,png-to-jpg,webp-to-jpg,batch-convert
  png to jpg: png-to-jpg
  png to jpg converter: png-to-jpg
  zip to tar: archive-converter
  convert zip to tar: archive-converter
  tar to zip: archive-converter
  webp to gif: gif-maker,gif-maker-media
  png to gif: gif-maker,gif-maker-media
  create table: csv-to-ddl,markdown-table-generator,ascii-table / csv-to-ddl
  open graph: og-image-maker / meta-tag-generator
  verify signature: jwt-decoder,jwt-inspect
  convert to pdf: images-to-pdf,text-to-pdf,markdown-to-pdf,docx-to-pdf,html-to-pdf
  convert files to pdf: images-to-pdf,text-to-pdf,markdown-to-pdf,docx-to-pdf,html-to-pdf
  extract text from image: ocr-studio
  text from image: ocr-studio
  read text from image: ocr-studio
  image to text: ocr-studio
  ebook reader: epub-reader
  ebook: epub-reader
  graph maker: csv-chart,og-image-maker,dot-diagram,mermaid-studio
  image viewer: image-viewer
  view image: image-viewer
  merge pdf: pdf-merge
  combine pdf files: pdf-merge
  split pdf: pdf-split,pdf-split-bookmarks
  compress pdf: pdf-compress
  compress image: image-compress
  resize image: image-resize
  qr code: qr-generator
  qr code generator: qr-generator
  password generator: password-generator
  word count: word-counter
  json formatter: json-formatter
  format json: json-formatter
  video to mp3: extract-audio
  video to gif: video-to-gif
  mp4 to gif: video-to-gif
  heic to jpg: image-convert
  base64: base64
  hash file: file-hash,hash-generator`;

test('everyday searches from all categories put the tool that is meant first', () => {
  assert.ok(searches.length > 600);
  assert.equal(new Set(searches.map(([, [id]]) => catalog.find((tool) => tool.id === id).group)).size, Object.keys(Object.groupBy(catalog, (tool) => tool.group)).length);
  assert.deepEqual(wrongFirst(searches), []);
});

test('the searches in which pressing Enter at once matters most open a tool that fits', () => {
  const rows = ONE_OF.trim().split('\n').map((line) => {
    const [query, wanted] = line.trim().split(': '), [first, five] = wanted.split(' / ');
    return [query, first.split(','), five];
  });
  assert.equal(rows.length, 50);
  assert.deepEqual(wrongFirst(rows), []);
  for (const [query, , five] of rows) if (five) assert.ok(ids(query).slice(0, 5).includes(five), query);
});

test('"x to y" puts tools first that turn x into y, and never one that turns y into something else', () => {
  const jpg = ['png-to-jpg', 'webp-to-jpg', 'avif-to-jpg', 'image-convert', 'batch-convert'], both = ['image-convert', 'batch-convert'];
  const makers = { jpg, jpeg: jpg, webp: ['jpg-to-webp', 'png-to-webp', 'image-optimizer', ...both], avif: both, png: both };
  const rows = [];
  for (const [to, wanted] of Object.entries(makers)) for (const from of ['image', 'picture', 'photos', 'heic', 'gif', 'svg', 'ico', 'png', 'jpg', 'webp', 'avif', 'bmp']) for (const more of ['', ' converter']) {
    const own = `${from}-to-${to.replace('jpeg', 'jpg')}`;
    if (from !== to && own !== 'jpg-to-jpg') rows.push([`${from} to ${to}${more}`, definitions[own] ? [own] : from === 'ico' && to === 'png' ? ['ico-extractor'] : to === 'png' ? [...wanted, ...['image', 'picture', 'photos'].includes(from) ? ['png-to-jpg'] : []].slice(0, 2) : wanted]);
  }
  for (const from of ['mp4', 'mov', 'webm', 'mkv', 'video']) {
    for (const to of ['jpg', 'png', 'images', 'pictures', 'photos']) rows.push([`${from} to ${to}`, ['video-frames', 'video-thumbnails']]);
    for (const to of ['mp3', 'wav', 'audio']) rows.push([`${from} to ${to}`, ['extract-audio']]);
    rows.push([`${from} to gif`, ['video-to-gif']]);
  }
  for (const from of ['png', 'jpg', 'webp', 'heic', 'svg', 'photos']) rows.push([`${from} to pdf`, ['images-to-pdf']], [`pdf from ${from}`, ['images-to-pdf']]);
  assert.ok(rows.length > 150);
  assert.deepEqual(wrongFirst(rows), []);
  // PX to REM and Stereo to Mono convert in both directions.
  const named = catalog.map(({ id }) => id.split('-to-')).filter((sides) => sides.length === 2 && !sides[0].startsWith('add-') && !['px', 'stereo'].includes(sides[0]));
  for (const [from, to] of named) for (const id of [ids(`${to} to ${from}`)[0], ids(`convert ${to} into ${from}`)[0]]) assert.notEqual(id, `${from}-to-${to}`, `${to} to ${from}`);
  for (const [query, wanted] of Object.entries({ 'gif to images': 'gif-frames', 'stereo to mono': 'stereo-to-mono', 'pdf to webpage': 'pdf-to-html', 'webpage to pdf': 'html-to-pdf' })) assert.equal(ids(query)[0], wanted, query);
  assert.deepEqual(ids('how to compress jpg'), ids('compress jpg'), 'the "to" of "how to" asks for no file type');
});

test('an arrow between two file types is read like "to"', () => {
  for (const [from, to] of [['jpg', 'png'], ['png', 'jpg'], ['jpg', 'webp'], ['json', 'csv'], ['csv', 'json']]) {
    assert.equal(ids(`${from} to ${to}`)[0], `${from}-to-${to}`);
    for (const arrow of ['->', ' -> ', '=>', ' => ', '-->', '>', ' > ', '→', ' → ', ' ➡️ ', ' ⇒ ']) assert.deepEqual(ids(from + arrow + to), ids(`${from} to ${to}`), from + arrow + to);
  }
  assert.equal(ids('jpg -> png -webp')[0], 'jpg-to-png');
  assert.ok(ids('jpg -> png -webp').every((id) => !id.includes('webp')), 'a word that is left out stays left out');
  assert.deepEqual(ids('"merge > pdf"'), [], 'text in quotes stays as it is');
  assert.deepEqual(ids('jpg png'), ids('jpg, png'));
});

test('a search of signs alone finds nothing', () => {
  for (const query of ['?', '***', '...', '😀', '🙂 🙂', '!', '#', '=', '$..', '[', '->', '---']) assert.deepEqual(find(query), [], query);
  for (const query of ['', ' ', '.', '*', '*.']) assert.equal(find(query), null, `${query}: may become .mov`);
  assert.deepEqual(ids('pdf 🙂'), ids('pdf'));
  assert.deepEqual(ids('? group:pdf').toSorted(), ids('group:pdf').toSorted(), 'a filter still lists its tools');
});

test('a noun finds what its verb finds, and British spellings what the American ones find', () => {
  for (const [noun, verb] of Object.entries({ comparison: 'compare', reduction: 'reduce', minification: 'minify', conversion: 'convert', recognition: 'recognize', analysis: 'analyze', replacement: 'replace', verification: 'verify', beautification: 'beautify', normalisation: 'normalize', visualization: 'visualize' })) {
    assert.ok(ids(verb).length, verb);
    assert.deepEqual(ids(noun), ids(verb), noun);
  }
  for (const [british, american] of [['analyse csv', 'analyze csv'], ['analyse log', 'analyze log'], ['analysing text', 'analyzing text'], ['summarise text', 'summarize text'], ['visualise data', 'visualize data'], ['minimise css', 'minimize css'],
    ['optimised image', 'optimized image'], ['organiser', 'organizer'], ['colourise photo', 'colorize photo'], ['capitalise text', 'capitalize text']]) assert.deepEqual(ids(british), ids(american), british);
  assert.deepEqual(wrongFirst([['file comparison', ['file-compare']], ['pdf comparison', ['pdf-compare']], ['text comparison', ['text-diff', 'diff-checker']], ['json comparison', ['json-diff']], ['image comparison', ['image-compare']],
    ['checksum verification', ['sums-verifier', 'file-hash']], ['file verification', ['sums-verifier', 'file-hash']], ['size reduction', ['pdf-compress', 'image-compress']], ['minification', ['json-minifier', 'css-minifier', 'html-minifier']],
    ['analyse csv', ['csv-analyzer']], ['analyse text', ['text-analyzer']], ['summarise text', ['text-summarizer']], ['visualise json', ['json-graph-viewer']], ['visualise data', ['csv-chart']], ['minimise css', ['css-minifier']], ['certification', ['cert-inspector']]]), []);
});

test('"pdf converter" lists the tools that turn PDF into something else or something else into PDF', () => {
  for (const query of ['pdf converter', 'pdf file converter', 'convert pdf', 'pdf conversion', 'free online pdf converter']) {
    const found = ids(query);
    for (const id of ['images-to-pdf', 'pdf-to-images', 'pdf-to-text', 'html-to-pdf', 'docx-to-pdf', 'markdown-to-pdf', 'text-to-pdf']) assert.ok(found.includes(id), `${query}: ${id}`);
    assert.ok(definitions[found[0]] && /-to-pdf$|^pdf-to-/.test(found[0]), `${query}: ${found[0]}`);
    assert.ok(!found.slice(0, 10).includes('base64-file-converter'), query);
  }
  assert.deepEqual(wrongFirst([['word file converter', ['docx-to-pdf']], ['word converter', ['docx-to-pdf']], ['excel file converter', ['data-suite']], ['json converter', ['json-to-csv', 'csv-to-json', 'xml-to-json', 'json-to-xml']],
    ['jpg converter', ['image-convert']], ['photo converter', ['image-convert']], ['mp4 converter', ['video-converter']], ['audio file converter', ['audio-converter']], ['base64 converter', ['base64-file-converter']],
    ['file converter', ['base64-file-converter']], ['convert certificate', ['pem-der-converter']]]), []);
});

test('how "x converter" and "x to y" are read takes nothing from a tool that has just the typed text as an expression', () => {
  assert.deepEqual(wrongFirst([['conversion table', ['unit-converter']], ['conversion tables', ['unit-converter']], ['image as pointer', ['cursor-generator']], ['picture from characters', ['image-to-ascii']], ['still from gif', ['gif-to-png']]]), []);
  // With a tool that is named after turning something into a table, "conversion table" asks for converters of tables too.
  const more = createToolSearch([...catalog, { id: 'text-to-table', name: 'Text to Table', group: 'data', description: 'Turn lines into columns.', fields: [] }], options);
  const found = more('conversion table').map(({ id }) => id);
  assert.ok(found.includes('text-to-table') && found.includes('list-converter'));
  assert.equal(found[0], 'unit-converter');
});

test('"authorization" and "organization" are words of their own in every spelling and number', () => {
  for (const [query, id, not] of [['authorization', 'basic-auth-header', 'authorized-keys-linter'], ['organization', 'mermaid-studio', 'pdf-organizer']]) {
    for (const form of [query, `${query}s`, query.replace('z', 's'), `${query.replace('z', 's')}s`]) {
      assert.equal(ids(form)[0], id, form);
      assert.ok(!ids(form).includes(not), `${form}: ${not}`);
    }
  }
  assert.equal(ids('authorized keys')[0], 'authorized-keys-linter');
  assert.equal(ids('organizer')[0], 'pdf-organizer');
});

test('"zip converter" and "data converter" ask for tools that are named so, not for those that also hand out a ZIP file', () => {
  for (const query of ['zip converter', 'convert zip', 'convert zip files', 'zip file converter', 'zip conversion']) {
    const found = ids(query);
    assert.equal(found[0], 'archive-converter', query);
    assert.deepEqual(found.filter((id) => id.startsWith('pdf-to-')), [], query);
  }
  for (const query of ['data converter', 'convert data']) assert.ok(!ids(query).includes('image-to-base64') && ids(query).includes('csv-delimiter-converter'), query);
});

test('"pdf maker" and "create a pdf" list the tools that make PDF files near the top', () => {
  for (const query of ['pdf maker', 'pdf creator', 'create a pdf', 'make a pdf', 'create pdf files', 'generate pdf', 'free online pdf maker']) {
    const found = ids(query).slice(0, 6);
    for (const id of ['images-to-pdf', 'text-to-pdf', 'html-to-pdf', 'docx-to-pdf']) assert.ok(found.includes(id), `${query}: ${id} is not in ${found}`);
  }
  assert.deepEqual(wrongFirst([['gif maker', ['gif-maker']], ['gif generator', ['gif-maker']], ['zip maker', ['zip-create']], ['create epub', ['epub-builder']], ['icon maker', ['app-icon-generator']], ['csv generator', ['mock-csv']], ['json generator', ['mock-json']],
    ['markdown generator', ['markdown-table-generator']], ['make docx', ['markdown-to-docx']], ['make pdf smaller', ['pdf-compress']], ['create pdf from photos', ['images-to-pdf']]]), []);
});

test('two file types typed as one word with "to" or "2" are read like the same words with spaces', () => {
  const types = ['jpg', 'png', 'webp', 'heic', 'ico', 'gif', 'pdf', 'word', 'html', 'md', 'mp4', 'webm', 'mp3', 'csv', 'json', 'zip', '7z', 'image', 'text'];
  const other = [];
  for (const from of types) for (const to of types) if (from !== to) for (const joined of [`${from}to${to}`, `${from}2${to}`]) if (ids(joined).join() !== ids(`${from} to ${to}`).join()) other.push(joined);
  assert.deepEqual(other, []);
  assert.deepEqual(wrongFirst([['heictopng', ['image-convert']], ['mp4topng', ['video-frames']], ['icotopng', ['ico-extractor']], ['jpg2pdf', ['images-to-pdf']], ['pdf2jpg', ['pdf-to-jpg']], ['word2pdf', ['docx-to-pdf']], ['md2html', ['markdown-to-html']], ['mp42gif', ['video-to-gif']],
    ['jpg2pdf converter', ['images-to-pdf']], ['texttospeech', ['read-aloud']], ['stopwatch', ['stopwatch']], ['histogram', ['image-histogram']]]), []);
  for (const query of ['heic2jpg', 'mp42gif', 'word2pdf']) for (let length = 2; length < query.length; length++) assert.ok(ids(query.slice(0, length)).length, query.slice(0, length));
});

test('everyday words count little beside the thing they are about', () => {
  assert.deepEqual(wrongFirst([['who made this photo', ['exif-viewer', 'image-metadata']], ['who took this photo', ['exif-viewer', 'image-metadata']], ['who made my zip', ['zip-tool', 'zip-browser']], ['correct the date of my photos', ['exif-date-renamer']],
    ['pdf wont print', ['pdf-unlock', 'pdf-restrict']], ['make my pdf safe to send', ['pdf-protect', 'pdf-remove-metadata']], ['zip wont open', ['zip-tool', 'zip-browser']], ['print long text', ['text-pagination']], ['send big file', ['zip-create']],
    ['is this link safe', ['safelink-decoder']], ['is my download correct', ['sums-verifier']], ['correct colors of photo', ['photo-editor']]]), []);
  assert.deepEqual(ids("pdf won't print"), ids('pdf wont print'));
  assert.deepEqual(ids('pdf won’t print'), ids('pdf wont print'));
  for (const query of ['who made my zip', 'pdf wont print', 'make my pdf safe to send']) for (const id of ['regex-library', 'barcode-preparer', 'nanoid-generator', 'http-client']) assert.ok(!ids(query).includes(id), `${query}: ${id}`);
  for (const query of ['print', 'safe', 'correct', 'send']) assert.ok(ids(query).length, `${query} alone`);
});

test('a flag of one letter belongs to a command and leaves no tool out', () => {
  const commands = Object.entries(words).flatMap(([id, entry]) => entry.words.filter((text) => / -[a-z]$/.test(text)).map((text) => [text, id]));
  assert.ok(commands.length > 10);
  assert.deepEqual(commands.filter(([query, id]) => ids(query)[0] !== id), []);
  assert.equal(ids('ssh-keygen -t ed25519')[0], 'ssh-key-generator');
  assert.ok(ids('image -batch').every((id) => !id.startsWith('batch-')), 'a longer word still leaves tools out');
});

test('letters and a number are found joined and apart', () => {
  for (const [query, wanted] of Object.entries({ 'code 128': ['barcode-generator', 'barcode-scanner'], 'utf-8 bytes': ['hex-encoder', 'unicode-inspector'], 'x.509': ['cert-inspector', 'pem-der-converter'], 'is it utf-8': ['encoding-detector'], 'sha-256 check': ['sums-verifier'] })) {
    for (const id of wanted) assert.ok(ids(query).includes(id), `${query}: ${id}`);
    assert.equal(ids(query)[0], wanted[0], query);
  }
  for (const [apart, joined] of [['code 128', 'code128'], ['utf-8 bytes', 'utf8 bytes'], ['x.509', 'x509'], ['sha-512', 'sha512']]) assert.deepEqual(ids(apart), ids(joined), apart);
});

test('every entry of search-words.json finds its tool', () => {
  const lost = Object.entries(words).flatMap(([id, entry]) => entry.words.filter((text) => /[\p{L}\p{N}]/u.test(text) && !ids(text).includes(id)).map((text) => `${id}: ${text}`));
  assert.deepEqual(lost, []);
});

test('ordinary words that version 1.1.0 answered well still find the same tool first', () => {
  assert.deepEqual(wrongFirst(Object.entries({ qr: 'qr-generator', notes: 'secure-notes', weekdays: 'working-days', weekday: 'working-days', 'count weekdays': 'working-days', 'weekday count': 'working-days', 'number of weekdays': 'working-days',
    'weekdays between dates': 'working-days', 'diff files': 'file-compare', 'file diff': 'file-compare', 'diff two files': 'file-compare', regex: 'regex-tester', instagram: 'instagram-post-image', youtube: 'youtube-thumbnail-image', linkedin: 'linkedin-post-image',
    weight: 'weight-converter', weighted: 'weighted-average', list: 'list-converter', subtitle: 'subtitle-studio', random: 'random-number', ascii: 'ascii-table', hash: 'hash-generator', speech: 'read-aloud', sketch: 'photo-to-sketch', grain: 'film-grain',
    frame: 'image-border', 'photo frame': 'image-border', 'picture frame': 'image-border', 'framed photo': 'image-border', 'photo with frame': 'image-border', status: 'http-status', subnet: 'subnet-calculator', player: 'm3u-player', texture: 'noise-texture-generator', overlay: 'pdf-stamp-overlay', bulk: 'bulk-replace-csv', prettier: 'prettier-config-builder',
    'semantic version check': 'semver-calculator' }).map(([query, id]) => [query, [id]])), []);
  // Words of single entries that say more than the word alone.
  assert.deepEqual(wrongFirst([['what hash is this', ['hash-identifier']], ['rdp port', ['common-ports-reference']], ['mqtt port', ['common-ports-reference']], ['smtp port', ['common-ports-reference']], ['ftp port', ['common-ports-reference']], ['3389', ['common-ports-reference']],
    ['1883', ['common-ports-reference']], ['well-known ports', ['common-ports-reference']]]), []);
});

test('the same search in other words finds the same tool', () => {
  for (const [known, others] of Object.entries({
    'open rar': ['open rar file', 'rar opener'], 'open 7z': ['open 7z file', '7z viewer'], collage: ['collage maker', 'make collage'], 'blur face': ['blur faces', 'face blur'],
    'csv to excel': ['csv to excel converter', 'csvtoexcel'], todo: ['todo app', 'my to do list', 'todolist'], 'cm to inch': ['cm to feet', 'feet to meters', 'inches to cm'],
    'make image smaller': ['make photo smaller', 'make my photos smaller', 'smaller picture', 'reduceimagesize'], md5: ['md 5'], 'word count': ['wordcount', 'how many words'], timezone: ['time zone'], barcode: ['bar code'],
    'merge pdf': ['pdf merge', 'mergepdf', 'join pdfs', 'combine my pdf files', 'merge pdf online free'],
  })) for (const query of others) assert.equal(ids(query)[0], ids(known)[0], query);
  assert.deepEqual(ids('sha 256'), ids('sha256'));
  assert.deepEqual(ids('video converter converter'), ids('video converter'), 'each word counts once');
  assert.deepEqual(ids('the video converter'), ids('video converter'));
  assert.ok(ids('json schema generator').includes('json-schema'));
  assert.ok(ids('json -generator').includes('json-schema'), 'a former name does not leave a tool out');
  for (const query of ['icon', 'create icon']) for (const id of ['app-icon-generator', 'favicon-generator', 'png-to-ico', 'image-to-ico']) assert.ok(ids(query).includes(id), `${query}: ${id}`);
});

test('a word that fits nothing leaves the other words their tools, and words that mean nothing find none', () => {
  for (const [query, wanted] of Object.entries({ 'merge pdf xyzzyx': 'pdf-merge', 'compress my holiday pictures': 'image-compress', 'unzip holiday pictures': 'zip-tool', 'password generator for grandma': 'password-generator' })) assert.equal(ids(query)[0], wanted, query);
  for (const query of ['xyzzyx pdf', 'image xyzzyx', 'xyzzyx converter text']) assert.ok(ids(query).length > 0 && ids(query).length <= 20, query);
  assert.ok(ids('folders with nothing inside').includes('empty-folders'), 'the best there is, when every tool misses most of the words');
  for (const query of ['xyzzyx', 'asdfgh qwrtzp', 'isPrototypeOf']) assert.deepEqual(ids(query), [], query);
});

test('typing mistakes in the names of tools still find them', () => {
  const inNames = [...new Set(catalog.flatMap(({ name }) => name.toLowerCase().match(/[a-z]{8,}/g) || []))];
  let right = 0, all = 0;
  for (const word of inNames) for (const typed of [word.slice(0, 3) + word.slice(4), word.slice(0, 4) + word[5] + word[4] + word.slice(6)]) {
    if (typed === word) continue;
    const wanted = ids(word).slice(0, 3);
    all++;
    if (ids(typed).slice(0, 3).some((id) => wanted.includes(id))) right++;
  }
  assert.ok(all > 300 && right / all > 0.95, `${right} of ${all}`);
});

test('filters are strict, whatever else was typed', () => {
  const about = ({ id, name, group, description }) => `${name} ${id} ${description} ${groups[group].name}`.toLowerCase();
  for (const query of ['group:pdf merge', 'cat:pdf merge', 'merge group:pdf']) assert.ok(ids(query)[0] === 'pdf-merge' && find(query).every(({ group }) => group === 'pdf'), query);
  assert.deepEqual(ids('group:pdf open rar').filter((id) => !id.startsWith('pdf') && definitions[id] && catalog.find((tool) => tool.id === id).group !== 'pdf'), []);
  for (const { id, fields = [] } of find('ext:csv convert')) assert.ok(id === aliases.csv || fields.some(({ accept = '' }) => /\.csv\b/.test(accept)), id);
  assert.ok(find('image -batch').length && find('image -batch').every((tool) => !about(tool).includes('batch')));
  assert.ok(find('"merge pdf"').length && find('"merge pdf"').every((tool) => about(tool).includes('merge pdf')));
  assert.deepEqual(ids('"merge pdf" -merge'), []);
  assert.deepEqual(ids('group:nothing pdf'), []);
  for (const query of ['', ' ', '-', '"', 'ext:', 'group:']) assert.equal(find(query), null, `${query} says nothing yet`);
});

test('tools that are used often and favorites come a little earlier, but not before a better answer', () => {
  const [first, second] = ids('compress');
  assert.equal(ids('compress', { usage: { [second]: 25 }, favorites: [second] })[0], second);
  assert.notEqual(first, second);
  assert.equal(ids('merge pdf', { usage: { 'pdf-split': 500, 'csv-join': 500 }, favorites: ['pdf-split'] })[0], 'pdf-merge');
});

test('while a search is typed letter by letter, its list is never empty in between', () => {
  const empty = [];
  for (const [query] of searches.filter((_, at) => at % 2 === 0)) for (let length = 1; length < query.length; length++) if (find(query.slice(0, length))?.length === 0) empty.push(`${query.slice(0, length)} (${query})`);
  assert.deepEqual(empty, []);
});

test('the list ends where tools fit much worse', () => {
  for (const [query, most] of Object.entries({ 'merge pdf': 12, 'word count': 12, 'png to jpg': 25, 'open zip file': 25, 'resize image': 25, 'password generator': 12, 'heic to png': 25, 'make photo smaller': 25 })) assert.ok(ids(query).length <= most, `${query}: ${ids(query).length}`);
  const lengths = searches.map(([query]) => ids(query).length);
  assert.ok(lengths.reduce((sum, length) => sum + length, 0) / lengths.length < 14);
});

test('the search works without its words, with names and descriptions', () => {
  useSearchWords({});
  try {
    for (const { id, name } of catalog) assert.equal(find(name)[0].name, name, id);
    for (const [query, wanted] of Object.entries({ 'merge pdf': 'pdf-merge', 'combine pdf files': 'pdf-merge', 'compress image': 'image-compress', 'word count': 'word-counter', 'json formater': 'json-formatter', 'png to jpg': 'png-to-jpg', 'photos to pdf': 'images-to-pdf' })) assert.equal(ids(query)[0], wanted, query);
    assert.ok(!ids('photoshop').includes('image-editor'));
  } finally { useSearchWords(words); }
  assert.equal(ids('photoshop')[0], 'image-editor', 'words that arrive later are used from then on');
});

test('the words belong to tools that exist, every tool has some, and the file is easy to extend', () => {
  const known = new Set(catalog.map(({ id }) => id));
  assert.deepEqual(Object.keys(words).filter((id) => !known.has(id)), [], 'unknown tools');
  assert.deepEqual([...known].filter((id) => !words[id]?.words?.length), [], 'tools without words');
  assert.deepEqual(Object.keys(words), Object.keys(words).toSorted(), 'sorted by id');
  assert.equal(read('search-words.json').trim().split('\n').length, known.size + 2, 'one line for each tool');
  for (const [id, entry] of Object.entries(words)) for (const [kind, list] of Object.entries(entry)) {
    assert.ok(['words', 'makes', 'takes', 'formerly'].includes(kind) && list.length, `${id}: ${kind}`);
    assert.ok(list.every((text) => typeof text === 'string' && text.trim() === text && text), id);
    assert.equal(new Set(list).size, list.length, `${id}: ${kind} has one entry twice`);
  }
});

test('no two tools have the same description', () => {
  const same = Object.values(Object.groupBy(catalog, ({ description }) => description.toLowerCase())).filter((list) => list.length > 1);
  assert.deepEqual(same.map((list) => list.map(({ id }) => id)), []);
});

// The limits are more than four times what this needs on a computer without other work.
test('a key press and the index are answered at once', () => {
  const time = (action) => { const start = processorTime(); action(); return processorTime() - start; };
  const least = (times, action) => Math.min(...Array.from({ length: times }, () => time(action)));
  const index = least(5, () => createToolSearch(catalog, options)('pdf'));
  assert.ok(index < 500, `index: ${Math.round(index)} ms`);
  const typed = searches.slice(0, 200).map(([query]) => query);
  const each = time(() => typed.forEach((query) => find(query))) / typed.length;
  assert.ok(each < 40, `a search: ${Math.round(each)} ms`);
  for (const query of ['p', 'a', 'convert jpg to p', 'comprss vdeo', 'xyzzyxq', 'how to make a photo smaller']) {
    const used = least(3, () => find(query));
    assert.ok(used < 60, `${query}: ${Math.round(used)} ms`);
  }
});

test('a long pasted text is answered at once', () => {
  const letters = Array.from({ length: 4000 }, (_, at) => (at * 7919 % 456976 + 456976).toString(26).replace(/\d/g, (digit) => 'qrstuvwxyz'[digit]).repeat(2)).join(' ');
  for (const text of ['make file open sha 256 '.repeat(4000), 'free online video converter '.repeat(4000), 'how to do '.repeat(9000), 'to '.repeat(30000), 'text from image '.repeat(6000), 'abcdefgh'.repeat(20000), 'to'.repeat(80000), 'jpg2'.repeat(40000), 'a' + ' '.repeat(200000) + 'b', 'a' + '-'.repeat(200000), 'a -> b '.repeat(20000), 'a' + '<'.repeat(100000), letters]) {
    const start = processorTime();
    ids(text);
    const used = processorTime() - start;
    assert.ok(used < 1500, `${text.slice(0, 20)}: ${Math.round(used)} ms`);
  }
});
