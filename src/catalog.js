import reference from './reference-catalog.json';

export const groups = {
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
};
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
export const aliases = {
  jpg: 'image-convert', jpeg: 'image-convert', png: 'image-convert', webp: 'image-convert',
  avif: 'image-convert', heic: 'image-convert', gif: 'gif-frames', bmp: 'image-convert', svg: 'svg-tools',
  pdf: 'pdf-studio', docx: 'docx-to-pdf', pptx: 'pptx-to-pdf', tex: 'latex-editor',
  csv: 'csv-studio', tsv: 'csv-studio', json: 'json-studio', jsonl: 'json-studio',
  yaml: 'yaml-formatter', yml: 'yaml-formatter', xml: 'xml-formatter',
  zip: 'zip-tool', md: 'markdown-editor', markdown: 'markdown-editor', txt: 'text-analyzer',
  mp3: 'audio-inspector', wav: 'audio-inspector', ogg: 'audio-inspector', m4a: 'audio-inspector',
  mp4: 'video-inspector', webm: 'video-inspector', mov: 'video-inspector',
  ttf: 'font-inspector', otf: 'font-inspector', woff: 'font-inspector', woff2: 'font-inspector',
};
export const referenceEntries = reference;
