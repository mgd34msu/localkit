import { text, number, choice, toggle, tool } from './schema.js';

export const tools = {};
const limits = {
  'X post': 280, 'Instagram caption': 2200, 'LinkedIn post': 3000, 'TikTok caption': 2200,
  'YouTube title': 100, 'YouTube description': 5000, 'SEO description': 160, 'SMS (GSM-7)': 160,
};
tools['social-character-counter'] = tool('Compare copy length with common social post and title limits.', [text()], ({ input }) => {
  const used = [...input].length;
  return { stats: { Characters: used, Words: input.trim() ? input.trim().split(/\s+/).length : 0 }, table: { headers: ['Platform', 'Limit', 'Remaining'], rows: Object.entries(limits).map(([platform, limit]) => [platform, limit, limit - used]) } };
}, { live: true });
for (const id of ['caption-formatter', 'line-break-formatter']) {
  tools[id] = tool('Clean captions and preserve intentional blank lines.', [text(), toggle('invisible', 'Protect blank lines with an invisible separator', id === 'line-break-formatter'), toggle('hashtags', 'Move hashtags to the bottom')], ({ input, invisible, hashtags }) => {
    let output = input.trim().replace(/\r\n?/g, '\n').replace(/[\t ]+$/gm, '');
    if (hashtags) {
      const tags = [...new Set(output.match(/#[\p{L}\p{N}_]+/gu) || [])];
      output = output.replace(/#[\p{L}\p{N}_]+/gu, '').replace(/ +$/gm, '').trim() + (tags.length ? '\n\n' + tags.join(' ') : '');
    }
    return invisible ? output.split('\n').map(line => line.trim() ? line : '\u2063').join('\n') : output;
  }, { live: true });
}
tools['hashtag-formatter'] = tool('Normalize a tag list and remove duplicate hashtags.', [text('input', 'List of tags'), choice('separator', 'Join with', ['Spaces', 'New lines']), toggle('lowercase', 'Lowercase')], ({ input, separator, lowercase }) => {
  const tags = (input.match(/[#\p{L}\p{N}_]+/gu) || []).map(value => value.replaceAll('#', '')).filter(Boolean);
  return [...new Map(tags.map(value => [value.toLowerCase(), '#' + (lowercase ? value.toLowerCase() : value)])).values()].join(separator === 'Spaces' ? ' ' : '\n');
}, { live: true });
tools['thread-splitter'] = tool('Break a long post into a numbered thread with a chosen limit.', [text(), number('limit', 'Characters per post', 280, { min: 16, max: 10000 }), toggle('numbered', 'Number each post', true)], ({ input, limit, numbered }) => {
  const words = input.trim().split(/\s+/).filter(Boolean);
  const max = limit - (numbered ? 12 : 0);
  const count = value => [...value].length;
  const posts = [];
  let current = '';
  for (const word of words) {
    const parts = [...word];
    if (current && count(current) + parts.length + 1 > max) { posts.push(current); current = ''; }
    while (parts.length > max) posts.push(parts.splice(0, max).join(''));
    if (parts.length) current += (current ? ' ' : '') + parts.join('');
  }
  if (current) posts.push(current);
  return { stats: { Posts: posts.length }, text: posts.map((post, i) => numbered ? `${i + 1}/${posts.length} ${post}` : post).join('\n\n') };
}, { live: true });
