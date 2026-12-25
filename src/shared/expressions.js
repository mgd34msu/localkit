// Reads and calculates typed expressions such as 2 * (3 + sqrt(16)). All calculators with such a field use it, so the
// same text has the same result in each of them. No page access.
import { tidyNumber } from './numbers.js';

const SIGNS = { '×': '*', '·': '*', '⋅': '*', '∙': '*', '÷': '/', '∕': '/', '−': '-', '–': '-' };
const WORDS = { 'π': 'pi', 'τ': 'tau', '√': 'sqrt', '∛': 'cbrt' };
const CONSTANTS = { pi: Math.PI, e: Math.E, tau: Math.PI * 2, true: 1, false: 0 };
const RAISED = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const LOG_NOTE = 'log is base 10; ln is the natural logarithm.';
const DEEPEST = 400;

// ---- Functions ----

// PI is not exactly π, so sin(PI) is 1.2e-16. A result below the rounding of its own angle is 0.
const settled = (result, angle) => !Number.isInteger(angle) && Math.abs(result) <= Math.min(Math.abs(angle) * 2 ** -52, 1e-9) ? 0 : result;
const sine = angle => settled(Math.sin(angle), angle), cosine = angle => settled(Math.cos(angle), angle);
// In degrees, exact where the result is: sin(180) is 0.
const sineOfDegrees = degrees => {
  const angle = degrees % 360, exact = { 0: 0, 30: .5, 90: 1, 150: .5, 180: 0, 210: -.5, 270: -1, 330: -.5 };
  return (angle < 0 ? -1 : 1) * (exact[Math.abs(angle)] ?? Math.sin(Math.abs(angle) * Math.PI / 180));
};
const cosineOfDegrees = degrees => {
  const angle = Math.abs(degrees % 360), exact = { 0: 1, 60: .5, 90: 0, 120: -.5, 180: -1, 240: -.5, 270: 0, 300: .5 };
  return exact[angle] ?? Math.cos(angle * Math.PI / 180);
};
const toDegrees = fn => (...values) => fn(...values) * 180 / Math.PI;
// How many times larger the rounding of a number has become, because the difference of two close numbers keeps the
// rounding of both: 1001 times in 100.1 - 100. The largest one in an expression.
let grown = 1;
const lessExact = (from, result) => { grown = Math.max(grown, Math.abs(from / result)); return result; };
// Rounding leaves 0.1 + 0.2 - 0.3 at 5.6e-17. Two decimal numbers of 15 digits never differ by so little.
const total = (a, b) => {
  const result = a + b, larger = Math.max(Math.abs(a), Math.abs(b));
  if (Number.isInteger(a) && Number.isInteger(b)) return result;
  return Math.abs(result) < 4 * Number.EPSILON * larger ? 0 : lessExact(larger, result);
};
// 0.3 % 0.1 is 0, not 0.09999999999999998.
const remainder = (a, b) => {
  const rest = a % b, close = 4 * Number.EPSILON * Math.abs(a);
  if (Number.isInteger(a) && Number.isInteger(b)) return rest;
  return Math.abs(rest) < close || Math.abs(b) - Math.abs(rest) < close ? 0 : lessExact(a, rest);
};
// A result without the digits that only come from rounding: 0.3 for 0.1 + 0.2, and 0.1 for 100.1 - 100. All others stay,
// up to 15, and up to 12 where the rounding has grown.
function shownNumber(value) {
  if (Number.isInteger(value) && Math.abs(value) < 1e21) return value + 0;
  // 1234567890123456.5 keeps its last digit, and 6.02e23 * 1.1 is no such number.
  const whole = Math.floor(Math.log10(Math.abs(value))) + 1, most = Math.max(12, 15 - Math.floor(Math.log10(grown)), whole < 22 ? whole + 1 : 0);
  for (let digits = 1; digits < most; digits++) {
    const short = Number(value.toPrecision(digits));
    if (Math.abs(short - value) <= Number.EPSILON * grown * Math.abs(value)) return short;
  }
  return Number(value.toPrecision(most));
}
function gamma(value) {
  if (Number.isInteger(value)) {
    if (value < 1) return NaN;
    let product = 1;
    for (let factor = 2; factor < Math.min(value, 172); factor++) product *= factor;
    return value > 171 ? Infinity : product;
  }
  // The terms below are right to about 13 digits.
  grown = Math.max(grown, 100);
  if (value < .5) return Math.PI / (Math.sin(Math.PI * value) * gamma(1 - value));
  const terms = [676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  const near = value + 6.5, sum = terms.reduce((all, term, i) => all + term / (value + i), .99999999999980993);
  return Math.sqrt(2 * Math.PI) * near ** ((value - .5) / 2) * Math.exp(-near) * near ** ((value - .5) / 2) * sum;
}
function logarithm(value, base = 10) {
  if (base === 10) return Math.log10(value);
  return base === 2 ? Math.log2(value) : Math.log(value) / Math.log(base);
}
function roundTo(value, digits = 0) {
  if (!Number.isInteger(digits)) return NaN;
  const shift = (number, by) => { const [text, exponent = 0] = String(number).split('e'); return Number(`${text}e${Number(exponent) + by}`); };
  return shift(Math.round(shift(value, digits)), -digits);
}
const smallest = (name, pick) => list => { if (!list.length) throw new Error(`${name}() needs at least one value.`); return list.reduce((a, b) => pick(a, b)); };
// Some take a list such as [1, 2, 3] as well as single values.
const spread = fn => (...values) => fn(values.flat());

// Name, calculation, and the fewest and most values. Those with one value also work without brackets: sin 30.
const FUNCTIONS = new Map([
  ...Object.entries({
    sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, exp: Math.exp, expm1: Math.expm1, ln: Math.log, log1p: Math.log1p, log2: Math.log2, log10: Math.log10, lg: Math.log10,
    floor: Math.floor, ceil: Math.ceil, round: Math.round, trunc: Math.trunc, sign: Math.sign, sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, asinh: Math.asinh, acosh: Math.acosh, atanh: Math.atanh,
    fac: value => gamma(value + 1), gamma, not: value => value ? 0 : 1, sin: sine, cos: cosine, asin: Math.asin, acos: Math.acos, atan: Math.atan,
    tan: value => { const side = cosine(value); if (side === 0) throw new Error(`tan(${tidyNumber(value)}) is not defined.`); return Number.isFinite(value) ? sine(value) / side : NaN; },
  }).map(([name, run]) => [name, { run, least: 1, most: 1 }]),
  ['log', { run: logarithm, least: 1, most: 2 }], ['roundto', { run: roundTo, least: 1, most: 2, shown: 'roundTo' }],
  ['pow', { run: Math.pow, least: 2, most: 2 }], ['atan2', { run: Math.atan2, least: 2, most: 2 }],
  ['random', { run: (limit = 1) => Math.random() * limit, least: 0, most: 1 }], ['if', { run: (test, yes, no) => test ? yes : no, least: 3, most: 3, lists: true }],
  ['length', { run: value => Array.isArray(value) ? value.length : String(value).length, least: 1, most: 1, lists: true }],
  ['indexof', { run: (value, list) => [list].flat().indexOf(value), least: 2, most: 2, lists: true, shown: 'indexOf' }],
  // Without the limit on arguments that Math.max(...list) has.
  ...Object.entries({ min: smallest('min', Math.min), max: smallest('max', Math.max), sum: list => list.reduce(total, 0), hypot: list => Math.hypot(...list) })
    .map(([name, run]) => [name, { run: spread(run), least: 1, most: Infinity, lists: true }]),
  // map(fac, [1, 2, 3]) uses another function for each value.
  ['map', { run: (fn, list) => [list].flat().map((value, i) => fn(...[value, i].slice(0, fn.takes))), least: 2, most: 2, lists: true, uses: 'map(sqrt, [4, 9])' }],
  ['filter', { run: (fn, list) => [list].flat().filter((value, i) => fn(...[value, i].slice(0, fn.takes))), least: 2, most: 2, lists: true, uses: 'filter(not, [0, 1])' }],
  ['fold', { run: (fn, start, list) => [list].flat().reduce((result, value) => fn(result, value), start), least: 3, most: 3, lists: true, uses: 'fold(max, 0, [4, 9])' }],
]);
FUNCTIONS.set('pyt', FUNCTIONS.get('hypot'));
const IN_DEGREES = {
  sin: sineOfDegrees, cos: cosineOfDegrees, asin: toDegrees(Math.asin), acos: toDegrees(Math.acos), atan: toDegrees(Math.atan), atan2: toDegrees(Math.atan2),
  tan: value => {
    if (cosineOfDegrees(value) === 0) throw new Error(`tan(${value}) is not defined. In degrees, 90 and 270 have no tangent.`);
    if (value % 180 === 0) return 0;
    return value % 45 === 0 ? Math.sign(sineOfDegrees(value) / cosineOfDegrees(value)) : sineOfDegrees(value) / cosineOfDegrees(value);
  },
};

// ---- Reading ----

const isFunction = token => token?.t === 'name' && FUNCTIONS.has(token.v);
const isOperatorName = token => token?.t === 'name' && (token.v === 'and' || token.v === 'or');
const startsValue = token => ['number', 'name', '(', '['].includes(token?.t) && !isOperatorName(token);
const endsValue = token => ['number', 'raised', ')', ']', '!'].includes(token?.t) || token?.percent || token?.t === 'name' && !isFunction(token) && !isOperatorName(token);

function readTokens(source, fail) {
  const tokens = [], pattern = new RegExp(String.raw`(\n)|[^\S\n]+|(0x[\da-f]+|0b[01]+|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)|([\p{L}_][\p{L}\d_]*|[√∛])|(⁻?[${RAISED}]+)|([-+*/%^(),;!?:[\]×·⋅∙÷∕−–])`, 'iuy');
  while (pattern.lastIndex < source.length) {
    const at = pattern.lastIndex, found = pattern.exec(source);
    if (!found) {
      const character = String.fromCodePoint(source.codePointAt(at));
      throw fail(`"${character}" has no meaning in an expression.${character === '|' ? ' For an absolute value write abs(x).' : ''}`, at);
    }
    const [text, line, number, name, raised, sign] = found, token = { text, at };
    if (line) token.t = 'line';
    else if (number) {
      // Everything that was meant as one number: 1.2.3, and all of 0b12 or 0xfg
      const [typed] = /^(?:0[xb][\p{L}\d.]*|[\d.]+(?:e[+-]?[\d.]+)?)/iu.exec(source.slice(at));
      if (typed.length > number.length) throw fail(`"${typed}" is not a number.`, at);
      Object.assign(token, { t: 'number', v: Number(number) });
    } else if (name) Object.assign(token, { t: 'name', v: WORDS[name] || name.toLowerCase() });
    else if (raised) Object.assign(token, { t: 'raised', v: Number(raised.replace('⁻', '-').replace(new RegExp(`[${RAISED}]`, 'g'), digit => RAISED.indexOf(digit))) });
    else if (sign) token.t = SIGNS[sign] || sign;
    else continue;
    tokens.push(token);
  }
  return tokens;
}

// Decides for each comma whether it separates two values, stands between thousands or is a decimal comma. In a function it
// separates, unless semicolons do that: max(2,5; 3). Elsewhere nothing can be separated: 2,5 + 1.
function readCommas(tokens, fail, notes) {
  const result = [], levels = [{}], follows = (first, second) => first.at + first.text.length === second?.at;
  for (const token of tokens) {
    if (token.t === '(' || token.t === '[') levels.push(token.level = { separates: token.t === '[' || isFunction(token.before) });
    if (token.t === ';' && levels.at(-1).separates) levels.at(-1).semicolons = true;
    token.inside = levels.at(-1);
    if ((token.t === ')' || token.t === ']') && levels.length > 1) levels.pop();
  }
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i], { separates, semicolons } = token.inside;
    if (token.t !== ',' || separates && !semicolons) {
      if (token.t === ',' && tokens[i + 1]) {
        if (!follows(token, tokens[i + 1])) token.inside.loose = true;
        else if (tokens[i - 1]?.t === 'number' && tokens[i + 1].t === 'number') token.inside.tight = true;
      }
      result.push(token);
      continue;
    }
    const parts = [result.pop()];
    while (tokens[i]?.t === ',' && follows(parts.at(-1) || token, tokens[i]) && tokens[i + 1]?.t === 'number' && follows(tokens[i], tokens[i + 1])) { parts.push(tokens[i + 1]); i += 2; }
    i--;
    const text = parts.map(part => part?.text).join(',');
    if (parts.length < 2 || parts[0]?.t !== 'number') throw fail('This comma separates nothing. Put values for a function into its brackets, and write decimals with a point.', token.at);
    let plain;
    if (parts.length === 2 && /^[1-9]\d{0,2},\d{3}$/.test(text) && !semicolons) throw fail(`${text} can mean ${text.replace(',', '')} or ${text.replace(',', '.')}. Write it without the comma.`, parts[0].at);
    if (/^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d*)?$/.test(text) && !semicolons) plain = text.replaceAll(',', '');
    else if (/^\d+,\d+(?:e[+-]?\d+)?$/i.test(text) || /^[1-9]\d{0,2}\.\d{3},\d+$/.test(text)) plain = text.replace('.', '').replace(',', '.');
    else throw fail(`"${text}" is not a number.`, parts[0].at);
    notes.add(`${text} was read as ${plain}.`);
    result.push({ t: 'number', v: Number(plain), text, at: parts[0].at, inside: token.inside });
  }
  const mixed = result.find(token => token.level?.tight && token.level.loose && !token.level.semicolons);
  if (mixed) notes.add('Each comma in a function separates two values. Write decimals with a point.');
  return result;
}

// Cuts the tokens at semicolons and at line ends where nothing goes on: 1 + on one line and 2 on the next are one expression.
function splitExpressions(tokens, notes) {
  const parts = [[]];
  let depth = 0;
  tokens.forEach((token, i) => {
    if (token.t === '(' || token.t === '[') depth++;
    if (token.t === ')' || token.t === ']') depth--;
    if (token.t === 'line') {
      if (depth > 0) return;
      const last = parts.at(-1).at(-1), before = parts.at(-1).at(-2);
      // 5% at the end of a line is a percentage and does not wait for a value from the next one.
      if (last?.t === '%' && (endsValue(before) || before?.t === '%')) last.percent = true;
      if (!endsValue(last)) return;
      const next = tokens.slice(i + 1).find(entry => entry.t !== 'line');
      if (startsValue(next)) parts.push([]);
      else if (next?.t === '+' || next?.t === '-') notes.add(`A line that begins with ${next.t} continues the one above. Put ; between them to calculate each on its own.`);
    } else if (token.t === ';' && depth <= 0) parts.push([]);
    else parts.at(-1).push(token);
  });
  return parts.filter(part => part.length);
}

// ---- Calculating ----

function evaluate(tokens, { degrees, fail, notes, several }) {
  let at = 0, depth = 0;
  grown = 1;
  const isSign = token => token?.t === '+' || token?.t === '-';
  // 5% + 3 can be a percentage or the remainder of 5 / (+3). Where another % can only be a percentage, this one is too,
  // unless it is written like a sign: 7 % -3.
  const onlyPercent = i => tokens[i].percent || !startsValue(tokens[i + 1]) && !isSign(tokens[i + 1]);
  const percentages = tokens.some((token, i) => token.t === '%' && onlyPercent(i));
  const likeSign = i => tokens[i].at > tokens[i - 1].at + tokens[i - 1].text.length && tokens[i + 1].at > tokens[i].at + 1 && tokens[i + 2]?.at === tokens[i + 1].at + 1;
  const isPercent = i => tokens[i]?.t === '%' && (onlyPercent(i) || percentages && isSign(tokens[i + 1]) && !likeSign(i));
  const peek = () => tokens[at], end = tokens.at(-1).at + tokens.at(-1).text.length;
  const take = type => peek()?.t === type ? tokens[at++] : null;
  const takeName = name => peek()?.t === 'name' && peek().v === name ? tokens[at++] : null;
  const number = value => {
    if (Array.isArray(value)) throw fail('A list in [ ] is only for functions such as sum() and max().', tokens[Math.min(at, tokens.length) - 1].at);
    return value;
  };
  function choice() {
    const test = either();
    if (!take('?')) return test;
    const yes = choice();
    if (!take(':')) throw fail('After ? there must be two values with : between them.', peek()?.at ?? end);
    const no = choice();
    return number(test) ? yes : no;
  }
  function either() { let value = both(); while (takeName('or')) { const next = both(); value = number(value) || number(next) ? 1 : 0; } return value; }
  function both() { let value = sum(); while (takeName('and')) { const next = sum(); value = number(value) && number(next) ? 1 : 0; } return value; }
  function sum() {
    let value = product();
    for (let sign; (sign = take('+') || take('-'));) { const next = product(); value = total(number(value), sign.t === '+' ? number(next) : -number(next)); }
    return value;
  }
  function product() {
    let value = signed();
    for (let sign; (sign = take('*') || take('/') || take('%'));) {
      if (sign.t === '%' && isSign(peek())) notes.add(`% between two values is the remainder of a division. For percent write ${tokens[at - 2]?.t === 'number' ? `(${tokens[at - 2].text}%)` : 'brackets, such as (5%)'}.`);
      const next = signed();
      value = sign.t === '*' ? number(value) * number(next) : sign.t === '/' ? number(value) / number(next) : remainder(number(value), number(next));
    }
    return value;
  }
  function signed() {
    if (++depth > DEEPEST) throw fail('This expression has too many brackets or signs inside each other.', peek()?.at ?? end);
    try {
      if (take('-')) return -number(signed());
      if (take('+')) return number(signed());
      const token = peek(), fn = isFunction(token) && FUNCTIONS.get(token.v);
      // sin 30, √16
      if (fn && fn.least === 1 && fn.most <= 2 && tokens[at + 1] && tokens[at + 1].t !== '(') { at++; return use(token, [signed()]); }
      const base = marked();
      return take('^') ? number(base) ** number(signed()) : base;
    } finally { depth--; }
  }
  function marked() {
    let value = atom();
    for (;;) {
      const raised = take('raised');
      if (raised) value = number(value) ** raised.v;
      else if (take('!')) value = gamma(number(value) + 1);
      else if (isPercent(at)) {
        at++;
        value = number(value) / 100;
        notes.add('% after a value is a hundredth: 5% is 0.05, and 100 + 5% is 100.05.');
      } else return value;
    }
  }
  function values(close, opened, uses) {
    const list = [];
    if (take(close)) return list;
    do {
      const token = peek();
      if (uses && !list.length && isFunction(token) && tokens[at + 1]?.t !== '(') { at++; list.push(Object.assign((...given) => use(token, given), { takes: Math.max(FUNCTIONS.get(token.v).least, 1) })); } else list.push(choice());
    } while (take(',') || take(';'));
    if (!take(close)) throw unfinished(close, opened);
    return list;
  }
  const unfinished = (close, opened) => peek() ? unexpected(peek()) : fail(`The ${opened.text} is not closed. A ${close} is missing.`, opened.at);
  const unexpected = token => {
    const before = tokens[tokens.indexOf(token) - 1];
    if (startsValue(token) && endsValue(before)) return fail(`Write a sign such as * between "${before.text}" and "${token.text}".`, token.at);
    return fail(token.t === ')' || token.t === ']' ? `There is no opening bracket for this ${token.t}.` : `"${token.text}" cannot stand here.`, token.at);
  };
  function use(token, given) {
    const { run, least, most, lists, uses, shown = token.v } = FUNCTIONS.get(token.v), count = given.length;
    if (count < least || count > most) {
      const wanted = least === most ? ['', 'one value', 'two values', 'three values'][least] : most === Infinity ? 'at least one value' : least ? 'one or two values' : 'at most one value';
      const decimal = count > most && /^\d+,\d+$/.exec(sourceOf(token));
      const hint = (decimal ? ` Write decimals with a point: ${decimal[0].replace(',', '.')}.` : '') + (shown === 'round' && count === 2 ? ' To round to decimals, use roundTo(value, decimals).' : '');
      throw fail(`${shown}() takes ${wanted}, not ${count}.${hint}`, token.at);
    }
    if (token.v === 'log') notes.add(count > 1 ? 'The second value of log() is its base. With one value, log is base 10; ln is the natural logarithm.' : LOG_NOTE);
    if (uses && typeof given[0] !== 'function') throw fail(`${shown}() needs the name of a function first: ${uses}.`, token.at);
    if (!lists) given.forEach(number);
    // What a function inside of map() cannot do names its own place.
    try { return ((degrees && IN_DEGREES[token.v]) || run)(...given); } catch (error) { throw error.placed ? error : fail(error.message, token.at); }
  }
  // What stands in the brackets of a function that was just read
  const sourceOf = token => { const from = tokens.indexOf(token); return tokens.slice(from + 2, at - 1).map(part => part.text).join(''); };
  function atom() {
    const token = tokens[at++];
    if (!token) throw fail(`A value is missing after "${tokens.at(-1).text}".`, end);
    if (token.t === 'number') return token.v;
    if (token.t === '[') return values(']', token).flat();
    if (token.t === '(') {
      const value = choice();
      if (!take(')')) throw unfinished(')', token);
      return value;
    }
    if (token.t !== 'name' || isOperatorName(token)) {
      const before = tokens[at - 2];
      throw before && !endsValue(before) && token.t !== 'raised' ? fail(`A value is missing between "${before.text}" and "${token.text}".`, token.at) : unexpected(token);
    }
    if (peek()?.t === '(') {
      if (Object.hasOwn(CONSTANTS, token.v)) throw unexpected(peek());
      const fn = FUNCTIONS.get(token.v);
      if (!fn) throw fail(`There is no function ${token.text}().`, token.at);
      return use(token, values(')', tokens[at++], fn.uses));
    }
    if (Object.hasOwn(CONSTANTS, token.v)) return CONSTANTS[token.v];
    throw FUNCTIONS.has(token.v) ? fail(`${token.text} needs its values in brackets: ${token.text}(…).`, token.at) : fail(`"${token.text}" is not known here.`, token.at);
  }
  const value = choice();
  if (peek()) throw unexpected(peek());
  if (!Number.isFinite(number(value))) {
    const message = 'This expression has no result, or it is too large to show.';
    throw several ? fail(message, tokens[0].at) : new Error(message);
  }
  return shownNumber(value);
}

// Returns { results: [{ text, value }], notes }, one result for each expression. Throws an Error that says what is wrong
// and where.
export function calculate(input, { degrees = false } = {}) {
  const source = String(input).replace(/\r\n?/g, '\n');
  if (!source.trim()) throw new Error('Enter an expression, such as sqrt(64) + 2.');
  if (source.length > 5000) throw new Error('Shorten the expression to at most 5,000 characters.');
  const fail = (message, at) => {
    const before = source.slice(0, at).split('\n'), character = [...before.at(-1)].length + 1;
    return Object.assign(new Error(`${source.trim().includes('\n') ? `Line ${before.length}, character` : 'Character'} ${character}: ${message}`), { placed: true });
  };
  const notes = new Set(), tokens = readTokens(source, fail);
  tokens.filter(token => token.t !== 'line').forEach((token, i, all) => { token.before = all[i - 1]; });
  const parts = splitExpressions(readCommas(tokens, fail, notes), notes);
  if (!parts.length) throw new Error('Enter an expression, such as sqrt(64) + 2.');
  const results = parts.map(part => ({ text: source.slice(part[0].at, part.at(-1).at + part.at(-1).text.length).replace(/(?<!\s)\s*\n\s*/g, ' '), value: evaluate(part, { degrees, fail, notes, several: parts.length > 1 }) }));
  return { results, notes: [...notes] };
}
// What a calculator shows for several expressions
export const showResults = (results, notes) => ({
  text: results.map(({ text, value }) => `${text} = ${value}`).join('\n'),
  table: { headers: ['Expression', 'Result'], rows: results.map(({ text, value }) => [text, value]) },
  ...notes.length ? { note: notes.join(' ') } : {},
});
