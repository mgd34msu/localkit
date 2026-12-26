// Counts the steps that a regular expression needs, so that a slow one is found without measuring time. Browsers and Node try
// one possibility after the other, and this does the same with a counter. The result is the same on every computer.

// Reads a pattern into a tree. A "set" is everything that reads one character; the browser itself says which ones fit.
export function parsePattern(source, flags = '') {
  const unicode = /[uv]/.test(flags), chars = unicode ? [...source] : source.split(''), groups = [], names = {}, sets = [];
  let at = 0, modes = flags.replace(/[^imsuv]/g, '');
  const fits = new Map();
  const set = text => {
    const key = `${modes}:${text}`;
    if (!fits.has(key)) {
      const known = new Map(), own = new RegExp(`^(?:${text})$`, modes.replace('m', ''));
      const node = { type: 'set', text, fits: char => known.get(char) ?? (known.set(char, own.test(char)), known.get(char)) };
      fits.set(key, node);
      sets.push(node);
    }
    return fits.get(key);
  };
  const take = pattern => {
    const found = new RegExp(pattern.source, 'y' + (unicode ? 'u' : ''));
    const rest = chars.slice(at, at + 80).join(''), match = found.exec(rest);
    if (match) at += unicode ? [...match[0]].length : match[0].length;
    return match;
  };
  const alternatives = () => {
    const items = [sequence()];
    while (chars[at] === '|') { at++; items.push(sequence()); }
    return items.length > 1 ? { type: 'any', items } : items[0];
  };
  const sequence = () => {
    const items = [];
    while (at < chars.length && chars[at] !== '|' && chars[at] !== ')') {
      let node = atom();
      const count = take(/([*+?]|\{(\d+)(?:(,)(\d*))?\})(\??)/);
      if (count) {
        const [, sign, least, comma, most, lazy] = count;
        const [min, max] = sign === '*' ? [0, Infinity] : sign === '+' ? [1, Infinity] : sign === '?' ? [0, 1] : [Number(least), comma ? (most ? Number(most) : Infinity) : Number(least)];
        node = { type: 'repeat', min, max, lazy: Boolean(lazy), body: node };
      }
      items.push(node);
    }
    return { type: 'all', items };
  };
  const close = node => { if (chars[at++] !== ')') throw new Error(`No ")" at ${at} in ${source}`); return node; };
  const atom = () => {
    const char = chars[at];
    if (char === '^' || char === '$') { at++; return { type: 'edge', kind: char, lines: modes.includes('m') }; }
    if (char === '(') {
      const look = take(/\(\?(<?)([=!])/);
      if (look) return close({ type: 'look', back: Boolean(look[1]), not: look[2] === '!', body: alternatives() });
      const local = take(/\(\?([ims]*)(?:-([ims]+))?:/);
      if (local) {
        const before = modes;
        modes = [...new Set(modes + local[1])].filter(mode => !local[2]?.includes(mode)).join('');
        const body = alternatives();
        modes = before;
        return close(body);
      }
      const name = take(/\(\?<([^>]+)>/)?.[1], number = groups.push(null);
      if (!name) at++; else names[name] = number;
      return close({ type: 'group', number, body: alternatives() });
    }
    if (char === '[') {
      const from = at;
      for (let depth = 0; ;) {
        const next = chars[at++];
        if (next === undefined) throw new Error(`No "]" in ${source}`);
        if (next === '\\') at++;
        else if (next === '[' && (!depth || flags.includes('v'))) depth++;
        else if (next === ']' && !--depth) break;
      }
      return set(chars.slice(from, at).join(''));
    }
    if (char === '\\') {
      const edge = take(/\\([bB])/);
      if (edge) return { type: 'edge', kind: edge[1] };
      const again = take(/\\(?:([1-9]\d*)|k<([^>]+)>)/);
      if (again) return { type: 'again', number: again[1] && Number(again[1]), name: again[2] };
      return set(take(/\\(?:[pP]\{[^}]*\}|u\{[^}]*\}|u[\dA-Fa-f]{4}|x[\dA-Fa-f]{2}|c[A-Za-z]|[^])/)[0]);
    }
    at++;
    return set(/[{}\]/]/.test(char) ? `\\${char}` : char);
  };
  const tree = alternatives();
  if (at < chars.length) throw new Error(`Cannot read ${source} at ${at}`);
  return { tree, groups: groups.length, names, sets, unicode };
}

// Makes a matcher from the tree: match(text) gives [start, end] of the first match from `from` on, and counts in `steps`.
// Limits such as {1,253} make the time longer but do not make it grow, so they can be shortened with `most`.
export function makeMatcher({ tree, groups, names, unicode }, most = Infinity) {
  let text = [], steps = 0, limit = Infinity;
  const caught = new Array(groups + 1).fill(null), short = count => (count === Infinity ? count : Math.min(count, most));
  const word = /\w/, isWord = at => at >= 0 && at < text.length && word.test(text[at]), line = char => char === '\n' || char === '\r' || char === '\u2028' || char === '\u2029';
  const step = () => { if (++steps > limit) throw limitReached; };
  const build = (node, back, next) => {
    if (node.type === 'set') {
      const { fits } = node;
      return back ? at => { step(); return at > 0 && fits(text[at - 1]) ? next(at - 1) : -1; } : at => { step(); return at < text.length && fits(text[at]) ? next(at + 1) : -1; };
    }
    if (node.type === 'all') return (back ? node.items : [...node.items].reverse()).reduce((after, item) => build(item, back, after), next);
    if (node.type === 'any') {
      const ways = node.items.map(item => build(item, back, next));
      return at => { for (const way of ways) { step(); const end = way(at); if (end >= 0) return end; } return -1; };
    }
    if (node.type === 'edge') {
      const { kind, lines } = node;
      const holds = kind === '^' ? at => !at || lines && line(text[at - 1]) : kind === '$' ? at => at === text.length || lines && line(text[at]) : at => (isWord(at - 1) !== isWord(at)) === (kind === 'b');
      return at => { step(); return holds(at) ? next(at) : -1; };
    }
    if (node.type === 'group') {
      const starts = [], { number } = node;
      const body = build(node.body, back, at => {
        const before = caught[number], from = starts.pop();
        caught[number] = back ? [at, from] : [from, at];
        const end = next(at);
        if (end < 0) { caught[number] = before; starts.push(from); }
        return end;
      });
      return at => { starts.push(at); const end = body(at); if (end < 0) starts.pop(); return end; };
    }
    if (node.type === 'again') return at => {
      const [from, to] = caught[node.number ?? names[node.name]] ?? [0, 0], size = to - from;
      const start = back ? at - size : at;
      if (start < 0 || start + size > text.length) return -1;
      for (let i = 0; i < size; i++) { step(); if (text[from + i] !== text[start + i]) return -1; }
      return next(back ? start : at + size);
    };
    if (node.type === 'look') {
      const body = build(node.body, node.back, at => at);
      return at => { step(); const before = [...caught], holds = body(at) >= 0; if (node.not) caught.splice(0, caught.length, ...before); return holds === node.not ? -1 : next(at); };
    }
    const { lazy } = node, min = short(node.min), max = short(node.max);
    if (node.body.type === 'set') {
      const { fits } = node.body, way = back ? -1 : 1, char = back ? at => text[at - 1] : at => text[at];
      return at => {
        let count = 0;
        const more = () => { step(); const next = char(at); if (next === undefined || !fits(next)) return false; at += way; count++; return true; };
        while (count < min) if (!more()) return -1;
        if (lazy) for (;;) { const end = next(at); if (end >= 0) return end; if (count >= max || !more()) return -1; }
        while (count < max && more());
        for (;;) { step(); const end = next(at); if (end >= 0) return end; if (count-- <= min) return -1; at -= way; }
      };
    }
    let count = 0, last = -1;
    const attempt = at => {
      step();
      const again = () => (count < max ? body(at) : -1), on = () => {
        if (count < min) return -1;
        const before = [count, last], end = next(at);
        [count, last] = before;
        return end;
      };
      const first = lazy ? on() : again();
      return first >= 0 ? first : lazy ? again() : on();
    };
    const body = build(node.body, back, at => {
      if (at === last && count >= min) return -1;
      const before = [count, last];
      count++;
      last = at;
      const end = attempt(at);
      [count, last] = before;
      return end;
    });
    return at => { const before = [count, last]; count = 0; last = at; const end = attempt(at); [count, last] = before; return end; };
  };
  const limitReached = new Error('Too many steps'), start = build(tree, false, at => at);
  const read = (value, most = Infinity) => { text = unicode ? [...value] : value.split(''); steps = 0; limit = most; };
  const matchFrom = (from, sticky) => {
    for (let at = from; at <= text.length; at++) { caught.fill(null); const end = start(at); if (end >= 0) return [at, end]; if (sticky) break; }
    return null;
  };
  return {
    match: (value, from = 0, sticky = false) => { read(value); return matchFrom(from, sticky); },
    // The steps for the whole text: `every` reads on after each match, as replace and matchAll do.
    steps: (value, { every = false, sticky = false } = {}, most) => {
      read(value, most);
      try {
        for (let from = 0; ;) { const found = matchFrom(from, sticky); if (!found || !every) break; from = found[1] > found[0] ? found[1] : found[1] + 1; if (from > text.length) break; }
      } catch (error) { if (error !== limitReached && !(error instanceof RangeError)) throw error; return Infinity; }
      return steps;
    },
  };
}
