import reference from './reference-catalog.json';
import additions from './catalog-additions.json';
import subcategoryData from './subcategories.json';

export const groups = {
  studios: { name: 'Studios', summary: 'Full suites: editors and workspaces', color: 'amber' },
  images: { name: 'Images', summary: 'Edit, resize and convert images', color: 'violet' },
  pdf: { name: 'PDF', summary: 'Organize, edit and convert documents', color: 'rose' },
  data: { name: 'Data', summary: 'Explore and transform structured data', color: 'cyan' },
  developer: { name: 'Developer', summary: 'Format, encode and inspect code', color: 'blue' },
  text: { name: 'Text', summary: 'Write, count and clean up text', color: 'yellow' },
  design: { name: 'Design', summary: 'Work with colors, CSS and typography', color: 'pink' },
  files: { name: 'Files', summary: 'Inspect, compare and archive files', color: 'lime' },
  utilities: { name: 'Utilities', summary: 'Everyday converters and calculators', color: 'amber' },
  business: { name: 'Business', summary: 'Prepare documents and calculate costs', color: 'mint' },
  social: { name: 'Social', summary: 'Prepare media and copy for posts', color: 'pink' },
  security: { name: 'Security', summary: 'Generate, encrypt and verify locally', color: 'cyan' },
  media: { name: 'Media', summary: 'Edit and convert audio and video', color: 'violet' },
  homelab: { name: 'Homelab', summary: 'Services, networks and certificates for your LAN', color: 'orange' },
};
// Sidebar clusters in sidebar order (the groups object order stays for home/browse).
// Similar categories sit together under a titled divider; the first cluster needs no
// divider title because the sidebar already labels the list "Categories".
export const groupSections = [
  { label: null, groups: ['studios'] },
  { label: 'Visual & media', groups: ['images', 'design', 'media', 'social'] },
  { label: 'Documents & everyday', groups: ['pdf', 'text', 'business', 'utilities'] },
  { label: 'Data & code', groups: ['data', 'developer'] },
  { label: 'Files & system', groups: ['files', 'security', 'homelab'] },
];
export const quick = [
  'image-compress', 'pdf-merge', 'json-formatter', 'qr-generator',
  'pdf-split', 'image-convert', 'csv-studio', 'password-generator',
  'word-counter', 'zip-create', 'unit-converter', 'diff-checker',
];
export const customIcons = {
  'image-compress': 'resize', 'image-convert': 'rotate', 'image-resize': 'resize', 'pdf-merge': 'layers',
  'pdf-split': 'scissors', 'json-formatter': 'braces', 'qr-generator': 'qr', 'zip-create': 'archive',
  'password-generator': 'lock', 'word-counter': 'scan', 'unit-converter': 'activity',
  'diff-checker': 'developer', 'photo-editor': 'imageplus', 'regex-tester': 'terminal',
};
// The tool that opens a file type first. scripts/unit/files-intake.test.mjs checks that each of them reads its type.
export const aliases = {
  jpg: 'image-convert', jpeg: 'image-convert', png: 'image-convert', webp: 'image-convert',
  avif: 'image-convert', heic: 'image-convert', heif: 'image-convert', gif: 'gif-frames', bmp: 'image-convert', svg: 'svg-tools',
  pdf: 'pdf-studio', docx: 'docx-to-pdf', pptx: 'pptx-to-pdf', tex: 'latex-editor',
  csv: 'csv-studio', tsv: 'csv-studio', json: 'json-studio', jsonl: 'json-studio',
  yaml: 'yaml-formatter', yml: 'yaml-formatter', xml: 'xml-formatter',
  zip: 'zip-tool', md: 'markdown-editor', markdown: 'markdown-editor', txt: 'text-analyzer',
  mp3: 'audio-inspector', wav: 'audio-inspector', ogg: 'audio-inspector', m4a: 'audio-inspector',
  mp4: 'video-inspector', webm: 'video-inspector', mov: 'video-inspector',
  ttf: 'font-inspector', otf: 'font-inspector', woff: 'font-inspector', woff2: 'font-inspector',
  xlsx: 'spreadsheet-studio', ods: 'file-inspector', sqlite: 'sqlite-viewer', db: 'sqlite-viewer',
  parquet: 'parquet-viewer', epub: 'epub-reader', odt: 'odt-studio', rtf: 'rtf-converter',
  torrent: 'torrent-viewer', har: 'har-viewer', ics: 'ics-parser', mid: 'file-inspector',
  tiff: 'tiff-converter', tif: 'tiff-converter', cube: 'lut-applier', tar: 'tar-browser',
  gz: 'decompress-tool', 'tar.gz': 'tar-browser', gpx: 'gpx-analyzer', geojson: 'geojson-studio', kml: 'xml-formatter',
  toml: 'toml-converter', ini: 'ini-converter', pem: 'cert-inspector', crt: 'cert-inspector',
  cer: 'cert-inspector', p12: 'cert-inspector', pfx: 'cert-inspector', p7b: 'cert-inspector', p7c: 'cert-inspector', csr: 'cert-inspector', srt: 'subtitle-studio', vtt: 'subtitle-studio',
  ass: 'subtitle-studio', ico: 'ico-extractor',
  ndjson: 'ndjson-filter', html: 'html-article-extractor', htm: 'html-article-extractor',
  iso: 'iso-browser', der: 'pem-der-converter', key: 'pem-bundle-splitter',
  cbor: 'cbor-viewer', msgpack: 'msgpack-viewer', mp: 'msgpack-viewer',
  pq: 'parquet-viewer', sqlite3: 'sqlite-viewer', tgz: 'tar-browser',
};
export const referenceEntries = [...reference, ...additions];
export const subcategoryRules = subcategoryData;
const normalizeSub = value => String(value).toLowerCase().replace(/[-_]/g, ' ');
// Ordered keyword rules per category (last rule is the fallback). Studios has no rules.
export function subcategoryOf(item) {
  const rules = subcategoryRules[item.group];
  if (!rules?.length) return null;
  const exact = rules.find(rule => (rule.ids || []).includes(item.id));
  if (exact) return exact.label;
  // A keyword counts only where a word begins: 'age-calculator' is not part of 'percentage calculator'.
  const hay = ' ' + normalizeSub(`${item.id} ${item.name || ''}`);
  const startsWord = keyword => hay.includes(' ' + normalizeSub(keyword).trimStart());
  for (const rule of rules) if ((rule.any || []).some(startsWord)) return rule.label;
  return rules[rules.length - 1].label;
}
