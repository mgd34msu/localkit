import { text, field, files, number, choice, toggle, tool, download, asHex } from './schema.js';
import { digest } from '../shared/crypto.js';
import { checkMarkup } from '../shared/markup-depth.js';
import { withFileText } from '../shared/decode.js';
import { countCharacters, countWords } from '../shared/words.js';

// These parts load with the first run that uses them, because every page loads this file.
let readLocal, writeCalendar;
const needIcs = async () => { ({ readLocal, writeCalendar } = await import('../shared/ics.js')); };
let readLink;
const needPageLink = async () => { ({ readLink } = await import('../shared/page-link.js')); };
let findHashtags, limitsUsed, smsInfo, splitThread;
const needSocialText = async () => { ({ findHashtags, limitsUsed, smsInfo, splitThread } = await import('../shared/social-text.js')); };

export const tools = {};
tools['social-character-counter'] = tool('Compare copy length with common social post and title limits.', [text()], async ({ input }) => {
  await needSocialText();
  const sms = smsInfo(input);
  const rows = limitsUsed(input).map(([platform, used, limit]) => [platform, limit, limit - used]);
  // Text messages have their own way of counting.
  rows.push([sms.encoding === 'GSM-7' ? 'SMS (GSM-7)' : 'SMS (Unicode)', sms.limit, sms.limit - sms.units]);
  return { stats: { Characters: countCharacters(input), Words: countWords(input), ...(sms.parts > 1 ? { 'SMS messages': sms.parts } : {}) }, table: { headers: ['Platform', 'Limit', 'Remaining'], rows } };
}, { live: true });
for (const [id, about] of Object.entries({
  'caption-formatter': 'Tidy a social post: trim line ends, keep blank lines and move the hashtags to the bottom if wanted.',
  'line-break-formatter': 'Keep the blank lines of an Instagram caption or bio by filling them with an invisible character.',
})) {
  tools[id] = tool(about, [text(), toggle('invisible', 'Protect blank lines with an invisible separator', id === 'line-break-formatter'), toggle('hashtags', 'Move hashtags to the bottom')], async ({ input, invisible, hashtags }) => {
    await needSocialText();
    let output = input.trim().replace(/\r\n?/g, '\n').replace(/(?<![\t ])[\t ]+$/gm, '');
    if (hashtags) {
      const found = findHashtags(output);
      const tags = [...new Set(found.map(tag => tag.text))];
      for (const { index, length } of found.reverse()) {
        // A tag takes one of the spaces around it along, so that none are left doubled.
        let start = index, end = index + length;
        if (output[start - 1] === ' ' && /^\s?$/.test(output[end] ?? '')) start--;
        else if (/^\n?$/.test(output[start - 1] ?? '') && output[end] === ' ') end++;
        output = output.slice(0, start) + output.slice(end);
      }
      output = output.replace(/(?<![\t ])[\t ]+$/gm, '').trim() + (tags.length ? '\n\n' + tags.join(' ') : '');
    }
    return invisible ? output.split('\n').map(line => line.trim() ? line : '\u2063').join('\n') : output;
  }, { live: true });
}
tools['hashtag-formatter'] = tool('Turn a list of words into hashtags and remove duplicates.', [text('input', 'List of tags'), choice('separator', 'Join with', ['Spaces', 'New lines']), toggle('lowercase', 'Lowercase')], ({ input, separator, lowercase }) => {
  // Every word of the list becomes a tag, with its vowel signs, accents and joiners.
  const tags = (input.normalize('NFC').match(/[#\p{L}\p{N}_][#\p{L}\p{M}\p{N}_\u200c\u200d]*/gu) || []).map(value => value.replaceAll('#', '').replace(/^[\p{M}\u200c\u200d]+|[\u200c\u200d]+$/gu, '')).filter(Boolean);
  return [...new Map(tags.map(value => [value.toLowerCase(), '#' + (lowercase ? value.toLowerCase() : value)])).values()].join(separator === 'Spaces' ? ' ' : '\n');
}, { live: true });
tools['hashtag-analytics'] = tool('Rank hashtags by frequency in a block of social copy.', [text('input', 'Social copy', '#offline tools for #pdf and #images. More #offline notes and #privacy thoughts.')], async ({ input }) => {
  await needSocialText();
  const tags = findHashtags(input.normalize('NFC')).map(tag => tag.text);
  const counts = new Map();
  for (const tag of tags) { const key = tag.toLowerCase(); counts.set(key, (counts.get(key) || 0) + 1); }
  const rows = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([tag, count]) => [tag, count]);
  const stats = { Hashtags: tags.length, Unique: counts.size };
  // The next step of a recipe gets an empty text, not the sentence.
  return rows.length ? { stats, table: { headers: ['Hashtag', 'Count'], rows }, text: rows.map(([tag]) => tag).join(' ') } : { stats, text: '', note: 'No hashtags were found.' };
}, { live: true });
tools['alt-text-checker'] = tool('Flag images with missing or empty alt text in an HTML file.', [text('input', 'HTML', '<img src="chart.png">\n<img src="logo.png" alt="LocalKit logo">\n<img src="photo.jpg" alt="">'), files('.html,.htm', false, 'Open HTML file')], withFileText(async ({ input }) => {
  checkMarkup(input);
  const doc = new DOMParser().parseFromString(input, 'text/html');
  const images = [...doc.querySelectorAll('img')];
  if (!images.length) throw new Error('No <img> elements were found in this HTML.');
  const rows = images.map((image, index) => {
    const alt = image.getAttribute('alt');
    const status = alt === null ? 'Missing alt' : alt.trim() === '' ? (image.getAttribute('role') === 'presentation' || image.getAttribute('aria-hidden') === 'true' ? 'Decorative (ok)' : 'Empty alt') : 'OK';
    return [index + 1, image.getAttribute('src') || '(no src)', status === 'OK' ? alt.slice(0, 60) : status];
  });
  const problems = rows.filter(row => row[2] === 'Missing alt' || row[2] === 'Empty alt').length;
  return { stats: { Images: images.length, Problems: problems }, table: { headers: ['#', 'Source', 'Alt / status'], rows } };
}));
const escapeHtml = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
tools['link-in-bio-generator'] = tool('Build a one-page site with your picture, bio and links, like Linktree, as a single HTML file.', [field('name', 'Name', 'Ada Lovelace'), field('handle', 'Handle', '@ada'), text('bio', 'Bio', 'Building offline tools.'), text('links', 'Links as Label | URL per line', 'Website | https://example.local\nCode | https://github.com/example'), field('accent', 'Accent color', '#7c5cff'), files('image/*,.png,.jpg,.jpeg,.webp,.svg', false, 'Avatar image (optional)', 'logoImage'), files('image/*,.png,.jpg,.jpeg,.webp', false, 'Background image (optional)', 'backgroundImage'), field('footerText', 'Footer text (optional)')], async ({ name, handle, bio, links, accent, logoImage, backgroundImage, footerText }) => {
  const [{ pictureKind }, { mendedPNG }, { steadyDrawing }, { svgText }] = await Promise.all([import('../shared/pdf-image.js'), import('../shared/png-mend.js'), import('../shared/svg-frame.js'), import('../shared/pictures.js'), needPageLink()]);
  const accentValue = CSS.supports('color', accent) ? accent : '#7c5cff';
  const dataUrl = async list => {
    const file = list?.[0];
    if (!file) return '';
    let bytes = new Uint8Array(await file.arrayBuffer());
    // Visitors open the page in every browser, and some draw such pictures with parts missing.
    if (pictureKind(bytes) === 'image/png') bytes = await mendedPNG(bytes).catch(() => null) ?? bytes;
    else if (file.type === 'image/svg+xml') bytes = new TextEncoder().encode(await steadyDrawing(await svgText(file)));
    let binary = '';
    for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    return `data:${file.type || 'image/png'};base64,${btoa(binary)}`;
  };
  const [logoUrl, backgroundUrl] = await Promise.all([dataUrl(logoImage), dataUrl(backgroundImage)]);
  const linkList = [], skipped = [], added = [], relative = [], unused = [];
  links.split(/\r?\n/).forEach((line, index) => {
    if (!line.trim()) return;
    const [label, url, ...more] = line.split('|').map(part => part.trim());
    const link = !label || !url ? { reason: 'needs a label and an address with "|" between them.' } : readLink(url);
    if (link.reason) { skipped.push({ input: `Line ${index + 1}: ${line.trim()}`, reason: link.reason }); return; }
    if (more.join('')) unused.push(`"${more.join(' | ')}" for ${label}`);
    if (link.added) added.push(`${link.added} for ${label}`);
    if (link.relative && !link.href.startsWith('#')) relative.push(`${label} (${link.href})`);
    linkList.push(`<a href="${escapeHtml(link.href)}">${escapeHtml(label)}</a>`);
  });
  if (!linkList.length) throw new Error(`Enter at least one "Label | URL" line.${skipped.length ? ` ${skipped[0].input} – ${skipped[0].reason}` : ''}`);
  const named = list => list.slice(0, 5).join(', ') + (list.length > 5 ? ` and ${list.length - 5} more` : '');
  const notes = [accentValue !== accent && accent.trim() ? `"${accent}" is not a color, so the page uses ${accentValue}.` : '', unused.length ? `Left out behind the second "|": ${named(unused)}.` : '', added.length ? `Added to the addresses: ${named(added)}.` : '',
    relative.length ? `These links lead to files that must lie next to the page: ${named(relative)}.` : ''];
  const initial = escapeHtml([...name.trim()][0]?.toUpperCase() || '?');
  const avatar = logoUrl ? `<img class="avatar" src="${logoUrl}" alt="">` : `<div class="avatar">${initial}</div>`;
  const backgroundStyle = backgroundUrl ? `body::before{content:"";position:fixed;inset:0;background:url("${backgroundUrl}") center/cover no-repeat;opacity:.18;z-index:-1}` : '';
  const footer = (footerText || '').trim() ? `<footer>${escapeHtml(footerText.trim())}</footer>` : '';
  const html = `<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(name)}</title><style>body{font-family:system-ui,sans-serif;background:#101512;color:#eef;margin:0;display:flex;justify-content:center;padding:48px 16px}${backgroundStyle}main{max-width:420px;width:100%;text-align:center;position:relative}.avatar{width:88px;height:88px;border-radius:50%;background:${accentValue};display:flex;align-items:center;justify-content:center;font-size:2.2rem;font-weight:700;margin:0 auto 16px;object-fit:cover}h1{margin:0;font-size:1.4rem}.handle{opacity:.7;margin:4px 0 8px}p{opacity:.85}a{display:block;background:#1d2320;color:#fff;text-decoration:none;padding:14px 18px;border-radius:12px;margin:10px 0;border:1px solid #333}a:hover{background:${accentValue}}footer{margin-top:32px;opacity:.6;font-size:.85rem}</style></head>\n<body><main>${avatar}<h1>${escapeHtml(name)}</h1><div class="handle">${escapeHtml(handle)}</div><p>${escapeHtml(bio)}</p>\n${linkList.join('\n')}\n${footer}</main></body>\n</html>\n`;
  // <base> keeps a click on a link from replacing the preview with an error page.
  return { preview: html.replace('<head>', '<head><base target="_blank">'), text: html, skipped, note: notes.filter(Boolean).join(' ') || undefined, files: [download('index.html', html, 'text/html')] };
});
tools['content-calendar'] = tool('Turn "date | platform | idea" lines into a table and an .ics reminder file.', [text('input', 'Plan lines', '2026-01-05 | Instagram | Post the offline reel\n2026-01-07 | X | Thread: five tools\n2026-01-12 | LinkedIn | Launch note')], async ({ input }) => {
  await needIcs();
  const rows = [], skipped = [];
  input.split(/\r?\n/).forEach((line, index) => {
    if (!line.trim()) return;
    // An idea may contain "|" itself.
    const [first, platform, ...rest] = line.split('|');
    const parts = /^(\d{4})([-/.])(\d\d?)\2(\d\d?)(?!\d)(.*)$/.exec(first.trim()), behind = parts?.[5].trim();
    const date = parts && [parts[1], parts[3].padStart(2, '0'), parts[4].padStart(2, '0')].join('-');
    const reason = !parts ? 'does not begin with a date such as 2026-01-31.' : !readLocal(date) ? `${parts[0].slice(0, parts[0].length - parts[5].length)} is not a date in the calendar.` : !rest.length ? 'needs a platform and an idea behind the date, with "|" between them.' : behind ? `has "${behind}" between the date and the first "|". Only the date can stand there.` : '';
    if (reason) skipped.push({ input: `Line ${index + 1}: ${line.trim()}`, reason });
    else rows.push([date, platform.trim(), rest.join('|').trim()]);
  });
  if (!rows.length) throw new Error(`Enter lines in the form "YYYY-MM-DD | Platform | Idea".${skipped.length ? ` ${skipped[0].input} – ${skipped[0].reason}` : ''}`);
  rows.sort((a, b) => a[0].localeCompare(b[0]));
  // A calendar takes events with the same id for the same event. So the id comes from the post itself: it stays when the
  // plan is exported again with other posts in it, and another post never has it.
  const seen = new Map(), uids = [];
  for (const row of rows) {
    const post = JSON.stringify(row), times = seen.get(post) ?? 0;
    seen.set(post, times + 1);
    uids.push(asHex(await digest('SHA-256', times ? `${post} ${times}` : post)).slice(0, 32) + '@localkit');
  }
  const ics = writeCalendar(rows.map(([date, platform, idea], index) => ({ uid: uids[index], title: platform + ': ' + idea, start: date, end: date })), { product: 'Content Calendar' });
  return { stats: { Posts: rows.length, Platforms: new Set(rows.map(row => row[1])).size }, table: { headers: ['Date', 'Platform', 'Idea'], rows }, skipped, files: [download('content-calendar.ics', ics, 'text/calendar')] };
});

tools['thread-splitter'] = tool('Break a long post into a numbered thread with a chosen limit.', [text(), number('limit', 'Characters per post', 280, { min: 16, max: 10000 }), toggle('numbered', 'Number each post', true), toggle('weighted', 'Count as X does: Chinese and emoji 2, each link 23', true)], async ({ input, limit, numbered, weighted }) => {
  await needSocialText();
  const posts = splitThread(input, limit, { numbered, weighted });
  return { stats: { Posts: posts.length }, text: posts.join('\n\n---\n\n') };
}, { live: true });
