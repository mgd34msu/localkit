// Turns an address that a person typed into one that works as a link on a published page. No page access.

const RUNS_CODE = /^(?:javascript|vbscript|data|livescript|mocha):/i;
const FILE = /\.(?:html?|php|pdf|txt|jpe?g|png|gif|webp|svg|zip|ics|vcf|mp3|mp4)(?:[?#]|$)/i;
// Schemes with a number or a name of digits behind the colon
const NUMBERS = /^(?:tel|smsto|sms|mmsto|mms|callto|fax|facetime(?:-audio)?|sips?|skype|viber|whatsapp|xmpp|imessage|im|geo|isbn|issn|pmid|doi|urn|cid|mid|news|tg|tgcall|signal|steam|spotify|zoommtg|bitcoin|lightning)$/i;

// Returns { href } with what was put in front in `added`, or { reason } when the address cannot be used.
//   example.com        https://example.com       me@example.com   mailto:me@example.com
//   +1 555 010 0100    tel:+15550100100          /about.html      stays, as do #part and tel:, whatsapp: and others
//   nas:5000           http://nas:5000
// `relative` is true for an address that leads to a file next to the page.
export function readLink(typed) {
  // Browsers leave tabs, line breaks and control characters out of an address before they read it.
  const text = typed.replace(/[\0-\x1f\x7f]/g, '').trim();
  if (!text) return { reason: 'has no address.' };
  if (RUNS_CODE.test(text)) return { reason: `has an address that starts with "${text.slice(0, text.indexOf(':') + 1)}". It would run code or show other content instead of opening a page.` };
  const usable = (href, added) => {
    try { if (new URL(href).hostname || !/^https?:/i.test(href)) return added ? { href, added } : { href }; } catch { /* Told below. */ }
    return { reason: `has "${text.slice(0, 80)}", which is not an address.` };
  };
  if (/^[/#?.]/.test(text)) return text.startsWith('//') ? usable('https:' + text, 'https:') : { href: text, relative: true };
  if (/^[^\s@/:?#]+@(?=[^\s@/:?#]+\.[^\s@/:?#])[^\s@/:?#]+(?:\?\S*)?$/.test(text)) return { href: 'mailto:' + text, added: 'mailto:' };
  if (/^\+?[\d(][\d\s().-]{5,}\d$/.test(text) && !/^\d+(?:\.\d+){3}$/.test(text)) return { href: 'tel:' + text.replace(/[^\d+]/g, ''), added: 'tel:' };
  // "example.com:8080", "localhost:3000" and "nas:5000" have a port, not a scheme. "tel:112" has a number of its own.
  const [, scheme, rest] = /^([a-z][a-z\d+.-]*):(.*)$/i.exec(text) || [], port = /^(\d{1,5})(?:[/?#]|$)/.exec(rest)?.[1];
  if (scheme && !(port <= 65535 && (scheme.includes('.') || scheme.length > 1 && !NUMBERS.test(scheme)))) return usable(text);
  const host = text.split(/[/?#]/)[0];
  if (/\s/.test(host)) return usable('');
  if (!FILE.test(text) || host !== text.split(/[?#]/)[0]) {
    if (/^(?:[^\s.]+(?:\.[^\s.]+)+\.?|localhost|\[[\da-f:.]+\]|[^\s.:]+(?=:))(?::\d+)?$/i.test(host)) {
      // Devices in a home network and on the same computer seldom have a certificate.
      const scheme = /^(?:localhost|\[|[\d.]+(?::\d+)?$|[^.]+$)/i.test(host) ? 'http://' : 'https://';
      return usable(scheme + text, scheme);
    }
  }
  return { href: text, relative: true };
}
