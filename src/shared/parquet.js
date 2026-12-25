// Reads a Parquet file with hyparquet. No page access.
import { dateFrom, parquetValue } from './binary-records.js';
import { objectFrom } from './key-order.js';
import { ExactNumber } from './numbers.js';

const isText = ({ converted_type, logical_type }) => converted_type === 'UTF8' || logical_type?.type === 'STRING';
const leaves = ({ element, children }) => children.length ? children.flatMap(leaves) : [element];
const hasVariant = ({ element, children }) => element.logical_type?.type === 'VARIANT' || children.some(hasVariant);
/**
 * Returns { columns: [{ name, values, asText, variant, described }], count }. Values are plain ones, Date, ExactNumber,
 * Uint8Array, Map, lists and objects. `asText` says that bytes of the column, which states no type, were read as
 * text. `describe(node)` is called for every column before its types are taken out of the schema.
 */
export async function readParquet(file, { describe } = {}) {
  const [{ parquetRead, parquetMetadataAsync, parquetSchema, asyncBufferFromBlob }, { unzstd, unlz4 }, { gunzipNow }] = await Promise.all([import('hyparquet'), import('./unpack.js'), import('./gzip.js')]);
  const compressors = { GZIP: gunzipNow, ZSTD: unzstd, LZ4: unlz4, LZ4_RAW: unlz4 };
  let columns, count = 0;
  try {
    const buffer = await asyncBufferFromBlob(file);
    // In a damaged file a column can claim -2 or billions of columns inside it, and the package would never finish.
    const { schema } = await parquetMetadataAsync(buffer, { geoparquet: false });
    if (schema.some(({ num_children }) => num_children < 0 || num_children > schema.length)) throw new Error('the list of columns is damaged.');
    const metadata = await parquetMetadataAsync(buffer);
    if (metadata.row_groups.some(({ columns }) => columns.some(column => column.meta_data?.codec === 'BROTLI'))) compressors.BROTLI = await (await import('./brotli.js')).brotliReader();
    const root = parquetSchema(metadata);
    // Bytes without a type are text in files of old programs, which never state that a column is text.
    const statesText = leaves(root).some(isText);
    columns = root.children.map(column => {
      const maybeText = leaves(column).some(element => element.type === 'BYTE_ARRAY' && (!statesText || element.converted_type === 'ENUM'));
      return { name: column.element.name, maybeText, variant: hasVariant(column), described: describe?.(column), read: parquetValue(column) };
    });
    await parquetRead({
      // The package cuts times to milliseconds.
      file: buffer, metadata, compressors, utf8: false, parsers: { timestampFromMicroseconds: dateFrom(6), timestampFromNanoseconds: dateFrom(9) },
      onComplete: records => {
        count = records.length;
        columns.forEach((column, i) => { column.values = records.map(record => column.read(record[i])); });
      },
    });
  } catch (error) {
    const [, codec] = /unsupported compression codec: (\S+)/.exec(error.message) || [];
    throw new Error(codec ? `This Parquet file is compressed with ${codec}, which this tool cannot read. Save it again with Snappy, GZIP, ZSTD, Brotli, LZ4 or no compression.` : 'Parquet read failed: ' + error.message);
  }
  const strict = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  // A column of untyped bytes counts as text when all of it reads as text.
  const reads = bytes => { try { return !/[\0-\x08\x0e-\x1f\x7f]/.test(strict.decode(bytes)); } catch { return false; } };
  const isPlain = value => !value || typeof value !== 'object' || value instanceof Date || value instanceof ExactNumber;
  const allText = value => value instanceof Uint8Array ? reads(value) : isPlain(value) || (value instanceof Map ? [...value].flat() : Object.values(value)).every(allText);
  const decoded = value => {
    if (value instanceof Uint8Array) return strict.decode(value);
    if (isPlain(value)) return value;
    if (value instanceof Map) return new Map([...value].map(entry => entry.map(decoded)));
    return Array.isArray(value) ? value.map(decoded) : objectFrom(Object.entries(value).map(([key, item]) => [key, decoded(item)]));
  };
  return {
    count,
    columns: columns.map(({ name, values, maybeText, variant, described }) => {
      const asText = maybeText && values.every(allText);
      return { name, variant, described, asText, values: asText ? values.map(decoded) : values };
    }),
  };
}
