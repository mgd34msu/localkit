// The time limit starts when the page hears this.
self.postMessage({ part: 'ready' });
self.onmessage = ({ data: { input, pattern, flags, replacement, mode } }) => {
  try {
    const regex = new RegExp(pattern, flags);
    if (mode === 'Split') return self.postMessage({ output: JSON.stringify(input.split(regex), null, 2) });
    if (mode === 'Replace') return self.postMessage({ output: input.replace(regex, replacement) });
    const matches = regex.global ? Array.from(input.matchAll(regex), match => ({ index: match.index, match: match[0], groups: match.slice(1), named: match.groups })) :
      [regex.exec(input)].filter(Boolean).map(match => ({ index: match.index, match: match[0], groups: match.slice(1), named: match.groups }));
    self.postMessage({ output: { stats: { Matches: matches.length }, text: JSON.stringify(matches, null, 2) } });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
