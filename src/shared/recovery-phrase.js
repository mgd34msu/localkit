// Reads and checks BIP39 recovery phrases. Works without a browser.
const COUNTS = [12, 15, 18, 21, 24];
const otherLists = {
  French: () => import('@scure/bip39/wordlists/french.js'), Spanish: () => import('@scure/bip39/wordlists/spanish.js'), Italian: () => import('@scure/bip39/wordlists/italian.js'),
  Portuguese: () => import('@scure/bip39/wordlists/portuguese.js'), Czech: () => import('@scure/bip39/wordlists/czech.js'), Japanese: () => import('@scure/bip39/wordlists/japanese.js'),
  Korean: () => import('@scure/bip39/wordlists/korean.js'), 'Chinese (simplified)': () => import('@scure/bip39/wordlists/simplified-chinese.js'), 'Chinese (traditional)': () => import('@scure/bip39/wordlists/traditional-chinese.js'),
};
const problem = why => new Error(`This is not a valid BIP39 phrase. ${why}`);

/**
 * The words of a phrase that may contain line breaks, tabs, repeated spaces and capital letters, as
 * { words, phrase, language }. `phrase` has single spaces and can go to mnemonicToSeed().
 * Throws an error that names the unknown words, or says that the count or the checksum is wrong.
 */
export async function readRecoveryPhrase(input) {
  const words = input.normalize('NFKD').toLowerCase().split(/\s+/).filter(Boolean), phrase = words.join(' ');
  if (!COUNTS.includes(words.length)) throw problem(`It has ${words.length} ${words.length === 1 ? 'word' : 'words'}. Enter 12, 15, 18, 21 or 24 words.`);
  const [{ validateMnemonic }, { wordlist: english }] = await Promise.all([import('@scure/bip39'), import('@scure/bip39/wordlists/english.js')]);
  const unknownIn = list => { const known = new Set(list); return words.map((word, i) => known.has(word) ? null : `"${word.normalize('NFC')}" (word ${i + 1})`).filter(Boolean); };
  let unknown = unknownIn(english);
  if (!unknown.length && validateMnemonic(phrase, english)) return { words, phrase, language: 'English' };
  if (unknown.length) {
    for (const [language, { wordlist }] of await Promise.all(Object.entries(otherLists).map(async ([language, load]) => [language, await load()]))) {
      if (validateMnemonic(phrase, wordlist)) return { words, phrase, language };
      const missing = unknownIn(wordlist);
      if (missing.length < unknown.length) unknown = missing;
    }
  }
  if (!unknown.length) throw problem('Every word is in the word list, but the checksum in the last word does not match. Check for a wrong or swapped word.');
  const shown = unknown.slice(0, 5).join(', ') + (unknown.length > 5 ? ` and ${unknown.length - 5} more` : '');
  throw problem(`Not in the word list: ${shown}. Check the spelling.`);
}
