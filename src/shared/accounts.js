// The one search for bank account numbers (IBAN) of both tools that hide personal data, Text Redactor and PII Scanner. No page access.
//
//   findAccountNumbers(text)   [{ index, text }] in order, without overlaps
//
// findAccounts() knows the countries of the official list and also takes a number with a mistyped digit if it is written like an account
// number. This adds what the check digits show: countries that use the form without being on the list, words behind the number, and cards
// or social security numbers that share digits with it.
import { IBAN_LENGTHS, addMatches, cardGroups, findAccounts, hasAccountCheck, isIssued, writtenOut } from './extract-phones.js';

// Countries that write account numbers like an IBAN, but are not on the official list
const MORE = Object.fromEntries('AO25 BF28 BJ28 CF27 CG27 CI28 CM27 CV25 DZ26 GA27 GQ27 GW25 IR26 KM27 MA28 MG27 ML28 MZ25 NE28 SN28 TD27 TG28'
  .split(' ').map(entry => [entry.slice(0, 2), Number(entry.slice(2))]));
// Text of other scripts may stand in front without a space: 账号DE89…
const start = /(?<![\p{Script=Latin}\p{N}])[A-Z]{2} ?\d{2}(?=[ \u00a0\u202f-]{0,2}[A-Z\d])/giu;
// 078-05-1120, the number of a person in the USA
export const ssn = /(?<![\p{L}\p{N}]|\d[-‐‑–])(?!000|666|9)\d{3}([-‐‑–])(?!00)\d{2}\1(?!0000)\d{4}(?![\p{L}\p{N}]|[-‐‑–]\d)/gu;
// Where a card or social security number ends that begins in front of a position and goes on behind it, or 0. For the first four
// digits of a card in LC14 4574 1662 4957 [3673], and the same in BE14 4574 1662 4957 [3673].
function numberAcross(text, from, at) {
  const row = text.slice(from, at + 24), groups = Array.from(row.matchAll(/\d+/g), ({ 0: digits, index }) => ({ digits, start: from + index, end: from + index + digits.length }));
  for (const { 0: { length }, index } of row.matchAll(ssn)) if (from + index < at && from + index + length > at) return from + index + length;
  for (const [i, { start }] of groups.entries()) {
    if (start >= at) break;
    for (let to = i, digits = ''; to < groups.length && digits.length < 20; to++) {
      if (to > i && !/^[ \u00a0\u202f-]$/.test(text.slice(groups[to - 1].end, groups[to].start))) break;
      digits += groups[to].digits;
      // In BE68 5390 0754 7034 0171 1234567 the 0171 begins a phone number.
      if (groups[to].end > at && !(/^0[1-9]/.test(groups[to].digits) && /^[ \u00a0-]\d{3}/.test(text.slice(groups[to].end, groups[to].end + 4))) && isIssued(digits) && cardGroups.test(text.slice(start, groups[to].end))) return groups[to].end;
    }
  }
  return 0;
}
// Account numbers with the right check digits, or behind the word IBAN
function findChecked(text) {
  const found = [];
  let last = 0;
  for (const { 0: head, index } of text.matchAll(start)) {
    if (index < last) continue;
    const country = head.slice(0, 2).toUpperCase(), fixed = IBAN_LENGTHS[country] ?? MORE[country], capitals = head === head.toUpperCase();
    if (!capitals && (!fixed || head[2] === ' ') || head[2] === ' ' && !MORE[country]) continue;
    // Groups may be separated by a space or hyphen, those of the countries above also by two, as findAccounts() has it for the others.
    // Ends are the places where the number may stop.
    const row = text.slice(index, index + 80).match(MORE[country] ? /^[A-Z\d]+(?:[ \u00a0\u202f-]{1,2}[A-Z\d]+)*/i : /^[A-Z\d]+(?:[ \u00a0\u202f-][A-Z\d]+)*/i)[0];
    const named = /iban[^\p{L}\d\n]{1,6}$/iu.test(text.slice(Math.max(0, index - 12), index));
    // best is as long as the country says, other has the right check digits and another length. That one never ends inside a card.
    let value = '', best = 0, other = 0;
    for (let i = 0; i < row.length && value.length < 34 && !best; i++) {
      if (!/[A-Z\d]/i.test(row[i])) continue;
      value += row[i].toUpperCase();
      if (/[A-Z\d]/i.test(row[i + 1] ?? '') || value.length < 15) continue;
      if (value.length === fixed) { if (named || hasAccountCheck(value)) best = i + 1; } else if (capitals && row.slice(0, i + 1) === row.slice(0, i + 1).toUpperCase() && !/^.. | {2}/.test(row.slice(0, i + 1)) && hasAccountCheck(value) && !numberAcross(text, index + 4, index + i + 1)) other = i + 1;
    }
    best ||= other;
    if (best) { found.push({ index, text: row.slice(0, best) }); last = index + best; }
  }
  return found;
}
const otherLetter = /[^\P{L}\p{Script=Latin}](?=[A-Z]{2} ?\d{2})/giu;
export function findAccountNumbers(text) {
  const zeros = found => '\0'.repeat(found.length), plain = text.replace(writtenOut, zeros);
  // Both are hidden when the first digits of a card with the right check digit also make an account number.
  const whole = ({ index, text: { length } }) => {
    let end = index + length;
    for (let next = end; next; next = numberAcross(plain, index + 4, end)) end = next;
    return { index, text: text.slice(index, end) };
  };
  return addMatches(text, findChecked(plain).map(whole), findAccounts(text.replace(otherLetter, zeros)).map(whole));
}
