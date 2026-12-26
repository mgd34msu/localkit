// What the pages of a failed check show, as lines for the report. Some failures come once in some hundred runs, and only on a
// busy computer. These lines are all that is left of them.

// Runs in the page.
function describe() {
  const short = (text, length) => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, length);
  const seen = (selector) => [...document.querySelectorAll(selector)].filter((node) => node.getClientRects().length && getComputedStyle(node).visibility === 'visible');
  const nameOf = (node) => short(document.getElementById(node.getAttribute('aria-labelledby'))?.textContent || node.getAttribute('aria-label') || node.textContent, 60);
  const list = (title, nodes, read = nameOf) => {
    const texts = [...new Set(nodes.map(read).filter(Boolean))].slice(0, 4);
    return texts.length ? [`${title} ${texts.map((text) => `"${text}"`).join(', ')}`] : [];
  };
  const { activeElement } = document, field = activeElement && activeElement !== document.body && activeElement.cloneNode(false).outerHTML;
  return [
    short(location.hash || location.href, 100), ...document.hidden ? ['in the background'] : [],
    ...list('message', [...document.querySelectorAll('[role=status], [role=alert]')], (node) => short(node.textContent, 160)),
    ...list('dialog', seen('[role=dialog], dialog')), ...list('busy or unavailable', seen('[aria-busy=true], button[aria-disabled=true]')),
    ...field ? ['focus in ' + short(field, 120)] : [],
  ].join('; ');
}

/** The lines for the pages of all sessions of a check that are still open. */
export async function shownPages(sessions) {
  const lines = [];
  for (const { context, log = [] } of sessions) {
    const pages = context?.pages?.() ?? [], used = pages.filter((page) => page.url() !== 'about:blank'); // Firefox and WebKit begin with an empty one.
    for (const page of used.length ? used : pages) {
      // A page in an endless loop never answers.
      const text = await Promise.race([page.evaluate(describe).catch(() => ''), new Promise((resolve) => setTimeout(resolve, 3000, 'it does not answer'))]);
      if (text) lines.push('The page shows: ' + text);
    }
    const news = log.filter((line) => !/blocked by Playwright|Password fields present on an insecure/.test(line)).slice(-3);
    if (news.length) lines.push('The browser says: ' + news.map((line) => line.replace(/\s+/g, ' ').slice(0, 200)).join(' | '));
  }
  return lines.slice(0, 8).map((line) => '\n     ' + line).join('');
}
