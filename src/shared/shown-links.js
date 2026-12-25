// Clicks inside the documents that render.js shows. src/main.js registers openShownLink() once.
export const PREFIX = 'doc-'; // of the ids in a shown document
export const linkOf = node => node.getAttribute('href') ?? node.getAttribute('xlink:href') ?? '';

// Click handler for the whole page. Nothing outside a shown document learns about clicks inside it.
// "#" links scroll to their target, web links open in a new tab, all other links do nothing.
export function openShownLink(event) {
  const shown = event.target.closest?.('.shown-document');
  if (!shown) return;
  const anchor = event.target.closest('a');
  if (!anchor && event.target.closest('th[data-sortable]')) return; // The app itself makes result tables sortable.
  event.stopImmediatePropagation();
  // "auxclick" also reports the right button, which only opens the context menu.
  if (!anchor || !shown.contains(anchor) || event.type === 'auxclick' && event.button !== 1) return;
  const href = linkOf(anchor).trim();
  if (!href.startsWith('#')) {
    if (/^(?:mailto|tel|sms):/i.test(href) || /^https?:/i.test(href) && anchor.getAttribute('target') === '_blank') return;
    event.preventDefault();
    if (/^https?:/i.test(href)) window.open(href, '_blank', 'noopener,noreferrer');
    return;
  }
  event.preventDefault();
  let id = href.slice(1);
  try { id = decodeURIComponent(id); } catch { /* A plain "%" in the address. */ }
  const find = value => value && shown.querySelector('#' + CSS.escape(PREFIX + value));
  const target = find(id) || find(id.toLowerCase()) || (/^(?:top)?$/i.test(id) ? shown : null);
  if (!target) return;
  for (let box = target.closest('details:not([open])'); box; box = box.parentElement?.closest('details:not([open])')) box.open = true;
  if (target === shown) shown.scrollTop = 0;
  target.scrollIntoView({ block: 'start' });
  if (!target.matches('a[href], summary')) target.tabIndex = -1;
  target.focus({ preventScroll: true });
}
