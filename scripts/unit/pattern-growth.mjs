// Finds texts for which the time of a regular expression grows with the square of their length, or faster.
import { makeMatcher, parsePattern } from './pattern-steps.mjs';

const usual = [...'aZ09 _-.,:/\'"<>()=@#%&;+*\\é漢', '\n', '\t', '\r', '\0', '\u00a0', '\u0301'];
// Limits such as {1,253} make the time longer, but it does not grow with the text. They count as LIMIT here.
const LENGTH = 30, LIMIT = 6, SEARCHED = 800, WORK = 40000;

// The parts of the pattern that read one character, and which of them can follow which. `follow` also holds the ways of repeats
// with a limit, `open` only those of repeats without one. `first` can begin a match anywhere, `begin` only at the start of the text.
const lineBreak = { type: 'set', fits: char => char === '\n' };
function readWays(tree) {
  const nodes = [], follow = [], open = [], none = new Set(), nothing = { first: none, begin: none, last: none, empty: false, emptyAtStart: false };
  const link = (from, to, isOpen) => { for (const a of from) for (const b of to) { follow[a].add(b); if (isOpen) open[a].add(b); } };
  const both = (...sets) => new Set(sets.flatMap(set => [...set]));
  const read = node => {
    if (node.type === 'set') { const at = new Set([nodes.push(node) - 1]); follow.push(new Set()); open.push(new Set()); return { ...nothing, first: at, last: at }; }
    if (node.type === 'group') return read(node.body);
    if (node.type === 'any') return node.items.map(read).reduce((a, b) => ({ first: both(a.first, b.first), begin: both(a.begin, b.begin), last: both(a.last, b.last), empty: a.empty || b.empty, emptyAtStart: a.emptyAtStart || b.emptyAtStart }));
    if (node.type === 'all') return node.items.map(item => read(item)).reduce((a, b) => {
      link(a.last, b.first, true);
      return {
        first: a.empty ? both(a.first, b.first) : a.first, begin: both(a.begin, a.empty ? b.begin : none, a.emptyAtStart ? both(b.first, b.begin) : none),
        last: b.empty ? both(a.last, b.last) : b.last, empty: a.empty && b.empty, emptyAtStart: (a.empty || a.emptyAtStart) && (b.empty || b.emptyAtStart) && !(a.empty && b.empty),
      };
    }, { ...nothing, empty: true });
    // What stands in a lookahead is read from the same place on, and then the reading ends there.
    if (node.type === 'look' && !node.back) { const { first, begin } = read(node.body); return { ...nothing, first, begin, empty: true }; }
    if (node.type === 'repeat') { const body = read(node.body); if (node.max > 1) link(body.last, body.first, node.max === Infinity); return { ...body, empty: body.empty || !node.min }; }
    // A lookbehind reads what stands in front, so that it can be there or belong to what was read before.
    if (node.type === 'look' && !node.not) return { ...read(node.body), empty: true };
    // The start of a line reads the line break in front of it.
    if (node.type === 'edge' && node.kind === '^') return { ...(node.lines ? read(lineBreak) : nothing), emptyAtStart: true };
    if (node.type === 'edge' && !node.lines && node.kind === '$') return nothing;
    return { ...nothing, empty: true };
  };
  const { first, begin } = read(tree);
  return { nodes, follow: follow.map(set => [...set]), open: open.map(set => [...set]), first: [...first], begin: [...begin], known: new Map(), work: 0 };
}

// One part of each circle that the pattern can go round any number of times
function circles({ open }) {
  const found = [], seen = new Set();
  for (let start = 0; start < open.length; start++) {
    if (seen.has(start)) continue;
    const reached = new Set(), waiting = [...open[start]];
    while (waiting.length) { const at = waiting.pop(); if (!reached.has(at)) { reached.add(at); waiting.push(...open[at]); } }
    if (!reached.has(start)) continue;
    const members = [...reached].filter(at => { const back = new Set(), more = [...open[at]]; while (more.length) { const next = more.pop(); if (!back.has(next)) { back.add(next); more.push(...open[next]); } } return back.has(start); });
    for (const at of members) seen.add(at);
    found.push(members);
  }
  return found;
}
// The shortest text that leads several readers at once from their places to others. A reader is a part of the pattern, or it
// waits: FREE can begin a match at any time, and BEFORE is the start of the text.
const FREE = -1, BEFORE = -2;
function sharedText(ways, chars, from, isThere) {
  const { nodes, follow, first, begin, known } = ways;
  const next = (at, char) => {
    const key = at + char;
    if (!known.has(key)) known.set(key, (at === FREE ? [FREE, ...first] : at === BEFORE ? [FREE, ...first, ...begin] : follow[at]).filter(to => to < 0 || nodes[to].fits(char)));
    return known.get(key);
  };
  const steps = [{ places: from }], seen = new Set();
  for (let i = 0; i < steps.length && i < SEARCHED && ways.work < WORK; i++) {
    const { places } = steps[i];
    for (const char of chars) {
      const all = places.map(at => next(at, char));
      if (all.some(to => !to.length)) continue;
      let to = [[]];
      for (const some of all) { to = to.flatMap(way => some.map(place => [...way, place])); if (to.length > 60) to.length = 60; }
      ways.work += 1 + to.length;
      for (const there of to) {
        if (isThere(there)) { let text = char; for (let step = steps[i]; step.char !== undefined; step = steps[step.before]) text = step.char + text; return text; }
        const name = there.join();
        if (!seen.has(name)) { seen.add(name); steps.push({ places: there, char, before: i }); }
      }
    }
  }
  return null;
}
// The shortest text that leads round the circle of `p` in two different ways. The third reader only remembers that they differed.
const doubleWay = (ways, chars, p) => {
  for (const other of ways.follow[p]) for (const char of chars) if (ways.nodes[other].fits(char)) for (const second of ways.follow[p]) if (second !== other && ways.nodes[second].fits(char)) {
    const rest = other === p && second === p ? '' : sharedText(ways, chars, [other, second], to => to[0] === p && to[1] === p);
    if (rest !== null) return char + rest;
  }
  return null;
};
const same = (a, b) => a.every((value, i) => value === b[i]);

// A short text that the part of a pattern fits, as well as that can be told without trying.
const example = node => node.type === 'set' ? node.example : node.type === 'all' ? node.items.map(example).join('')
  : node.type === 'any' ? node.items.map(example).reduce((a, b) => (b.length && b.length < a.length || !a.length ? b : a)) : node.type === 'group' ? example(node.body)
  : node.type === 'repeat' ? example(node.body).repeat(Math.min(node.min, LIMIT)) : '';
// The repeats without a limit, each with a text that leads to it and a text for everything behind it.
function openRepeats(node, before = '', behind = '', found = []) {
  const shown = (part, i, parts) => (part.type !== 'look' || part.not || !part.back && parts.slice(i + 1).some(next => next.type !== 'look') ? example(part) : example(part.body));
  if (node.type === 'all') node.items.forEach((item, i) => openRepeats(item, before + node.items.slice(0, i).map(shown).join(''), node.items.slice(i + 1).map(example).join('') + behind, found));
  else if (node.type === 'any') node.items.forEach(item => openRepeats(item, before, behind, found));
  else if (node.body) {
    if (node.type === 'repeat' && node.max === Infinity) found.push({ node, before, body: example(node.body), behind });
    openRepeats(node.body, before, behind, found);
  }
  return found;
}

const hasOpenRepeat = node => node.type === 'repeat' && node.max === Infinity || (node.items ?? (node.body ? [node.body] : [])).some(hasOpenRepeat);
// Texts that could need much time, each as [before, repeated, behind]. What repeats is a text that leads round a circle of the
// pattern and also into it: then a reading begins at every repeat, and each of them reads to the end.
export function growingTexts(parsed) {
  const { tree, sets } = parsed, own = sets.flatMap(({ text }) => [...text.replace(/\\(?:[pP]\{[^}]*\}|u\{[^}]*\}|u[\dA-Fa-f]{4}|x[\dA-Fa-f]{2}|.)|[[\]^]/gs, '')]);
  if (!hasOpenRepeat(tree)) return { texts: [], chars: [] };
  // Characters that fit exactly the same parts of the pattern behave the same, so one of each kind is enough.
  const kinds = new Map();
  for (const char of new Set([...usual, ...own])) {
    if (!parsed.unicode && char.length > 1) continue;
    const kind = sets.map(({ fits }) => (fits(char) ? 1 : 0)).join('') + (/\w/.test(char) ? 'w' : '') + (char === '\n' ? 'n' : '');
    if (!kinds.has(kind)) kinds.set(kind, char);
  }
  const chars = [...kinds.values()], strange = chars.find(char => sets.every(({ fits }) => !fits(char))) ?? '\0';
  for (const set of sets) set.example = chars.find(char => set.fits(char)) ?? set.text.replace(/^\\/, '').slice(0, 1);
  const repeats = openRepeats(tree), texts = new Map(), add = (before, repeated, ...ends) => {
    if (repeated) for (const end of new Set(['', strange, '\n', ...ends])) texts.set(`${before}\u0001${repeated}\u0001${end}`, [before, repeated, end]);
  };
  const ways = readWays(tree), rounds = circles(ways);
  const fitting = (members, chars) => chars.filter(char => members.some(at => ways.nodes[at].fits(char)));
  for (const members of rounds) {
    const [p] = members, round = fitting(members, chars), lead = sharedText(ways, chars, [BEFORE], to => to[0] === p) ?? '';
    if (ways.first.length) for (const order of [round, round.toReversed()]) {
      const text = sharedText(ways, order, [FREE, p], to => to[0] === p && to[1] === p);
      add('', text);
      // With a space behind it, it can also be a word of its own.
      if (/\w\w/.test(text)) add('', text + ' ');
    }
    // Two ways round the same circle, or from one circle into another with the same text
    add(lead, doubleWay(ways, round, p));
    for (const others of rounds) if (others !== members) for (const q of others.slice(0, 2)) add(lead, sharedText(ways, fitting(others, round), [p, p, q], to => same(to, [p, q, q])));
  }
  for (const { node, before, body, behind } of repeats) {
    for (const char of node.body.type === 'set' ? chars.filter(char => node.body.fits(char)).slice(0, 4) : []) { add(before, char, behind); add('', before + char); }
    add('', before + body, behind);
    add('', before, behind);
    add(before, body, behind);
    add('', before + body + behind.slice(0, -1));
  }
  return { texts: [...texts.values()], chars };
}

// How much of the time grows with the square: about 0.5 for a pattern that reads the rest of the text from every character on.
// Ends as soon as the rate is above `enough`.
export function growth(source, flags, { every = /g/.test(flags), pairs = false, most = LIMIT, enough = Infinity } = {}) {
  const parsed = parsePattern(source, flags), matcher = makeMatcher(parsed, most), { texts, chars } = growingTexts(parsed), sticky = flags.includes('y');
  if (pairs && texts.length) for (const a of chars) for (const b of chars) texts.push(['', a === b ? a : a + b, ''], ['', a + b, '\0'], [a, b, a]);
  let worst = { rate: 0 };
  for (const [before, repeated, behind] of texts) {
    const rateFor = least => {
      const count = Math.max(4, Math.ceil(least / repeated.length)), size = count * repeated.length;
      const [one, two, three] = [1, 2, 3].map(times => matcher.steps(before + repeated.repeat(count * times) + behind, { every, sticky }, 400000));
      return three === Infinity ? Infinity : (three - 2 * two + one) / (2 * size * size);
    };
    let rate = rateFor(LENGTH);
    // What a lookbehind with a limit reads also grows at first, but not in a longer text.
    if (rate > 0.002 && rate < 0.3) rate = rateFor(LENGTH * 6);
    if (rate > worst.rate) worst = { rate, text: [before, repeated, behind] };
    if (worst.rate > enough) break;
  }
  return worst;
}
