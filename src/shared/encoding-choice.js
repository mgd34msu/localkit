// The question about the encoding of a file: what it was read as, and the other readings in one step. The bytes of a short
// file, or of one in an old encoding, do not always tell which one is right.
import { chooseEncoding, LABELS, readingOf, sampleIn, subtitleEncodings } from './decode.js';
import { esc } from './studio.js';

const OLD = subtitleEncodings.map(([value, label]) => [value === 'Automatic' ? 'windows-1252' : value, label]);
const NAMES = [...['utf-8', 'utf-16le', 'utf-16be', 'utf-32le', 'utf-32be'].map(value => [value, LABELS[value]]), ...OLD];
const nameOf = (encoding, label = encoding) => LABELS[encoding] ?? NAMES.find(([value]) => value === encoding)?.[1] ?? label;

function markup(file, reading) {
  const { encoding, label, others, chosen, usual } = reading, likely = [...new Set([usual, ...others])].filter(other => other !== encoding);
  const button = other => { const look = sampleIn(reading, other); return `<button type="button" class="button secondary-button" data-read-as="${esc(other)}">${esc(nameOf(other))}${look ? ` <q dir="auto">${esc(look)}</q>` : ''}</button>`; };
  return `<div class="encoding-choice" role="group" aria-label="Encoding of ${esc(file.name)}">
    <p><bdi>${esc(file.name)}</bdi> ${chosen ? 'is read' : 'was read'} as <strong>${esc(nameOf(encoding, label))}</strong>${chosen ? ', as you chose' : ''}. If the text looks wrong, read it as:</p>
    <div>${likely.map(button).join('')}
    <label>${likely.length ? 'Another encoding' : 'Encoding'} <select data-read-as-other><option value="">Choose…</option>${NAMES.filter(([value]) => value !== encoding).map(([value, name]) => `<option value="${esc(value)}">${esc(name)}</option>`).join('')}</select></label></div></div>`;
}
// Shows the question in `host` for each of the files that has one, and nothing for the others. `again(file)` is called after the
// user has chosen another encoding, and reads the file once more.
export function showEncodings(host, files, again) {
  if (!host) return;
  const asked = [...new Set(files)].filter(readingOf), focused = host.contains(document.activeElement) || host.dataset.chosen !== undefined;
  const at = Number(host.dataset.chosen) || 0;
  host.hidden = !asked.length;
  host.innerHTML = asked.map(file => markup(file, readingOf(file))).join('');
  delete host.dataset.chosen;
  const choose = (file, index, encoding) => {
    if (!encoding) return;
    chooseEncoding(file, encoding);
    host.dataset.chosen = index;
    again(file);
  };
  [...host.children].forEach((group, index) => {
    group.addEventListener('click', event => choose(asked[index], index, event.target.closest('[data-read-as]')?.dataset.readAs));
    group.querySelector('select').addEventListener('change', event => { event.stopPropagation(); choose(asked[index], index, event.target.value); });
  });
  // The button that was pressed is gone, so the focus stays on the question.
  if (focused && [null, document.body].includes(document.activeElement)) host.children[at]?.querySelector('button, select').focus({ preventScroll: true });
}
