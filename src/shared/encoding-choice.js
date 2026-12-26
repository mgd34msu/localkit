// The question about the encoding of a file: what it was read as, and the other readings in one step. The bytes of a short
// file, or of one in an old encoding, do not always tell which one is right.
import { chooseEncoding, LABELS, readingOf, sampleIn, subtitleEncodings } from './decode.js';
import { esc } from './studio.js';

const OLD = subtitleEncodings.map(([value, label]) => [value === 'Automatic' ? 'windows-1252' : value, label]);
const NAMES = [...['utf-8', 'utf-16le', 'utf-16be', 'utf-32le', 'utf-32be'].map(value => [value, LABELS[value]]), ...OLD];
const nameOf = (encoding, label = encoding) => LABELS[encoding] ?? NAMES.find(([value]) => value === encoding)?.[1] ?? label;

const lookOf = (reading, encoding) => esc(sampleIn(reading, encoding));
const NAMED = 3; // So many files are named in one question, and the others are counted.
function markup(files, reading) {
  const { encoding, label, others, chosen, usual } = reading, likely = [...new Set([usual, ...others])].filter(other => other !== encoding), several = files.length > 1;
  const named = files.length > NAMED + 1 ? files.slice(0, NAMED) : files, more = files.length - named.length;
  const parts = [...named.map(file => `<bdi>${esc(file.name)}</bdi>`), ...more ? [`${more} other files`] : []], list = [parts.slice(0, -1).join(', '), parts.at(-1)].filter(Boolean).join(' and ');
  const button = other => `<button type="button" class="button secondary-button" data-read-as="${esc(other)}">${esc(nameOf(other))}${lookOf(reading, other) ? ` <q dir="auto">${lookOf(reading, other)}</q>` : ''}</button>`;
  return `<div class="encoding-choice" role="group" aria-label="Encoding of ${esc(named.map(file => file.name).join(', '))}${more ? ` and ${more} other files` : ''}">
    <p>${list} ${several ? chosen ? 'are read' : 'were read' : chosen ? 'is read' : 'was read'} as <strong>${esc(nameOf(encoding, label))}</strong>${chosen ? ', as you chose' : ''}. If the text looks wrong, read ${several ? 'them' : 'it'} as:</p>
    ${several ? `<div><label>Files <select data-read-which><option value="">All ${files.length} files</option>${files.map((file, i) => `<option value="${i}">${esc(file.name)}</option>`).join('')}</select></label></div>` : ''}
    <div>${likely.map(button).join('')}
    <label>${likely.length ? 'Another encoding' : 'Encoding'} <select data-read-as-other><option value="">Choose…</option>${NAMES.filter(([value]) => value !== encoding).map(([value, name]) => `<option value="${esc(value)}">${esc(name)}</option>`).join('')}</select></label></div></div>`;
}
// For each host the files of its questions, and the file that was answered for last, until its question is shown again
const shown = new WeakMap(), answered = new WeakMap();
// Shows the question in `host` for the files that have one, and nothing for the others. Files that were read in the same way share
// one. `again(files)` is called after the user has chosen another encoding, and reads these files once more.
export function showEncodings(host, files, again) {
  if (!host) return;
  const at = [...host.children].findIndex(part => part.contains(document.activeElement)), last = answered.get(host) ?? shown.get(host)?.[at]?.[0], groups = new Map();
  for (const file of new Set(files)) {
    const reading = readingOf(file);
    if (!reading) continue;
    const key = JSON.stringify([reading.encoding, reading.chosen, reading.usual, reading.others]);
    if (groups.has(key)) groups.get(key).push(file); else groups.set(key, [file]);
  }
  const asked = [...groups.values()];
  host.hidden = !asked.length;
  host.innerHTML = asked.map(group => markup(group, readingOf(group[0]))).join('');
  answered.delete(host);
  shown.set(host, asked);
  asked.forEach((group, index) => {
    const part = host.children[index], which = part.querySelector('[data-read-which]'), picked = () => which?.value ? [group[which.value]] : group;
    const choose = encoding => {
      if (!encoding) return;
      const list = picked();
      list.forEach(file => chooseEncoding(file, encoding));
      answered.set(host, list[0]);
      again(list);
    };
    part.addEventListener('click', event => choose(event.target.closest('[data-read-as]')?.dataset.readAs));
    part.querySelector('[data-read-as-other]').addEventListener('change', event => { event.stopPropagation(); choose(event.target.value); });
    which?.addEventListener('change', event => {
      event.stopPropagation();
      for (const button of part.querySelectorAll('[data-read-as]')) { const look = button.querySelector('q'); if (look) look.textContent = sampleIn(readingOf(picked()[0]), button.dataset.readAs); }
    });
  });
  // The button that was pressed is gone, so the focus stays on the question.
  if (last && [null, document.body].includes(document.activeElement)) host.children[Math.max(0, asked.findIndex(group => group.includes(last)))]?.querySelector('button, [data-read-as-other]').focus({ preventScroll: true });
}
