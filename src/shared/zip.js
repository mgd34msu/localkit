// Opens ZIP files with @zip.js/zip.js and says in plain words what is wrong with them. No page access, so Node can
// test it.

// Returns { entries, reason, damage, problem, close }. The entries are those of the package. Names that begin with
// "/", hold ".." or a drive letter are listed as they are, so clean them before you use them for a file.
//   reason(error)          why an entry cannot be checked or read, such as 'password needed', or ''
//   damage(error)          what is wrong with its data
//   problem(entry, error)  the same as a sentence with the name of the entry
// Throws a sentence with the name of the file when it is not a ZIP or its list of entries cannot be read. `cut` is
// true on the error when the list is missing. `kind` is for documents that are ZIP files inside, such as 'an EPUB file':
// the sentences then speak of that.
export async function openZip(file, { kind = '' } = {}) {
  const zip = await import('@zip.js/zip.js');
  const reasons = { [zip.ERR_ENCRYPTED]: 'password needed', [zip.ERR_INVALID_PASSWORD]: 'wrong password', [zip.ERR_UNSUPPORTED_COMPRESSION]: 'this kind of compression cannot be read here', [zip.ERR_UNSUPPORTED_ENCRYPTION]: 'this kind of encryption cannot be read here' };
  const reason = error => reasons[error.message] || '';
  const damage = error => error.message === zip.ERR_INVALID_CRC32 ? 'the checksum does not match' : 'the data is damaged';
  const problem = (entry, error) => {
    const name = `"${entry.filename}"`;
    switch (error.message) {
      case zip.ERR_ENCRYPTED: return `${name} is protected by a password. Enter the password of the archive.`;
      case zip.ERR_INVALID_PASSWORD: return `The password for ${name} is wrong.`;
    }
    // The older ZIP encryption lets one wrong password in 256 pass, and the data then looks damaged.
    return `${name} could not be read: ${reason(error) || (entry.encrypted ? 'the password is wrong or the data is damaged' : damage(error))}.`;
  };
  const name = file.name ? `"${file.name}"` : 'This file', head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  // The container of the older Office formats, which Office programs also use for documents with a password. A chart in it can be a ZIP archive of
  // its own, which must not be taken for the document.
  if (kind && [0xd0, 0xcf, 0x11, 0xe0].every((value, i) => head[i] === value)) throw new Error(`${name} has a password or is in an older Office format. Open it in your Office program and save a copy in the current format without a password.`);
  const reader = new zip.ZipReader(new zip.BlobReader(file), { filenameValidation: 'tolerant' });
  const close = () => reader.close();
  try { return { entries: await reader.getEntries(), reason, damage, problem, close }; }
  catch (error) {
    await close();
    const { message } = error;
    const isZip = head[0] === 0x50 && head[1] === 0x4b && head[2] < 9 && head[3] === head[2] + 1;
    const cut = isZip && (message === zip.ERR_EOCDR_NOT_FOUND || file.size < 22);
    throw Object.assign(new Error(
      message === zip.ERR_SPLIT_ZIP_FILE ? `${name} is one part of a ZIP archive that was split into several files. Join the parts first.`
        : cut ? `${name} is ${kind ? '' : 'a ZIP archive that is '}cut off: the list of ${kind ? 'its parts' : 'files'} at its end is missing.`
        : message === zip.ERR_EOCDR_NOT_FOUND || file.size < 22 ? `${name} is not ${kind || 'a ZIP archive'}.`
        : message === zip.ERR_ENCRYPTED_CENTRAL_DIRECTORY ? `The list of files in ${name} is encrypted, which cannot be read here.`
        : message === zip.ERR_AMBIGUOUS_ARCHIVE ? `${name} holds other data around the ZIP archive or more than one list of files, so it is not clear which files belong to it.`
        : `The list of files in ${name} is damaged and cannot be read.`), { cut });
  }
}
