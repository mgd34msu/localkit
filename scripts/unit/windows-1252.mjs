// Node before 22.14 reads the bytes 80 to 9F of Windows-1252 as control characters. Browsers read them as €, “, ” and
// others. Import this file before the code under test, and such a Node reads them as browsers do.
if (new TextDecoder('windows-1252').decode(new Uint8Array([0x80])) !== '€') {
  const signs = '€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8dŽ\x8f\x90‘’“”•–—˜™š›œ\x9džŸ', { decode } = TextDecoder.prototype;
  TextDecoder.prototype.decode = function (...values) {
    const text = decode.apply(this, values);
    return this.encoding === 'windows-1252' ? text.replace(/[\x80-\x9f]/g, (sign) => signs[sign.charCodeAt() - 0x80]) : text;
  };
}
