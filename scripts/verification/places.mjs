// Every tool that takes a place on a page or picture as two numbers, with a place that lies outside of it, and what the tool then says.
// scripts/unit/pdf.test.mjs compares this list with the fields of all tools, and checks/pdf.mjs runs each tool with it.
const picture = /outside|Choose a rectangle inside the image/, size = { width: 50, height: 50 };
export const outsidePlaces = {
  'batch-crop': [{ x: 5000, y: 0, ...size }, picture],
  'circle-crop': [{ x: 5000, y: 0, ...size }, picture],
  'cursor-generator': [{ x: 5000, y: 0 }, /The hotspot lies outside of the image/],
  'image-crop': [{ x: 0, y: 5000, ...size }, picture],
  'image-pixelate': [{ x: 5000, y: 0, ...size }, picture],
  'image-redact': [{ x: 0, y: 5000, ...size }, picture],
  'pdf-add-date': [{ x: 5000, y: 0 }, /Left 5000 lies outside page 1/],
  'pdf-annotate': [{ x: 5000, y: 0 }, /Left 5000 lies outside page 1/],
  'pdf-crop': [{ x: 5000, y: 0, ...size }, /The crop extends past page 1/],
  'pdf-editor': [{ action: 'Text', x: 0, y: 5000 }, /Top 5000 lies outside page 1/],
  'pdf-redact': [{ x: 5000, y: 0, ...size }, /The rectangle falls outside page 1/],
  'pdf-sign': [{ label: 'Jo', x: 0, y: 5000 }, /Top 5000 lies outside page 1/],
  'pdf-studio': [{ action: 'Text', x: 5000, y: 0 }, /Left 5000 lies outside page 1/],
  'photo-editor': [{ shape: 'Rectangle', shapeX: 5000 }, /Annotation left 5000 lies outside the picture/],
  'video-crop': [{ x: 5000, y: 0, w: 50, h: 50 }, /The crop area goes past the edge/],
};
