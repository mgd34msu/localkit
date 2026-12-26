// The full names behind a chart on the page: at the pointer or a tap, with the arrow keys, and as a list to read.
// The drawing leaves canvas.chartMarks = { count, get(i) -> { name, value, x, y }, find(x, y) -> i or -1, heading }, with
// places in pixels of the canvas, and `heading` as { name, bottom } or null.
const LISTED = 500, BAR = 80;
const readers = new WeakMap();
let made = 0;

/** Call it after each drawing. A canvas without marks loses what it had. */
export function readableChart(canvas) {
  let reader = readers.get(canvas);
  if (!canvas.chartMarks) {
    reader?.clear();
    return;
  }
  if (!reader) readers.set(canvas, reader = makeReader(canvas));
  reader.show(canvas.chartMarks);
}

const element = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const textOf = ({ name, value }) => value ? `${name}: ${value}` : name;

function makeReader(canvas) {
  const tip = element('div', 'chart-tip'), said = element('span', 'sr-only chart-said'), hint = element('span', 'sr-only', 'The arrow keys read the names in this chart.');
  const list = element('details', 'chart-names'), summary = element('summary'), title = element('p', 'chart-title'), items = element('ol'), more = element('p', 'hint');
  let marks = null, at = -1, chosen = null; // the mark that the arrow keys chose
  tip.hidden = true;
  tip.setAttribute('aria-hidden', 'true');
  said.setAttribute('aria-live', 'polite');
  hint.id = `chart-hint-${++made}`;
  list.append(summary, title, items, more);
  const hide = () => {
    tip.hidden = true;
    chosen = null;
    removeEventListener('scroll', scrolled, true);
  };
  const heightOf = ({ y }) => { const box = canvas.getBoundingClientRect(); return box.top + y * box.width / canvas.width; };
  // What the arrow keys show goes with the page, which they and the Tab key scroll, too.
  const scrolled = () => { if (chosen && heightOf(chosen) >= 0 && heightOf(chosen) <= innerHeight) point(textOf(chosen), chosen.x, chosen.y, chosen); else hide(); };
  const point = (text, x, y, mark = null) => {
    const box = canvas.getBoundingClientRect(), scale = box.width / canvas.width;
    chosen = mark;
    tip.textContent = text;
    tip.hidden = false;
    const { offsetWidth: width, offsetHeight: height } = tip, view = document.documentElement.clientWidth;
    tip.style.left = `${Math.max(8, Math.min(view - width - 8, box.left + x * scale - width / 2))}px`;
    const above = box.top + y * scale - height - 8;
    tip.style.top = `${above < 8 ? above + height + 24 : above}px`;
    addEventListener('scroll', scrolled, true);
  };
  const underPointer = event => {
    if (!marks) return;
    const box = canvas.getBoundingClientRect(), x = (event.clientX - box.left) * canvas.width / box.width, y = (event.clientY - box.top) * canvas.height / box.height;
    if (marks.heading && y <= marks.heading.bottom) return point(marks.heading.name, x, y);
    const i = marks.find(x, y);
    if (i < 0) return hide();
    point(textOf(marks.get(i)), x, y);
  };
  canvas.addEventListener('pointermove', underPointer);
  canvas.addEventListener('pointerdown', underPointer);
  canvas.addEventListener('pointerleave', event => { if (event.pointerType === 'mouse') hide(); });
  canvas.addEventListener('blur', hide);
  canvas.addEventListener('keydown', event => {
    if (!marks?.count || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Escape') {
      if (tip.hidden) return;
      event.preventDefault();
      event.stopPropagation();
      return hide();
    }
    const to = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: marks.count - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    at = Math.max(0, Math.min(marks.count - 1, to));
    // The picture may be taller than the window, and the bar at the top covers a part of it.
    const mark = marks.get(at), place = heightOf(mark);
    if (place < BAR || place > innerHeight) scrollBy(0, place - innerHeight / 2);
    point(textOf(mark), mark.x, mark.y, mark);
    said.textContent = textOf(mark);
  });
  return {
    show(found) {
      marks = found;
      at = -1;
      hide();
      said.textContent = '';
      canvas.tabIndex = 0;
      canvas.setAttribute('aria-describedby', hint.id);
      if (canvas.nextSibling !== tip) canvas.after(tip, hint, said, list);
      summary.textContent = `Names in this chart (${marks.count.toLocaleString('en')})`;
      title.hidden = !marks.heading;
      title.replaceChildren(element('bdi', '', marks.heading?.name ?? ''));
      items.replaceChildren(...Array.from({ length: Math.min(LISTED, marks.count) }, (_, i) => {
        const item = element('li');
        item.append(element('bdi', '', textOf(marks.get(i))));
        return item;
      }));
      more.hidden = marks.count <= LISTED;
      more.textContent = more.hidden ? '' : `And ${(marks.count - LISTED).toLocaleString('en')} more. Point at the chart or use the arrow keys on it to read them.`;
    },
    clear() {
      marks = null;
      hide();
      canvas.removeAttribute('tabindex');
      canvas.removeAttribute('aria-describedby');
      for (const node of [tip, hint, said, list]) node.remove();
    },
  };
}
