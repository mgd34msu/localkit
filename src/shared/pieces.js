// Patterns for texts with parts such as "...", [...] and <!-- ... -->. Where a part has no end, a pattern alone looks for it up to
// the end of the text, and again from every place behind it where a part could begin. A long text then takes minutes.
// With these helpers each end is missed only once. The results are the same.

// The places of the groups named none0, none1 and so on among all the groups of a pattern
function markers(source) {
  const places = [];
  let count = 0;
  for (const [part, name] of source.matchAll(/\\[^]|\[(?:\\[^]|[^\]\\])*\]|\((?:\?<([a-z]\w*)>|(?!\?))/g)) if (part[0] === '(') { count++; if (/^none\d/.test(name)) places[name.slice(4)] = count; }
  return places;
}
/**
 * Reads texts with a pattern whose parts may lack their end. `build` gets a function closed(body, end) for these parts and
 * returns the source of the pattern. A body without its end has to reach up to the end of the text, as "[^"]* does. Where a body
 * can be read in several ways, `missing` matches the beginning of a part that has no end behind it.
 * Returns { all, replace }, which do what matchAll and replace do with the flag g.
 */
export function pieceReader(build, flags = '') {
  const known = new Map();
  const patternFor = open => {
    if (!known.has(open)) {
      let i = 0;
      const source = build((body, end, missing) => {
        const bit = i++, none = `(?<none${bit}>)`;
        return open >> bit & 1 ? `(?:(?!)${body})` : missing ? `(?:${body}${end}|${missing}${none})` : `(?:${body}(?:${end}|${none}))`;
      });
      known.set(open, { pattern: new RegExp(source, flags + 'g'), places: markers(source) });
    }
    return known.get(open);
  };
  function* all(text) {
    let open = 0, at = 0;
    while (at <= text.length) {
      const { pattern, places } = patternFor(open);
      pattern.lastIndex = at;
      const match = pattern.exec(text);
      if (!match) return;
      const missed = places.findIndex(place => place && match[place] !== undefined);
      // Nothing behind this place has the end that is missing here.
      if (missed >= 0) { open |= 1 << missed; at = match.index; continue; }
      at = pattern.lastIndex + (match[0] ? 0 : 1);
      yield Object.assign(match.filter((_, i) => !places.includes(i)), { index: match.index });
    }
  }
  const replace = (text, change) => {
    let out = '', from = 0;
    for (const match of all(text)) { out += text.slice(from, match.index) + (typeof change === 'string' ? change : change(...match, match.index)); from = match.index + match[0].length; }
    return out + text.slice(from);
  };
  return { all, replace };
}
/** The text with \0 as the first character of every `begin` that has no `end` behind it. All places stay the same. */
export function withoutOpen(text, begin, end) {
  const from = Math.max(0, text.lastIndexOf(end) - begin.length + 1);
  return text.slice(0, from) + text.slice(from).replaceAll(begin, '\0' + begin.slice(1));
}
/** HTML with \0 in place of the "<" of every tag without an end, where a ">" between quotes ends nothing. All places stay the same. */
export function withoutOpenTags(html) {
  const tag = /<(?!(?:script|style)\b)[a-z/]/iy, open = [];
  // From the end: whether a ">" follows, and whether one would if a quote of either kind ended here
  let ends = false, afterDouble = false, afterSingle = false, any = false;
  for (let at = html.length; at--;) {
    const code = html.charCodeAt(at);
    if (code === 62) ends = any = true;
    else if (code === 34) [ends, afterDouble] = [afterDouble, ends];
    else if (code === 39) [ends, afterSingle] = [afterSingle, ends];
    else if (code === 60 && !ends) {
      tag.lastIndex = at;
      // In <!doctype and <?xml quotes do not count, and a comment may lack its end.
      if (tag.test(html) || !any && /[!?]/.test(html[at + 1]) && !html.startsWith('<!--', at)) open.push(at);
    }
  }
  if (!open.length) return html;
  let out = '', from = 0;
  for (const at of open.reverse()) { out += html.slice(from, at) + '\0'; from = at + 1; }
  return out + html.slice(from);
}
