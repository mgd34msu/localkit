// Vault Suite: one master password unlocks password entries, TOTP codes,
// encrypted files, and a keyring (Ed25519 or RSA, sign/verify).
// The whole vault is a single AES-GCM encrypted JSON blob in the profile
// storage (sealer in storage.js). Auto-locks after 5 idle minutes.
//
// Every change is stored at once, joined with what other tabs have stored (shared/vault-data.js). The key is ready while the
// vault is open, so storing needs no waiting and also works while the page closes or locks.
import { saveSoon } from './autosave.js';
import { changeStored, fullKey, LEFT, leftKeys, load, saveProblem, saveText, sealer, VAULT_LEFT, VAULT_PASSED, vaultCopy, watchStored } from './storage.js';
import { DecryptError, ed25519Keys, ed25519Sign, ed25519Verify, hmac, webCrypto } from './shared/crypto.js';
import { makePassword, makePhrase, rate, rateTyped } from './shared/passwords.js';
import { askBeforeLeaving } from './shared/leaving.js';
import { loadProblem } from './shared/loading.js';
import { bindMenus, bindShortcuts, copyAndSay, esc, fileLinks, goneNote, holdButton, isGone, makeDialog, onFiles, oneStop, sameState, showRows, undoKeys } from './shared/studio.js';
import { answerDoubts, doubtsOf, isOfOldTab, joinOldTab, markOf, mergeVaults, newMark, NotAVault, onlyChanges, readVault, sameVault, vaultText, withEntry, withSeen, withSteps } from './shared/vault-data.js';
import { slug } from './shared/words.js';
import { fromBase64, localDateTime, toBase64 } from './tools/schema.js';

const STORED = 'vault-suite-blob';
// Vaults that a backup has replaced: [{ time, sealed }]
const EARLIER = 'vault-suite-earlier';
const IDLE = 5 * 60 * 1000;
// Characters. A longer vault takes so long to encrypt that the page would stop while the user types.
const LARGE = 200000;
// Milliseconds after which no other tab can still be storing what it has read before.
const SETTLED = 6000;
// Changes that could not be stored: [{ mine, from, time, safe }], the vault of this page and the one it was made from, both
// encrypted. They stay here until the page closes, so that they can still be unlocked, downloaded, or stored once there is
// space. There is more than one when the vault has got another master password since. `safe`: they are in a downloaded backup.
let unsaved = [], endAsking = null;
function keepUnsaved(list) {
  unsaved = list;
  const ask = list.some(({ safe }) => !safe);
  if (ask) endAsking ??= askBeforeLeaving(() => true);
  else { endAsking?.(); endAsking = null; }
}
// What other tabs have stored, one after the other and still encrypted, with the vault before it. A tab with version 1.1.0
// drops what it has not read, and only what was stored before says what that was. So the page also collects this while the
// vault is locked or another tool is open, and hands it on when it is reloaded.
const PASSED = VAULT_PASSED + fullKey(STORED);
let passed = [];
const parsed = text => { try { const sealed = JSON.parse(text); return typeof sealed?.data === 'string' ? sealed : null; } catch { return null; } };
// An imported text has white space at its end (storage.js). What was there before an import does not count any more.
const isImported = text => /\s$/.test(text || '');
const storedText = () => { try { return localStorage.getItem(fullKey(STORED)); } catch { return null; } };
const restart = () => { passed = [parsed(storedText())].filter(Boolean); };
// The list up to the stored vault, or null when that was imported or created anew. An old tab stores no line.
function leadingHere(list) {
  const now = parsed(storedText());
  if (!list.length || !now || isImported(storedText())) return null;
  return list.at(-1).data === now.data ? list : now.line ? null : [...list, now];
}
restart();
try {
  const { time, list } = JSON.parse(sessionStorage.getItem(PASSED)) || {}, handed = list && leadingHere(list);
  sessionStorage.removeItem(PASSED);
  // While nobody was listening, other tabs can have stored more than the last one.
  if (handed && (handed === list || Math.abs(Date.now() - time) < 10000)) passed = handed;
} catch { /* storage is blocked */ }
addEventListener('storage', ({ key, oldValue, newValue }) => {
  if (key !== null && key !== fullKey(STORED)) return;
  const old = parsed(oldValue), next = parsed(newValue);
  if (!next) { passed = []; return; }
  if (isImported(newValue) || (next.line && next.line !== old?.line)) { passed = [next]; return; }
  if (old && passed.at(-1)?.data !== old.data) passed.push(old);
  passed.push(next);
  while (passed.length > 100 || (passed.length > 2 && passed.reduce((sum, { data }) => sum + data.length, 0) > 2e7)) passed.splice(1, 1);
}, true); // before the listener in storage.js, which reads the vault at once
const LEAVING = ['pagehide', 'beforeunload']; // Safari sends only the second one when the user quits it.
addEventListener('pagehide', () => {
  const list = leadingHere(passed);
  if (list) try { sessionStorage.setItem(PASSED, JSON.stringify({ time: Date.now(), list })); } catch { /* no room */ }
});
// The stored vault once more, { sealed, mark }, for when an old tab replaces it while no page of Vault Studio is open, or with
// another master password. `mark` tells whether that tab had read this one.
let nextCopy = null, copying = null;
function keepCopy(sealed, vault) {
  nextCopy = { sealed, mark: newMark(vault) };
  copying ??= (async () => {
    for (let copy = nextCopy; copy; copy = nextCopy) {
      nextCopy = null;
      // Another tab can have stored a newer one, and keeps that.
      if (parsed(storedText())?.data === copy.sealed.data) await vaultCopy('put', copy).catch(() => {});
    }
    copying = null;
  })();
}
// An old tab drops the line. A vault without one was made by version 1.1.0.
const isByOldTab = (sealed, vault) => !sealed.line && isOfOldTab(vault);
// The copy, when an old tab has stored something else since then.
async function replacedCopy(sealed) {
  await copying;
  const copy = sealed.line || isImported(storedText()) ? null : await vaultCopy('get').catch(() => null);
  return copy?.sealed && copy.sealed.data !== sealed.data ? copy : null;
}
const KEPT = ' Your last changes are kept only until this page closes. Download an encrypted backup';
const ERASED = 'The vault was erased in another tab.', REPLACED = 'The stored vault has another master password now, or another tab has replaced it.';
const TRIES_ALL = 'Every key in this vault is tried.';
const uid = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
const base32Decode = s => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = s.toUpperCase().replace(/[\s-]/g, '').replace(/(?<!=)=+$/, '');
  let bits = 0, value = 0;
  const bytes = [];
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch);
    if (idx < 0) throw new Error('bad secret');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  return new Uint8Array(bytes);
};
const totpCode = async (secret, at = Date.now()) => {
  const key = base32Decode(secret);
  // HMAC would accept it and give a code that belongs to no account.
  if (!key.length) throw new Error('empty secret');
  const counter = Math.floor(at / 1000 / 30);
  const msg = new DataView(new ArrayBuffer(8));
  msg.setUint32(0, Math.floor(counter / 2 ** 32));
  msg.setUint32(4, counter >>> 0);
  const sig = await hmac('SHA-1', key, msg.buffer);
  const offset = sig[19] & 0x0f;
  const code = ((sig[offset] & 0x7f) << 24) | (sig[offset + 1] << 16) | (sig[offset + 2] << 8) | sig[offset + 3];
  return String(code % 1000000).padStart(6, '0');
};
const many = (number, one, more = one + 's') => `${number} ${number === 1 ? one : more}`;
const titleOf = entry => entry.title.trim() || 'this entry';
const MENUS = [
  ['File', [['New vault…', 'create'], ['Lock now', 'lock'], ['Download encrypted backup', 'backup'], ['Import backup…', 'import']]],
  ['Edit', [['Undo', 'undo'], ['Redo', 'redo'], ['Add entry', 'add-entry'], ['Delete selected entry', 'del-entry'], ['Generate password', 'gen-run'], ['Copy generated password', 'gen-copy']]],
  ['Vault', [['Change master password…', 'change-pw'], ['Download encrypted backup', 'backup'], ['Lock now', 'lock']]],
  ['Help', [['Keyboard shortcuts', 'shortcuts'], ['About Vault', 'about']]],
];

export function mountVaultSuite(host) {
  host.innerHTML = `<div class="widget-panel vault-suite vault-editor">
    <div class="editor-menubar" data-menubar>
      ${MENUS.map(([name, items]) => `<div class="menu"><button type="button" data-menu="${name}" aria-haspopup="true">${name}</button><div class="menu-list" hidden>${items.map(([label, act]) => `<button type="button" data-menu-action="${act}">${label}</button>`).join('')}</div></div>`).join('')}
      <span class="spacer"></span>
      <button type="button" class="button secondary-button" data-lock-top>Lock now</button>
      <button type="button" class="button primary-button" data-export-backup-top>Download encrypted backup</button>
    </div>
    <div class="editor-contextbar" data-contextbar>
      <span class="muted" data-vault-summary>Locked</span>
      <span class="spacer"></span>
    </div>
    <p role="status">Locked.</p>
    <div data-kept></div>
    <section data-locked-panel>
      <p class="muted">The vault is one encrypted blob in this browser profile. Nothing leaves the device.</p>
      <div class="widget-controls">
        <label>Master password <input type="password" data-master autocomplete="current-password"></label>
        <button type="button" class="button primary-button" data-unlock>Unlock</button>
      </div>
      <div class="widget-controls">
        <button type="button" class="button secondary-button" data-create-open>Create new vault…</button>
        <label>Import backup <input type="file" accept=".json,application/json" data-import-backup></label>
      </div>
      <p class="muted" data-vault-state></p>
      <div data-earlier></div>
    </section>
    <section data-vault-layout hidden>
      <div data-doubts></div>
      <div class="vault-studio-layout">
        <div class="vault-center-col">
          <div class="vault-panel">
            <h4>Password entries</h4>
            <div>
              <div class="widget-controls">
                <label>Search <input type="text" data-entry-search placeholder="title, user, url"></label>
                <button type="button" class="button secondary-button" data-add-entry>Add entry</button>
              </div>
            </div>
            <p class="muted">Click an entry to select it. Changes save into the encrypted vault as you edit.</p>
            <div data-entry-list></div>
          </div>
        </div>
        <aside class="vault-inspector">
          <div class="vault-panel">
            <h4>Generator</h4>
            <div>
              <div class="widget-controls">
                <label>Length <input type="number" data-gen-length value="20" min="4" max="128"></label>
                <label class="switch"><input type="checkbox" data-gen-symbols checked><span></span> Symbols</label>
                <label class="switch"><input type="checkbox" data-gen-memorable><span></span> Memorable phrase</label>
                <button type="button" class="button secondary-button" data-gen-run>Generate</button>
                <input type="text" data-gen-out readonly aria-label="Generated password">
                <span class="muted" data-gen-strength></span>
                <button type="button" class="button secondary-button" data-gen-copy>Copy</button>
                <button type="button" class="button secondary-button" data-gen-fill>Use for selected entry</button>
              </div>
            </div>
          </div>
          <div class="vault-panel">
            <h4>TOTP codes</h4>
            <div>
              <div class="widget-controls">
                <span class="muted">Codes refresh every 30 seconds, from the TOTP secret on an entry.</span>
                <button type="button" class="button secondary-button" data-totp-refresh>Refresh now</button>
              </div>
            </div>
            <div data-totp-list></div>
            <p class="muted" data-totp-note aria-live="polite"></p>
          </div>
          <div class="vault-panel">
            <h4>Encrypted files</h4>
            <div>
              <div class="widget-controls">
                <label>Add file <input type="file" data-add-file></label>
                <span class="muted">Up to 2 MB per file and about 2.5 MB for the whole vault.</span>
              </div>
            </div>
            <div data-file-list></div>
          </div>
          <div class="vault-panel">
            <h4>Keyring</h4>
            <div>
              <div class="widget-controls">
                <label>Key label <input type="text" data-key-name value="Signing key"></label>
                <button type="button" class="button secondary-button" data-gen-key>Generate key</button>
              </div>
            </div>
            <div class="widget-controls">
              <label>Sign with <select data-sign-key></select></label>
              <label>Sign message <input type="text" data-sign-message placeholder="Message to sign"></label>
              <button type="button" class="button secondary-button" data-sign>Sign</button>
              <input type="text" data-sign-out readonly aria-label="Signature" placeholder="signature (base64)">
            </div>
            <div class="widget-controls">
              <label>Verify message <input type="text" data-verify-message placeholder="Message"></label>
              <label>Signature <input type="text" data-verify-sig placeholder="base64 signature"></label>
              <button type="button" class="button secondary-button" data-verify>Verify</button>
              <span class="muted" data-verify-out aria-live="polite">${TRIES_ALL}</span>
            </div>
            <div data-key-list></div>
          </div>
          <div class="vault-panel">
            <h4>Vault</h4>
            <div class="widget-controls">
              <button type="button" class="button secondary-button" data-lock>Lock now</button>
              <button type="button" class="button secondary-button" data-export-backup>Download encrypted backup</button>
              <button type="button" class="button secondary-button" data-change-pw-open>Change master password…</button>
              <span class="muted">Auto-locks after 5 idle minutes.</span>
            </div>
            <p class="muted" data-backup-name>Backup file: vault-backup.json</p>
          </div>
        </aside>
      </div>
    </section>
    <div class="create-backdrop" data-create-backdrop hidden>
      <div class="create-dialog" role="dialog" aria-modal="true" aria-label="Create new vault">
        <h3>Create new vault</h3>
        <p class="muted">One master password encrypts the whole vault. There is no recovery if you forget it.</p>
        <div class="widget-controls">
          <label>Vault name <input type="text" data-new-label placeholder="Personal"></label>
          <label>Master password <input type="password" data-new-master autocomplete="new-password"></label>
          <label>Confirm <input type="password" data-confirm-master autocomplete="new-password"></label>
        </div>
        <p aria-live="polite" data-dialog-note></p>
        <div class="create-actions">
          <button type="button" class="button ghost-button" data-create-cancel>Cancel</button>
          <button type="button" class="button primary-button" data-create>Create vault</button>
        </div>
      </div>
    </div>
    <div class="create-backdrop" data-change-backdrop hidden>
      <div class="create-dialog" role="dialog" aria-modal="true" aria-label="Change master password">
        <h3>Change master password</h3>
        <p class="muted">The vault is re-encrypted with the new password. Existing backups keep the old password.</p>
        <div class="widget-controls">
          <label>New master password <input type="password" data-change-new autocomplete="new-password"></label>
          <label>Confirm <input type="password" data-change-confirm autocomplete="new-password"></label>
        </div>
        <p aria-live="polite" data-dialog-note></p>
        <div class="create-actions">
          <button type="button" class="button ghost-button" data-change-cancel>Cancel</button>
          <button type="button" class="button primary-button" data-change-go>Change password</button>
        </div>
      </div>
    </div>
    <div class="create-backdrop" data-import-backdrop hidden>
      <div class="create-dialog" role="dialog" aria-modal="true" aria-label="Import backup">
        <h3>Import backup</h3>
        <p class="muted" data-import-about aria-live="polite"></p>
        <div class="widget-controls">
          <label>Master password of the backup <input type="password" data-import-master autocomplete="off"></label>
          <label class="switch" data-import-keep-row><input type="checkbox" data-import-keep checked><span></span> Keep the vault that is here now</label>
        </div>
        <p aria-live="polite" data-dialog-note></p>
        <div class="create-actions">
          <button type="button" class="button ghost-button" data-import-cancel>Cancel</button>
          <button type="button" class="button primary-button" data-import-go>Import backup</button>
        </div>
      </div>
    </div>
  </div>
  <style>
    .vault-editor { font-size: 14px; }
    .vault-editor :is([data-locked-panel], .vault-center-col) .widget-controls > label { flex: 0 1 260px; min-width: 0; }
    .vault-editor :is([data-locked-panel], .vault-center-col) .widget-controls > label > input { width: 100%; }
    .vault-editor .vault-inspector .widget-controls > input { flex: 1 1 100%; }
    .vault-editor .widget-controls > label:not(.switch) { margin: 0; }
    .vault-editor [data-gen-strength]:empty { display: none; }
    .vault-editor .vault-studio-layout { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 12px; align-items: start; }
    .vault-editor .vault-center-col { min-width: 0; container-type: inline-size; }
    .vault-editor .vault-inspector { display: flex; flex-direction: column; gap: 12px; }
    .vault-editor .vault-panel { background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 12px; }
    .vault-editor .vault-entry { border: 1px solid var(--border); border-radius: 8px; padding: 12px; margin: 10px 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; align-items: start; }
    .vault-editor .vault-entry input, .vault-editor .vault-entry textarea { width: 100%; min-width: 0; box-sizing: border-box; }
    .vault-editor :is(select, textarea) { background: var(--bg); border: 1px solid var(--border); color: var(--ink); border-radius: 8px; padding: 8px 10px; font: inherit; }
    .vault-editor .vault-entry .password-field { display: flex; gap: 8px; align-items: center; min-width: 0; }
    .vault-editor .vault-entry .password-field input { flex: 1; }
    .vault-editor [data-show][aria-pressed="true"] { border-color: var(--accent); background: var(--lift); }
    .vault-editor .vault-entry [data-strength] { display: block; margin-top: 4px; font-size: 12px; }
    .vault-editor .vault-entry [data-strength]:empty { display: none; }
    .vault-editor .vault-entry [data-f="url"] { grid-column: span 2; }
    .vault-editor .vault-entry :is(.widget-controls, textarea, [data-f="totpSecret"]) { grid-column: 1 / -1; }
    .vault-editor .vault-entry.selected { outline: 2px solid #ffb020; }
    .vault-editor :is([data-earlier], [data-kept], [data-doubts]) .vault-panel { margin: 12px 0; }
    .vault-editor [data-doubts] .vault-panel { border-color: #ffb020; }
    .vault-editor [data-doubts] .earlier-row > span { flex: 1 1 220px; min-width: 0; overflow-wrap: anywhere; }
    .vault-editor .earlier-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 8px 0; }
    .vault-editor .totp-row { display: grid; grid-template-columns: auto 1fr auto; gap: 2px 10px; align-items: center; padding: 6px 0; }
    .vault-editor .totp-row strong { grid-column: 1 / -1; overflow-wrap: anywhere; }
    .vault-editor .totp-row code { white-space: nowrap; }
    .vault-editor [data-totp-note]:empty { position: absolute; margin: 0; }
    .vault-editor .create-backdrop { position: fixed; inset: 0; background: rgba(8,10,16,.72); display: grid; place-items: center; z-index: 120; }
    .vault-editor .create-backdrop[hidden] { display: none; }
    .vault-editor .create-dialog { position: static; display: block; place-items: normal; background: var(--panel); border-radius: 12px; padding: 22px; width: min(520px, calc(100% - 32px)); max-height: calc(100% - 32px); overflow: auto; }
    .vault-editor .create-actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 16px; flex-wrap: wrap; }
    .vault-suite .menu { position: relative; }
    .vault-suite .menu > button { background: none; border: 0; color: inherit; padding: 6px 7px; border-radius: 6px; cursor: pointer; font: inherit; }
    .vault-suite .menu > button:hover { background: var(--rail); }
    .vault-suite .menu-list { position: absolute; top: calc(100% + 2px); left: 0; min-width: 240px; background: var(--panel); border: 1px solid var(--border); border-radius: 8px; box-shadow: 0 10px 30px rgba(0,0,0,.4); padding: 4px; z-index: 60; }
    .vault-suite .menu-list button { display: block; width: 100%; text-align: left; background: none; border: 0; color: inherit; padding: 7px 10px; border-radius: 6px; cursor: pointer; font: inherit; }
    .vault-suite .menu-list button:hover { background: var(--rail); }
    .vault-suite .editor-contextbar { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; padding: 6px 10px; border: 1px solid var(--border); border-radius: 8px; margin-bottom: 10px; }
    .vault-suite .spacer { flex: 1; }
    @media (max-width: 900px) { .vault-editor .vault-studio-layout { grid-template-columns: 1fr; } }
    /* So a shown password of 20 characters is not cut. */
    @container (max-width: 820px) {
      .vault-editor .vault-entry { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .vault-editor .vault-entry > div { grid-column: 1 / -1; }
      .vault-editor .vault-entry [data-f="url"] { grid-column: auto; }
    }
    @media (max-width: 600px) {
      .vault-editor :is([data-locked-panel], .vault-center-col) .widget-controls > label { flex-basis: 100%; }
      .vault-editor .vault-entry { grid-template-columns: minmax(0, 1fr); padding: 8px; }
      .vault-editor .vault-entry [data-f="url"] { grid-column: auto; }
    }
  </style>`;
  const $ = sel => host.querySelector(sel);
  const $$ = sel => [...host.querySelectorAll(sel)];
  const status = host.querySelector('[role=status]');
  // The dialogs cover the status line, so an open dialog shows the message too.
  const say = text => { status.textContent = oneStop(text); $$('[data-dialog-note]').forEach(note => { note.textContent = status.textContent; }); };
  // Changes a text or a part of the page only when it is different, so that a selection in it stays.
  // A new text node anywhere in the page would also cut a run of typing for the browser's own undo.
  const put = (node, text) => { if (node.firstChild) { if (node.textContent !== text) node.firstChild.data = text; } else if (text) node.textContent = text; };
  const filled = new WeakMap();
  const fill = (node, html) => { if (filled.get(node) === html) return false; showRows(node, html); filled.set(node, html); return true; };
  const links = fileLinks();
  // While the vault is open: `vault` is what the page shows, `known` the stored one, as { data, line, vault }.
  let vault = null, known = null, master = null;
  let keys = null; // salt -> sealer() for the master password. A new map for every unlocking.
  let key = null; // the sealer that stores
  let storing = false, held = null; // held: the item of `unsaved` that belongs to the open vault
  let saved = null; // the vault in the backup that was downloaded last
  // This tab, and what it has stored since the vault was unlocked: [{ count, from, to }], the vault before and after each
  // of its own changes. `base` is the stored vault with all of them, also when another tab has just stored one without.
  // `earlier` says up to which number this tab has added the work of others once more, by tab. `versions` are the last vaults
  // that were stored, as this tab has seen them.
  let tab = '', steps = [], base = null, earlier = {}, versions = [], taken = [];
  let active = 0; // time of the last activity
  let ticker = null;
  let selectedEntryId = null;
  let undoStack = [], redoStack = []; // [{ from, to, typing }], the vault before and after a change
  let closed = false;
  const storedVault = () => load(STORED, null);
  const holds = (stored, name, count) => (stored.seen[name] || 0) >= count;
  const hasChanges = () => Boolean(vault) && (!sameVault(vault, known.vault) || !holds(known.vault, tab, lastCount()));

  // ---- Storing
  function keep(list) { keepUnsaved(list); showKept(); }
  // Keeps the changes when there is a problem, and returns it.
  function hold(problem) {
    if (problem && hasChanges()) {
      const item = { mine: key.seal(JSON.stringify(vault)), from: key.seal(JSON.stringify(known.vault)), time: held?.time || Date.now(), safe: Boolean(saved) && sameVault(saved, vault) };
      const others = unsaved.filter(other => other !== held);
      held = item;
      keep([...others, item]);
    }
    return problem;
  }
  function release() {
    if (!held) return;
    const stored = held;
    held = null;
    keep(unsaved.filter(item => item !== stored));
  }
  // Joins what another tab has stored since then with the open vault. Returns '' or what is wrong, or a promise of that when
  // the other tab has stored with a new key, as version 1.1.0 does each time.
  function takeOver() {
    const sealed = storedVault(), own = keys;
    if (!sealed) return ERASED;
    const isKnown = sealed.data === known.data, late = isKnown ? missedBefore() : null;
    if (isKnown && !late.length) { passed = [sealed]; return ''; }
    if (!isKnown && !keys.has(sealed.salt)) {
      hold(REPLACED);
      return sealer(master, sealed.salt).then(made => { own.set(sealed.salt, made); return keys === own ? takeOver() : ''; }, error => loadProblem(error) || REPLACED);
    }
    let theirs = known.vault;
    if (!isKnown) try { theirs = readVault(keys.get(sealed.salt).open(sealed), known.vault); } catch { return REPLACED; }
    const missed = late || missedBefore(), before = isKnown ? [] : passedSince(known.data, sealed);
    const waiting = [...new Set([...missed, ...before].map(({ salt }) => salt))].filter(salt => !keys.has(salt));
    if (waiting.length) return Promise.all(waiting.map(salt => sealer(master, salt).then(made => own.set(salt, made)))).then(() => keys === own ? takeOver() : '', error => loadProblem(error) || REPLACED);
    const open = payload => readVault(own.get(payload.salt).open(payload), known.vault), overwritten = openBack(missed, open).filter(({ theirs }) => isOfOldTab(theirs));
    const shown = vault, asked = doubtsOf(vault).map(({ name }) => name);
    // What an old tab has stored right before this page has stored its own is a change like one of this page.
    for (const old of overwritten) {
      take(old.sealed);
      vault = joinOldTab(old.theirs, versions, vault);
      versions = [...versions, old.theirs].slice(-300);
    }
    if (isOfOldTab(theirs)) openBack(before, open).forEach(join);
    // A newer tab has taken over all of these, but an old one goes on from its own. A tab of version 1.2.0 stores the mark that it
    // has read, and brings back what an old tab has deleted last, without a question.
    else for (const old of openBack(before, open, true)) {
      if (isOfOldTab(old.theirs) && markOf(theirs) !== newMark(theirs)) vault = joinOldTab(old.theirs, versions, vault);
      versions = [...versions, old.theirs].slice(-300);
    }
    if (!isKnown) join({ sealed, theirs });
    passed = [sealed];
    // The browser can report these only after this, because the page reads the stored text itself. When it looked at them
    // again, the question about them would replace the answer.
    [...missed, ...before].forEach(take);
    endTyping();
    if (!sameVault(shown, vault)) {
      render();
      const added = doubtsOf(vault).filter(({ name }) => !asked.includes(name));
      say(added.length ? askText(added) : 'Changes from another tab were added.');
    }
    return '';
  }
  // The vaults that this page has read, stored or joined, by the beginning of their data.
  const shortOf = ({ data }) => `${data?.length} ${data?.slice(0, 40)}`;
  function take(sealed) { taken = [...taken, shortOf(sealed)].slice(-200); }
  // The vaults of other tabs that this page has not taken over before it has stored its own in their place.
  function missedBefore() {
    const at = passed.findLastIndex(({ data }) => data === known.data);
    return (at < 0 && storedVault()?.data !== known.data ? [] : passed.slice(0, at < 0 ? undefined : at)).filter(sealed => !taken.includes(shortOf(sealed)));
  }
  // The vaults that other tabs have stored after the one with this data and before `sealed`.
  const passedSince = (data, sealed) => passed.slice(passed.findLastIndex(old => old.data === data) + 1).filter(old => old.data !== sealed.data && !taken.includes(shortOf(old)));
  // The last of them that old tabs have stored, as [{ sealed, theirs }], from the last one of a newer tab on. That one has
  // taken over all before it. With `isAll` it goes back to the first.
  function openBack(list, open, isAll = false) {
    const found = [];
    for (const sealed of [...list].reverse()) {
      let theirs;
      try { theirs = open(sealed); } catch { break; }
      found.unshift({ sealed, theirs });
      if (!isAll && !isOfOldTab(theirs)) break;
    }
    return found;
  }
  function join({ sealed, theirs }) {
    take(sealed);
    // When two tabs store in the same moment, one vault replaces the other, and a tab with version 1.1.0 always stores only
    // its own. Then this tab adds once more what is missing. After an import (`line` is new) nothing is missing, and because
    // a backup can hold numbers of this tab, it counts from the start under a new name.
    if (sealed.line && sealed.line !== known.line) { steps = []; earlier = {}; versions = []; tab = uid(); }
    if (versions.length && isOfOldTab(theirs)) {
      steps = allSteps();
      const before = vault;
      base = withSteps(theirs, tab, steps);
      vault = joinOldTab(theirs, versions, vault);
      // This page holds what `known` did, so what such a tab has dropped goes back with its numbers.
      earlier = { ...earlier, ...Object.fromEntries(Object.entries(known.vault.seen).filter(([name, count]) => name !== tab && !holds(theirs, name, count))) };
      // Two steps of this page: from the vault of the old tab to the joined one, and what the old tab has changed. When another
      // tab has not heard of the old one yet and stores in the same moment, the second one goes into its vault.
      steps = allSteps();
      if (!sameVault(before, vault)) steps = [...steps, { count: lastCount() + 1, from: before, to: vault, time: Date.now() }];
      base = vault;
    } else {
      const next = withSteps(theirs, tab, steps);
      vault = mergeVaults(base, next, vault);
      base = next;
    }
    key = keys.get(sealed.salt);
    known = { data: sealed.data, line: sealed.line, vault: theirs };
    remember();
  }
  const remember = () => { if (versions.at(-1) !== known.vault) versions = [...versions, known.vault].slice(-300); };
  // The vault with the numbers of what it holds, for storing.
  const counted = (vault, { earlier, tab, count }) => [...Object.entries(earlier).filter(([name, count]) => !holds(vault, name, count)), [tab, count]].reduce((now, [name, count]) => withSeen(now, name, count), vault);
  const lastCount = () => steps.at(-1)?.count || 0;
  const allSteps = () => sameVault(base, vault) ? steps : [...steps, { count: lastCount() + 1, from: base, to: vault, time: Date.now() }];
  // Writes the open vault, encrypted by `made`, or `ready` when it is encrypted already. Returns '' or what is wrong.
  function write(made, ready) {
    // changeStored() can run this once more within the next seconds, when another tab stores in the same moment. It keeps
    // the keys and the steps in `job` until then and no longer.
    const all = allSteps(), job = { tab, earlier, count: all.at(-1)?.count || 0, from: known.vault, steps: all, data: known.data, line: known.line, keys, made, ready };
    storing = true;
    const stored = changeStored(STORED, null, sealed => {
      const opener = job.keys.get(sealed?.salt);
      if (!opener) return undefined;
      if (job.stored && sealed.line !== job.line) return undefined;
      const newest = sealed.data === job.data ? job.from : readVault(opener.open(sealed));
      if (job.stored && holds(newest, job.tab, job.count)) return undefined;
      let joined = withSteps(newest, job.tab, job.steps), result;
      if (!holds(newest, job.tab, job.count) || sealed.salt !== job.made.salt) {
        joined = counted(joined, job);
        result = { ...(newest === job.from && job.ready) || job.made.seal(vaultText(joined)), ...(sealed.line && { line: sealed.line }) };
      }
      job.stored = { data: (result || sealed).data, line: sealed.line, vault: joined };
      return result;
    });
    storing = false;
    if (!stored) {
      // The own note, for when this page is gone, may take the room.
      if (!leftKeys(LEFT + tab).length) return saveProblem();
      try { localStorage.removeItem(LEFT + tab); } catch { return saveProblem(); }
      return write(made, ready);
    }
    if (!job.stored) return REPLACED;
    steps = all.slice(-500);
    known = job.stored;
    if (storedVault()?.data === known.data) keepCopy(storedVault(), known.vault);
    take(known);
    size = known.data?.length || 0;
    const same = sameVault(vault, known.vault);
    vault = base = known.vault;
    remember();
    if (!same) render();
    release();
    return '';
  }
  // Stores the open vault. Returns like takeOver().
  function store() {
    if (!vault) return '';
    const problem = takeOver();
    if (typeof problem !== 'string') return problem.then(late => late ? vault && hold(late) : store());
    if (problem) return hold(problem);
    return hold(write(key));
  }
  // The same for a large vault. When the vault changes while the browser encrypts it, it starts again.
  async function storeAside() {
    for (let tries = 0; tries < 3 && hasChanges() && !takeOver(); tries++) {
      const own = keys, now = vault, ready = await key.sealAside(vaultText(counted(now, { tab, earlier, count: allSteps().at(-1)?.count || 0 })));
      if (keys !== own) return '';
      if (vault === now && hasChanges() && storedVault()?.data === known.data) return hold(write(key, ready));
    }
    return store();
  }
  let size = 0, failed = false;
  // Reports success only when the vault was stored. `first` goes in front of a problem.
  async function persistAndSay(text, first = '') {
    const result = size > LARGE && webCrypto() ? storeAside() : store(), problem = typeof result === 'string' ? result : await result;
    if (!vault) return problem;
    if (problem) say(first + problem + (held ? KEPT + (problem === ERASED || problem === REPLACED || loadProblem(problem) ? ' to keep them.' : ', or free up space in Settings under Browser storage.') : ''));
    else if (text || failed) say(text || 'Your changes are stored.');
    failed = Boolean(problem);
    return problem;
  }
  const typed = saveSoon(() => void persistAndSay());
  // Before the page is hidden, closed or reloaded, and before the vault closes: stores without any waiting.
  function storeNow() {
    typed.flush();
    if (hasChanges()) store();
    // When another tab stores in the same moment, one vault replaces the other. A page that is gone cannot add its changes
    // once more, so the next unlocking or another open tab does, from { time, line, salt, sealed }.
    const last = vault ? steps.filter(({ time }) => time > Date.now() - 5000).map(onlyChanges) : [];
    if (!last.length) return;
    const { data } = known, text = JSON.stringify({ time: Date.now(), line: known.line, salt: key.salt, sealed: key.seal(JSON.stringify({ tab, last })) });
    for (const left of [{ storage: localStorage, note: LEFT + tab, text }, { storage: sessionStorage, note: VAULT_LEFT, text }]) {
      try { left.storage.setItem(left.note, text); } catch { continue; } // no room
      setTimeout(() => { if (storedVault()?.data === data) dropNote(left); }, SETTLED);
      break;
    }
  }
  // Takes a note away, unless there is a newer one in its place.
  function dropNote({ storage, note, text }) { try { if (storage.getItem(note) === text) storage.removeItem(note); } catch { /* storage is blocked */ } }
  // The changes in such notes that `stored`, the vault in `sealed`, does not hold, as [{ storage, note, text, tab, count,
  // last }]. Notes that are of no use any more go. `ring` has the keys, and more are made from the password.
  async function takeLeft(sealed, stored, ring, password) {
    const missing = [], notes = leftKeys().map(note => ({ storage: localStorage, note }));
    for (const left of [...notes, { storage: sessionStorage, note: VAULT_LEFT }]) {
      left.text = left.storage.getItem(left.note);
      if (left.text === null) continue;
      let noted = null;
      try { noted = JSON.parse(left.text); } catch { /* damaged */ }
      // Version 1.1.0 drops the line. Otherwise another line means that the vault was replaced on purpose.
      if (typeof noted?.salt !== 'string' || sealed.line && sealed.line !== noted.line) { dropNote(left); continue; }
      if (!ring.has(noted.salt)) try { ring.set(noted.salt, await sealer(password, noted.salt)); } catch { continue; }
      try {
        const { tab: own, last } = JSON.parse(ring.get(noted.salt).open(noted.sealed)), { count } = last.at(-1);
        const isHeld = holds(stored, own, count) || sameVault(withSteps(stored, own, last), stored);
        if (!isHeld && own !== tab) missing.push({ ...left, tab: own, count, last });
        // Within the first seconds another tab can still replace the vault that holds them.
        else if (isHeld && !(noted.time > Date.now() - SETTLED)) dropNote(left);
      } catch { dropNote(left); }
    }
    return missing;
  }
  const withLeft = (stored, missing) => missing.reduce((now, { tab, last }) => withSteps(now, tab, last), stored);
  const countsOf = missing => Object.fromEntries(missing.map(({ tab, count }) => [tab, count]));
  // While the vault is open: adds what a tab has noted that closed meanwhile.
  let noteTimer = 0;
  const checkSoon = () => { clearTimeout(noteTimer); noteTimer = setTimeout(() => void checkLeft(), SETTLED + 100); };
  async function checkLeft() {
    const own = keys;
    if (!own || !leftKeys().length) return;
    const problem = await takeOver(), sealed = storedVault();
    if (keys !== own || problem || !sealed) return;
    const missing = await takeLeft(sealed, known.vault, own, master);
    if (keys !== own) return;
    if (!missing.length) { if (hasChanges()) await persistAndSay(); return; }
    endTyping();
    // What came back already after a tab with version 1.1.0 had dropped it only needs its number in the stored vault.
    const lost = missing.filter(({ tab, count }) => !(earlier[tab] >= count)), added = withLeft(vault, lost);
    if (sameVault(added, base)) steps = [...steps, { count: lastCount() + 1, from: base, to: added, time: Date.now() }];
    vault = added;
    earlier = { ...earlier, ...countsOf(lost) };
    if (lost.length) render();
    if (!await persistAndSay(lost.length ? 'Changes from a closed tab were added.' : '')) missing.forEach(dropNote);
  }
  const onLeft = ({ key: name, newValue }) => { if (vault && newValue && name?.startsWith(LEFT)) checkSoon(); };
  addEventListener('storage', onLeft);
  const onHidden = () => { if (document.visibilityState === 'hidden') storeNow(); };
  document.addEventListener('visibilitychange', onHidden);
  for (const name of LEAVING) addEventListener(name, storeNow);
  const endWatch = watchStored(STORED, async () => {
    if (storing) return;
    if (!vault) { showVaultState(); return; }
    const own = keys, result = takeOver();
    let problem = typeof result === 'string' ? result : await result;
    // An import that finds no room puts the old vault back at once, but the message about that can come after the first one
    // was worked off, so look again before the vault closes.
    if (keys === own && problem === REPLACED && !hasChanges()) {
      await new Promise(done => { setTimeout(done, 200); });
      if (keys === own) problem = await takeOver();
    }
    if (keys !== own) return;
    if (problem && !hasChanges()) lockNow(problem === ERASED ? problem : problem === REPLACED ? problem + ' Unlock it with its own master password.' : 'Another tab has changed the vault. ' + problem);
    else if (problem || hasChanges()) await persistAndSay();
    else release();
  });
  const endWatchEarlier = watchStored(EARLIER, showVaultState);

  // ---- Changes and undo
  const endTyping = () => { const last = undoStack.at(-1); if (last) last.typing = ''; };
  // `typing` names a field: everything typed there in a row is one step.
  function change(next, typing = '') {
    const last = undoStack.at(-1);
    if (typing && last?.typing === typing) last.to = next;
    else undoStack.push({ from: vault, to: next, typing });
    if (undoStack.length > 40) undoStack.shift();
    redoStack = [];
    vault = next;
  }
  async function travel(from, to, nothing, done) {
    endTyping();
    if (isLocked()) return;
    let step = from.pop();
    while (step && sameVault(step.from, step.to)) step = from.pop(); // typed and taken back by hand
    if (!step) { say(nothing); return; }
    const before = vault, after = from === undoStack ? mergeVaults(step.to, vault, step.from, true) : mergeVaults(step.from, vault, step.to, true);
    if (sameVault(before, after)) { say(`Nothing was ${from === undoStack ? 'undone' : 'redone'}, because another tab has changed the same part of the vault since.`); return; }
    to.push(step);
    vault = after;
    render();
    await persistAndSay(done);
  }
  const undo = () => travel(undoStack, redoStack, 'Nothing to undo.', 'Undone. The vault was re-saved.');
  const redo = () => travel(redoStack, undoStack, 'Nothing to redo.', 'Redone. The vault was re-saved.');

  // ---- Locking and unlocking
  function isLocked() {
    if (!vault) say('Unlock the vault first.');
    return !vault;
  }
  const contents = () => [many(vault.entries.length, 'entry', 'entries'), many(vault.files.length, 'file'), many(vault.keys.length, 'key')];
  function syncSummary() {
    const sel = vault?.entries.find(e => e.id === selectedEntryId);
    put($('[data-vault-summary]'), vault
      ? `${vault.label || 'Vault'} · ${contents().join(' · ')}${sel ? ` · selected: ${sel.title.trim() || 'entry without a title'}` : ''}`
      : 'Locked');
    put($('[data-backup-name]'), `Backup file: ${backupName()}`);
    if (vault) showDoubts();
  }
  const backupName = () => `${slug(vault?.label || '', { max: 80, fallback: 'vault-backup' })}.json`;
  const bumpActivity = () => { active = Date.now(); };
  for (const type of ['pointerdown', 'keydown', 'input']) host.addEventListener(type, bumpActivity);
  // Once a second, so that a computer that wakes up locks at once.
  const tick = () => {
    if (Date.now() - active >= IDLE) lockNow('Vault locked after 5 idle minutes.');
    else if (Date.now() >= nextCodes) void showCodes();
  };
  // Leaves nothing of the vault in the page: no texts, no passwords, no codes.
  function closeVault() {
    vault = known = base = master = keys = key = held = saved = null;
    failed = false;
    nextCodes = 0;
    steps = []; earlier = {}; versions = []; taken = [];
    clearTimeout(noteTimer);
    selectedEntryId = null;
    undoStack = []; redoStack = [];
    clearInterval(ticker);
    cards.clear();
    strengths.clear();
    for (const box of $$('[data-doubts], [data-entry-list], [data-totp-list], [data-file-list], [data-key-list], [data-sign-key]')) { box.replaceChildren(); filled.delete(box); }
    for (const field of $$('[data-master], [data-entry-search], [data-gen-out], [data-sign-message], [data-sign-out], [data-verify-message], [data-verify-sig]')) field.value = '';
    $('[data-key-name]').value = $('[data-key-name]').defaultValue;
    $('[data-gen-strength]').textContent = '';
    $('[data-verify-out]').textContent = TRIES_ALL;
    $('[data-totp-note]').textContent = '';
    generated = null;
    [createDialog, changeDialog, importDialog].forEach(dialog => dialog.close());
  }
  // Shows the part of the page for an open or for a closed vault. If the other one had the focus, a field in this one gets
  // it. On a phone that would open the keyboard, so there it is a button.
  function showPart(isOpen, hadFocus) {
    $('[data-vault-layout]').hidden = !isOpen;
    $('[data-locked-panel]').hidden = isOpen;
    if (!hadFocus || document.activeElement?.checkVisibility?.() && host.contains(document.activeElement)) return;
    const [field, button] = isOpen ? ['[data-entry-search]', '[data-add-entry]'] : ['[data-master]', '[data-unlock]'];
    $(matchMedia('(pointer: coarse)').matches ? button : field).focus({ preventScroll: true });
  }
  function lockNow(message = 'Locked.') {
    const hadFocus = host.contains(document.activeElement);
    storeNow();
    closeVault();
    restart();
    showPart(false, hadFocus);
    syncSummary();
    showVaultState();
    say(message);
  }
  function showVaultState() {
    showKept();
    const stored = storedVault();
    $('[data-vault-state]').textContent = unsaved.length ? `This page holds changes that are not stored in the browser yet. ${!stored ? 'The vault was erased in another tab. Download these changes, then import the file here to have the vault back.'
      : unsaved.some(isOfStored) ? 'Unlock the vault to store them.' : 'They open with the master password that the vault had when they were made.'}`
      : stored ? 'A vault exists in this profile. Enter its master password to unlock.' : 'No vault yet. Create one with a master password.';
    const earlier = load(EARLIER, []);
    fill($('[data-earlier]'), earlier.length ? `<div class="vault-panel"><h4>Earlier vaults</h4>
      <p class="muted">A backup or a tab with an older version of LocalKit has replaced them. Each opens with the master password it had.</p>
      ${earlier.map(({ time }) => `<div class="earlier-row"><span>Replaced ${esc(new Date(time).toLocaleString())}</span>
        <button type="button" class="button secondary-button" data-earlier-use="${time}">Bring back</button>
        <button type="button" class="button secondary-button" data-earlier-get="${time}">Download</button>
        <button type="button" class="button secondary-button" data-earlier-del="${time}">Delete</button></div>`).join('')}</div>` : '');
  }
  // Whether the changes open with the same key as the stored vault.
  const isOfStored = ({ mine }) => mine.salt === storedVault()?.salt;
  // The changes that could not be stored. Those of the open vault are not listed, because its backup holds them.
  function showKept() {
    const shown = unsaved.filter(item => item !== held);
    fill($('[data-kept]'), shown.length ? `<div class="vault-panel"><h4>Changes that are not stored</h4>
      <p class="muted">They are kept only until this page closes. They open with the master password that the vault had when they were made.</p>
      ${shown.map(({ time, safe }) => `<div class="earlier-row"><span>From ${esc(new Date(time).toLocaleString())}${safe ? ', downloaded' : ''}</span>
        <button type="button" class="button secondary-button" data-kept-get="${time}">Download these changes</button>
        <button type="button" class="button secondary-button" data-kept-del="${time}">Discard them</button></div>`).join('')}</div>` : '');
  }
  $('[data-kept]').addEventListener('click', event => {
    const { keptGet, keptDel } = event.target.closest('button')?.dataset || {}, chosen = unsaved.find(({ time }) => String(time) === (keptGet || keptDel));
    if (!chosen) return;
    if (keptGet) {
      download(chosen.mine, 'unsaved-changes.json', `It opens with the master password that the vault had when they were made.${storedVault() ? '' : ' Import it to have the vault back.'}`);
      keep(unsaved.map(item => item === chosen ? { ...item, safe: true } : item));
    } else {
      if (!chosen.safe && !confirm('Discard these changes? They are stored nowhere else and cannot be recovered.')) return;
      keep(unsaved.filter(item => item !== chosen));
      say('The changes were discarded.');
    }
    if (!vault) showVaultState();
  });
  // What stands in the way of another vault in the place of the stored one, or ''.
  const whyNot = () => {
    const open = unsaved.filter(({ safe }) => !safe);
    return !open.length ? '' : `this page still holds changes that are not stored. ${open.includes(held) ? 'Download an encrypted backup of the vault first.' : 'Download or discard them first.'}`;
  };
  function openVault({ sealed, line = storedVault()?.line, current, mine, kept = null, backed = null, earlier: before = {}, made, ring, password }) {
    const hadFocus = host.contains(document.activeElement);
    closeVault();
    earlier = before;
    vault = mine || current;
    known = { data: sealed?.data, line, vault: current };
    base = current;
    take(known);
    remember();
    tab = uid();
    master = password;
    keys = ring;
    key = made;
    held = kept;
    saved = backed;
    size = (sealed || kept.mine).data.length;
    if (sealed && !isByOldTab(sealed, current)) keepCopy({ ...sealed, ...(line && { line }) }, current);
    showKept();
    selectedEntryId = vault.entries[0]?.id || null;
    showPart(true, hadFocus);
    render();
    bumpActivity();
    ticker = setInterval(tick, 1000);
    checkSoon();
    sayOpen();
  }
  function sayOpen() {
    const open = doubtsOf(vault);
    say(`Vault unlocked. ${contents().join(', ')}.${open.length ? ' ' + askText(open) : ''}`);
  }
  // For the buttons that make a key from a password, which takes a moment. The button waits until that has ended.
  const slowly = (selector, run) => $(selector).addEventListener('click', async ({ currentTarget }) => {
    const release = holdButton(currentTarget);
    try { await run(); } finally { release(); }
  });
  // Returns a sealer, or says why there is none.
  async function sealerOr(first, password) {
    try { return await sealer(password); } catch (error) { say(first + (loadProblem(error) || error.message)); return null; }
  }
  const whyClosed = error => error instanceof DecryptError ? 'Wrong master password.' : error instanceof NotAVault ? error.message + ' Import a backup of the vault to replace it.' : loadProblem(error) || 'The stored vault is damaged and cannot be read. Import a backup to replace it.';
  slowly('[data-unlock]', async () => {
    const sealed = storedVault(), waiting = unsaved, password = $('[data-master]').value;
    if (!sealed && !waiting.length) { say('No vault exists yet. Create one below.'); return; }
    if (!password) { say('Type the master password.'); return; }
    const ring = new Map();
    const read = async payload => {
      if (!ring.has(payload.salt)) ring.set(payload.salt, await sealer(password, payload.salt));
      return readVault(ring.get(payload.salt).open(payload));
    };
    let current, mine, from, kept, problem, left = [];
    for (const item of waiting) {
      try { [from, mine] = [await read(item.from), await read(item.mine)]; kept = item; break; } catch (error) { problem = error; }
    }
    if (sealed) try { current = await read(sealed); } catch (error) { problem = error; }
    // An old tab has stored while this page had the vault closed. Then it opens as it was before, and store() takes over what
    // was stored since then.
    let first = null, isEarlier = false;
    const copy = sealed && !waiting.length && (!current || isByOldTab(sealed, current)) && await replacedCopy(sealed), opens = copy && await read(copy.sealed).then(() => true, error => error instanceof DecryptError ? false : null);
    // The copy has the password that was typed, or the old tab has stored with another one without knowing everything.
    if (copy && (current ? opens === false && markOf(current) !== copy.mark : problem instanceof DecryptError && opens)) isEarlier = true;
    if (closed || vault) return;
    if (isEarlier) { keepEarlier(copy.sealed); if (!current) { showVaultState(); say(`An older tab has stored the vault with another master password. ${whereEarlier(copy.sealed)}`); return; } }
    if (current && !waiting.length && isOfOldTab(current)) {
      const before = [...(opens && !passed.some(({ data }) => data === copy.sealed.data) ? [copy.sealed] : []), ...(leadingHere(passed) === passed ? passedSince(null, sealed) : [])];
      try { await Promise.all([...new Set(before.map(({ salt }) => salt))].filter(salt => !ring.has(salt)).map(salt => sealer(password, salt).then(made => ring.set(salt, made)))); }
      catch (error) { say(whyClosed(error)); return; }
      first = openBack(before, payload => readVault(ring.get(payload.salt).open(payload), current))[0];
    }
    if (current && !waiting.length) left = await takeLeft(sealed, current, ring, password);
    if (closed || vault) return;
    if (!current && !mine) { say(whyClosed(problem)); return; }
    const backed = kept?.safe ? mine : null;
    if (mine && current) mine = mergeVaults(from, current, mine);
    else if (left.length) mine = withLeft(current, left);
    if (first) openVault({ sealed: first.sealed, line: first.sealed.line, current: first.theirs, mine: left.length ? withLeft(first.theirs, left) : undefined, earlier: countsOf(left), made: ring.get(first.sealed.salt), ring, password });
    else openVault({ sealed: current && sealed, current: current || from, mine, kept, backed, earlier: countsOf(left), made: ring.get((current ? sealed : kept.mine).salt), ring, password });
    // So that the text below names what is there after that.
    if (first) { const problem = await takeOver(); if (!vault) return; if (!problem) sayOpen(); }
    if (isEarlier) say(`${status.textContent} An older tab has stored the vault with another master password, and it did not know everything that was in it. ${whereEarlier(copy.sealed)}`);
    const text = status.textContent;
    // Stores what waited here, and takes over what another tab has stored in the meantime.
    if ((mine || hasChanges() || storedVault()?.data !== known.data) && !await persistAndSay(text)) left.forEach(dropNote);
    if (waiting.length && !mine) say(text + ' This page also holds changes that were not stored. They open with the master password from before.');
  });
  $('[data-master]').addEventListener('keydown', e => { if (e.key === 'Enter') $('[data-unlock]').click(); });

  // ---- Backups
  // Puts a vault that an old tab has replaced to the earlier ones. Without room there it stays in this page.
  function keepEarlier(sealed) {
    const list = load(EARLIER, []), isThere = list.some(item => item.sealed.data === sealed.data);
    if (isThere || saveText(EARLIER, JSON.stringify([...list, { time: Date.now(), sealed }]), true)) void vaultCopy('delete').catch(() => {});
    else if (!unsaved.some(({ mine }) => mine.data === sealed.data)) keep([...unsaved, { mine: sealed, from: sealed, time: Date.now(), safe: false }]);
  }
  const whereEarlier = sealed => load(EARLIER, []).some(item => item.sealed.data === sealed.data) ? 'The vault from before that is on the lock screen under “Earlier vaults”. It opens with the master password it had.'
    : 'The browser storage has no room for the vault from before that. Download it under “Changes that are not stored”.';
  // Puts another vault in the place of the stored one. The old one goes to the earlier vaults, or away when `keep` is false.
  function replaceVault(payload, { keep, drop }) {
    const list = load(EARLIER, []), old = storedVault();
    const next = [...list.filter(({ time }) => time !== drop), ...(keep && old?.data ? [{ time: Date.now(), sealed: old }] : [])];
    if (!sameState(next, list) && !saveText(EARLIER, JSON.stringify(next), true)) return 'The browser storage has no room to keep the vault that is here now as well. Download an encrypted backup of it, then import without keeping it.';
    storing = true;
    // Always the same text, because changeStored() can run it once more.
    const replacement = { ...payload, line: uid() }, stored = changeStored(STORED, null, () => replacement);
    storing = false;
    if (stored) { restart(); return ''; }
    saveText(EARLIER, JSON.stringify(list), true);
    return saveProblem();
  }
  let importing = null, importName = ''; // the chosen backup while its password is asked for, and the name of its file
  onFiles($('[data-import-backup]'), async ([file]) => {
    let payload = null;
    try { payload = JSON.parse(await file.text()); } catch { /* not a backup */ }
    const gone = !payload && await isGone(file);
    if (closed) return;
    if (gone) { say(goneNote(file.name, { again: 'Choose' }) + ' Nothing was imported.'); return; }
    if (payload?.app !== 'localkit-backup' || ![payload.salt, payload.iv, payload.data].every(part => typeof part === 'string' && part)) {
      say(`${file.name} is not an encrypted LocalKit backup, or it is damaged. Nothing was imported.`);
      return;
    }
    say('');
    importDialog.open();
    importing = payload;
    importName = file.name;
    $('[data-import-keep-row]').hidden = !storedVault();
    sayReplaced();
  });
  function sayReplaced() {
    const lost = $('[data-import-keep]').checked ? 'You can bring the replaced vault back on the lock screen.' : 'The vault that is here now is then lost for good.';
    $('[data-import-about]').textContent = `${importName} opens with the master password that its vault had.${storedVault() ? ` It takes the place of the vault in this browser. ${lost}` : ''}`;
  }
  $('[data-import-keep]').addEventListener('change', () => { if (importing) sayReplaced(); });
  slowly('[data-import-go]', async () => {
    const payload = importing, password = $('[data-import-master]').value;
    if (!payload) return;
    if (!password) { say('Type the master password of the backup.'); return; }
    let current, made;
    try { made = await sealer(password, payload.salt); current = readVault(made.open(payload)); }
    catch (error) {
      if (importing === payload) say((error instanceof DecryptError ? 'Wrong master password, or the file is damaged.' : error instanceof NotAVault ? error.message : loadProblem(error) || 'The file is damaged.') + ' Nothing was imported.');
      return;
    }
    if (closed || importing !== payload) return;
    storeNow();
    const reason = whyNot();
    if (reason) { say('Nothing was imported, because ' + reason); return; }
    const same = storedVault()?.data === payload.data;
    const problem = same ? '' : replaceVault(payload, { keep: $('[data-import-keep]').checked });
    if (problem) { say(problem + ' Nothing was imported.'); return; }
    keep([]);
    openVault({ sealed: payload, current, made, ring: new Map([[payload.salt, made]]), password });
    say(`Backup imported. ${status.textContent}`);
  });
  $('[data-earlier]').addEventListener('click', event => {
    const { earlierUse, earlierGet, earlierDel } = event.target.closest('button')?.dataset || {};
    const chosen = load(EARLIER, []).find(({ time }) => String(time) === (earlierUse || earlierGet || earlierDel));
    if (!chosen) return;
    if (earlierGet) { download(chosen.sealed, 'earlier-vault.json', 'It opens with the master password it had.'); return; }
    if (earlierDel) {
      if (!confirm('Delete this earlier vault? It cannot be recovered.')) return;
      changeStored(EARLIER, [], list => list.filter(item => item.sealed.data !== chosen.sealed.data));
      say('The earlier vault was deleted.');
    } else {
      const reason = whyNot(), problem = reason ? 'The earlier vault was not brought back, because ' + reason : replaceVault(chosen.sealed, { keep: true, drop: chosen.time });
      if (!problem) keep([]);
      say(problem || 'The earlier vault is back. Unlock it with the master password it had.');
    }
    showVaultState();
  });
  function download(sealed, name, opens = 'It only opens with the master password.') {
    const link = links.link(new Blob([JSON.stringify(sealed, null, 2)], { type: 'application/json' }), name);
    link.dataset.noLibrary = '';
    document.body.append(link); link.click(); link.remove();
    say(`Encrypted backup ${name} downloaded. ${opens}`);
  }
  const doLock = () => lockNow();
  const doBackup = () => {
    storeNow();
    const stored = storedVault();
    if (!vault) {
      if (stored) download(stored, backupName(), `It only opens with the master password.${unsaved.length ? ' It does not hold the changes that are not stored.' : ''}`);
      else say(unsaved.length ? 'No vault is stored. Download the changes that are not stored instead.' : 'Nothing to export.');
      return;
    }
    // What is open can be newer than what is stored, and can have another master password.
    download(!hasChanges() && stored?.data === known.data ? stored : key.seal(JSON.stringify(vault)), backupName(), held ? `It opens with the master password with which you unlocked this vault.${stored ? '' : ' To store the vault again, import this file.'}` : undefined);
    saved = vault;
    if (held) keep(unsaved.map(item => item === held ? held = { ...item, safe: true } : item));
  };
  $('[data-lock]').addEventListener('click', doLock);
  $('[data-lock-top]').addEventListener('click', doLock);
  $('[data-export-backup]').addEventListener('click', doBackup);
  $('[data-export-backup-top]').addEventListener('click', doBackup);

  // ---- Entries
  const cards = new Map(); // id of an entry -> its card
  const list = $('[data-entry-list]');
  const entryOf = id => vault?.entries.find(e => e.id === id);
  const visibleEntries = () => {
    const q = $('[data-entry-search]').value.trim().toLowerCase();
    return vault.entries.filter(e => !q || [e.title, e.username, e.url, e.category].join(' ').toLowerCase().includes(q) || cards.get(e.id)?.contains(document.activeElement));
  };
  function makeCard(id) {
    const card = document.createElement('div');
    card.className = 'vault-entry';
    card.dataset.entry = id;
    card.innerHTML = `<input type="text" data-f="title" placeholder="Title" aria-label="Title">
      <input type="text" data-f="username" placeholder="Username" aria-label="Username">
      <div>
        <span class="password-field"><input type="password" data-f="password" placeholder="Password" aria-label="Password"><button type="button" class="icon-button" data-show aria-pressed="false" title="Show password" aria-label="Show password">👁</button></span>
        <span class="muted" data-strength></span>
      </div>
      <input type="text" data-f="url" placeholder="URL" aria-label="URL">
      <input type="text" data-f="category" placeholder="Category" aria-label="Category">
      <input type="text" data-f="totpSecret" placeholder="TOTP secret (Base32, optional)" aria-label="TOTP secret">
      <div class="widget-controls">
        <button type="button" class="button secondary-button" data-copy-field="username">Copy user</button>
        <button type="button" class="button secondary-button" data-copy-field="password">Copy password</button>
        <button type="button" class="button secondary-button" data-gen-for>Generate password</button>
        <button type="button" class="button secondary-button" data-del-entry>Delete</button>
      </div>
      <textarea data-f="notes" rows="2" placeholder="Notes" aria-label="Notes"></textarea>`;
    return card;
  }
  // One after the other, so that a long list does not hold up the page.
  const strengths = new Map(); // password -> promise of its rating
  let line = Promise.resolve();
  function strengthOf(password) {
    if (!strengths.has(password)) {
      line = line.then(() => new Promise(done => setTimeout(done))).then(() => rateTyped(password));
      strengths.set(password, line);
    }
    return strengths.get(password);
  }
  // A password from the generator counts by how it was made, every other one by its pieces.
  async function showStrength(card, { id, password, generated: made }) {
    const strength = !password ? null : made?.password === password && Number.isFinite(made.bits) ? rate(made.bits) : await strengthOf(password);
    if (cards.get(id) === card && entryOf(id)?.password === password) put(card.querySelector('[data-strength]'), strength ? `${strength.bits} bits · ${strength.label}` : '');
  }
  const showSelected = () => cards.forEach((card, id) => card.classList.toggle('selected', id === selectedEntryId));
  // Cards stay in the page while their entry is shown, so that typing goes on when another tab changes something.
  function renderEntries() {
    const shown = visibleEntries();
    // Generate, Use and Delete must not work on an entry that the search hides.
    if (!shown.some(e => e.id === selectedEntryId)) selectedEntryId = shown[0]?.id || null;
    for (const [id, card] of cards) if (!shown.some(e => e.id === id)) { card.remove(); cards.delete(id); }
    list.querySelector(':scope > p')?.remove();
    shown.forEach((entry, index) => {
      if (!cards.has(entry.id)) cards.set(entry.id, makeCard(entry.id));
      const card = cards.get(entry.id);
      card.querySelectorAll('[data-f]').forEach(input => { if (input.value !== entry[input.dataset.f]) input.value = entry[input.dataset.f]; });
      if (list.children[index] !== card) list.insertBefore(card, list.children[index] || null);
      void showStrength(card, entry);
    });
    if (!shown.length) list.innerHTML = `<p class="muted">${vault.entries.length ? 'No entries match.' : 'No entries yet.'}</p>`;
    showSelected();
    syncSummary();
  }
  // ---- What a tab with version 1.1.0 has left in doubt (joinOldTab() in shared/vault-data.js)
  const KINDS = { entries: 'Entry', files: 'File', keys: 'Key' };
  const doubtName = ({ list, item }) => list === 'entries' ? `${item.title.trim() || 'Entry without a title'}${(item.username || item.url).trim() ? ` (${(item.username || item.url).trim()})` : ''}` : item.name.trim() || `${KINDS[list]} without a name`;
  const WHY = { deleted: 'It was deleted in the older tab.', maybe: 'It is missing in the older tab, which perhaps never had it.', back: 'It was deleted before, and the older tab has stored it again.' };
  function askText(doubts) {
    const names = doubts.slice(0, 3).map(doubtName).join(', ') + (doubts.length > 3 ? ` and ${doubts.length - 3} more` : '');
    return `An older tab has changed the vault. Choose above the entries whether to delete or keep: ${names}.`;
  }
  function showDoubts() {
    const doubts = doubtsOf(vault);
    fill($('[data-doubts]'), doubts.length ? `<div class="vault-panel" role="group" aria-label="Delete or keep"><h4>Delete these here too?</h4>
      <p class="muted">A tab that still runs an older version of LocalKit has stored this vault, and it does not say for sure what was deleted there. Everything stays until you choose. Reload that tab so that this does not happen again.</p>
      ${doubts.map(doubt => `<div class="earlier-row"><span><strong>${esc(doubtName(doubt))}</strong> <small>${KINDS[doubt.list]}. ${WHY[doubt.why]}</small></span>
        <button type="button" class="button secondary-button" data-doubt-del="${esc(doubt.name)}" aria-label="Delete ${esc(doubtName(doubt))}">Delete</button>
        <button type="button" class="button secondary-button" data-doubt-keep="${esc(doubt.name)}" aria-label="Keep ${esc(doubtName(doubt))}">Keep</button></div>`).join('')}
      ${doubts.length > 1 ? `<div class="earlier-row"><button type="button" class="button secondary-button" data-doubt-del="">Delete all ${doubts.length}</button><button type="button" class="button secondary-button" data-doubt-keep="">Keep all ${doubts.length}</button></div>` : ''}</div>` : '');
  }
  $('[data-doubts]').addEventListener('click', async event => {
    const { doubtDel, doubtKeep } = event.target.closest('button')?.dataset || {}, name = doubtDel ?? doubtKeep;
    if (!vault || name === undefined) return;
    const asked = doubtsOf(vault).filter(doubt => !name || doubt.name === name).map(doubt => doubt.name);
    // The answer counts for everything that other tabs have stored before it.
    await takeOver();
    if (!vault) return;
    const chosen = doubtsOf(vault).filter(doubt => asked.includes(doubt.name)), what = chosen.length === 1 ? doubtName(chosen[0]) : `${chosen.length} items`;
    if (!chosen.length) return;
    change(answerDoubts(vault, chosen.map(doubt => doubt.name), doubtDel !== undefined));
    render();
    ($('[data-doubts] button') || $('[data-entry-search]')).focus();
    await persistAndSay(doubtDel === undefined ? `Kept ${what}.` : `Deleted ${what}. Undo brings ${chosen.length === 1 ? 'it' : 'them'} back.`);
  });
  function render() {
    renderEntries();
    renderFiles();
    renderKeys();
    void showCodes();
  }
  const select = id => {
    if (!id || id === selectedEntryId) return;
    selectedEntryId = id;
    showSelected();
    syncSummary();
  };
  const cardOf = node => node.closest?.('[data-entry]');
  // Takes the text of a field into the vault. Returns false when it is there already.
  function takeField(input) {
    const id = cardOf(input)?.dataset.entry, name = input.dataset.f, entry = entryOf(id);
    if (!entry || !name || entry[name] === input.value) return false;
    change(withEntry(vault, id, { [name]: input.value, ...(name === 'password' ? { generated: undefined } : {}) }), `${id} ${name}`);
    if (name === 'password') void showStrength(cards.get(id), entryOf(id));
    if (name !== 'password' && name !== 'notes') void showCodes();
    syncSummary();
    return true;
  }
  list.addEventListener('input', ({ target }) => { if (takeField(target)) typed.later(); });
  list.addEventListener('change', ({ target }) => {
    if (takeField(target)) typed.later();
    endTyping();
    typed.flush();
  });
  async function setPassword(id, made, text) {
    change(withEntry(vault, id, { password: made.password, generated: made }));
    renderEntries();
    await persistAndSay(text);
  }
  async function deleteEntry(id) {
    change({ ...vault, entries: vault.entries.filter(e => e.id !== id) });
    if (selectedEntryId === id) selectedEntryId = vault.entries[0]?.id || null;
    renderEntries();
    void showCodes();
    await persistAndSay('Entry deleted.');
  }
  // Clicks count too, because not every browser focuses a button that is pressed.
  list.addEventListener('focusin', event => select(cardOf(event.target)?.dataset.entry));
  list.addEventListener('click', async event => {
    const card = cardOf(event.target), id = card?.dataset.entry, entry = entryOf(id);
    if (!entry) return;
    select(id);
    const { show, copyField, genFor, delEntry } = event.target.closest('button')?.dataset || {};
    if (show != null) {
      const input = card.querySelector('[data-f="password"]'), shown = input.type === 'password';
      input.type = shown ? 'text' : 'password';
      card.querySelector('[data-show]').setAttribute('aria-pressed', shown);
    } else if (copyField) await copyAndSay(entry[copyField], say, 'Copied ' + copyField + '.', `There is no ${copyField} in ${titleOf(entry)} yet.`);
    else if (genFor != null) await setPassword(id, generate(), 'New password generated for ' + titleOf(entry) + '.');
    else if (delEntry != null) await deleteEntry(id);
  });
  $('[data-entry-search]').addEventListener('input', renderEntries);
  $('[data-add-entry]').addEventListener('click', async () => {
    if (!vault) return;
    const entry = { id: uid(), title: 'New entry', username: '', password: '', url: '', category: '', notes: '', totpSecret: '' };
    change({ ...vault, entries: [entry, ...vault.entries] });
    selectedEntryId = entry.id;
    $('[data-entry-search]').value = '';
    renderEntries();
    await persistAndSay('Entry added.');
  });

  // ---- Generator
  let generated = null; // the password shown in the generator, as makePassword() returns it
  function generate() {
    if ($('[data-gen-memorable]').checked) return makePhrase();
    const field = $('[data-gen-length]');
    const length = field.value === '' ? 20 : Math.min(128, Math.max(4, Math.round(Number(field.value))));
    if (field.value !== String(length)) field.value = length;
    return makePassword({ length, symbols: $('[data-gen-symbols]').checked });
  }
  const runGenerator = () => {
    generated = generate();
    $('[data-gen-out]').value = generated.password;
    const s = rate(generated.bits);
    $('[data-gen-strength]').textContent = `${s.bits} bits · ${s.label}`;
  };
  $('[data-gen-run]').addEventListener('click', runGenerator);
  $('[data-gen-copy]').addEventListener('click', async () => {
    await copyAndSay($('[data-gen-out]').value, say, 'Generated password copied.', 'Generate a password first.');
  });
  $('[data-gen-fill]').addEventListener('click', async () => {
    if (!vault?.entries.length) { say('Add an entry first.'); return; }
    const target = entryOf(selectedEntryId);
    if (!target) { say('Select an entry first.'); return; }
    if (!generated) runGenerator();
    await setPassword(target.id, generated, 'Password for ' + titleOf(target) + ' set from the generator.');
  });

  // ---- One-time codes
  let codeRun = 0;
  let nextCodes = 0; // When the code for them could not be loaded, the page does not ask for it again every second.
  async function showCodes() {
    const run = ++codeRun, now = Date.now(), withSecret = vault?.entries.filter(e => e.totpSecret.trim()) || [];
    const codes = await Promise.all(withSecret.map(e => totpCode(e.totpSecret.trim(), now).catch(error => loadProblem(error) ? error : 'invalid secret')));
    if (run !== codeRun || !vault) return;
    const box = $('[data-totp-list]');
    const problem = codes.map(code => loadProblem(code)).find(Boolean) || '';
    nextCodes = problem ? now + 10000 : 0;
    put($('[data-totp-note]'), problem && 'The codes cannot be shown. ' + problem);
    fill(box, withSecret.map(() => '<div class="totp-row"><strong></strong><code></code><span class="muted"></span><button type="button" class="button secondary-button" data-copy-code>Copy code</button></div>').join('') || '<p class="muted">No TOTP secrets yet. Paste one into an entry.</p>');
    withSecret.forEach((entry, index) => {
      const [title, code, left, copy] = box.children[index].children, valid = /^\d+$/.test(codes[index]);
      const name = entry.title.trim() || 'Entry without a title', same = withSecret.some(other => other !== entry && other.title.trim() === entry.title.trim());
      const more = same && (entry.username || entry.url || entry.category).trim();
      put(title, more ? `${name} (${more})` : name);
      put(code, typeof codes[index] === 'string' ? codes[index] : 'no code');
      put(left, valid ? `refreshes in ${30 - Math.floor(now / 1000) % 30}s` : '');
      copy.hidden = !valid;
      copy.setAttribute('aria-label', `Copy code for ${title.textContent}`);
    });
  }
  $('[data-totp-list]').addEventListener('click', async event => {
    const row = event.target.closest('[data-copy-code]')?.parentElement;
    if (row) await copyAndSay(row.querySelector('code').textContent, say, `Copied the code for ${row.querySelector('strong').textContent}.`);
  });
  $('[data-totp-refresh]').addEventListener('click', showCodes);

  // ---- Files
  const renderFiles = () => fill($('[data-file-list]'), vault.files.map(f => `<div class="layer-row" data-file-row="${esc(f.id)}" role="group" aria-label="${esc(f.name)}">
      <strong>${esc(f.name)}</strong><small>${(f.data.length / 1024).toFixed(1)} KB stored</small>
      <button type="button" class="button secondary-button" data-file-dl="${esc(f.id)}">Download</button>
      <button type="button" class="button secondary-button" data-file-del="${esc(f.id)}">Delete</button>
    </div>`).join('') || '<p class="muted">No files stored.</p>');
  $('[data-file-list]').addEventListener('click', async event => {
    const { fileDl, fileDel } = event.target.closest('button')?.dataset || {};
    const file = vault?.files.find(f => f.id === (fileDl || fileDel));
    if (!file) return;
    if (fileDl) {
      let bytes;
      try { bytes = fromBase64(file.data); } catch { say(`${file.name} is damaged and cannot be downloaded.`); return; }
      const link = links.link(new Blob([bytes], { type: file.type || 'application/octet-stream' }), file.name);
      // Your Files would keep a readable copy.
      link.dataset.noLibrary = '';
      document.body.append(link); link.click(); link.remove();
      return;
    }
    change({ ...vault, files: vault.files.filter(f => f !== file) });
    renderFiles();
    syncSummary();
    await persistAndSay('File removed from vault.');
  });
  onFiles($('[data-add-file]'), async ([file]) => {
    if (!vault) return;
    if (file.size > 2 * 1024 * 1024) { say('File is over 2 MB. The vault only holds small files.'); return; }
    const own = keys, bytes = await file.arrayBuffer().catch(() => null);
    if (keys !== own) return;
    if (!bytes) { say(goneNote(file.name, { again: 'Choose' })); return; }
    const added = { id: uid(), name: file.name, type: file.type || 'application/octet-stream', data: toBase64(new Uint8Array(bytes)) };
    change({ ...vault, files: [...vault.files, added] });
    renderFiles();
    syncSummary();
    const why = await persistAndSay('Stored ' + file.name + ' in the vault.');
    if (!why || keys !== own) return;
    // Keep a file that does not fit out of the vault, or nothing entered after it could be stored either.
    vault = { ...vault, files: vault.files.filter(f => f.id !== added.id) };
    undoStack = undoStack.filter(step => step.from.files.includes(added) === step.to.files.includes(added));
    renderFiles();
    syncSummary();
    await persistAndSay(`${file.name} was not added. ${why}`, `${file.name} was not added. `);
  });

  // ---- Keys
  // New keys are Ed25519 in every browser. Vaults can also hold RSA keys, which older versions were meant to make.
  const rsa = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const signWith = async (entry, message) => {
    if (entry.type === 'Ed25519') return ed25519Sign(fromBase64(entry.privateKey), message);
    const subtle = webCrypto();
    if (!subtle) return (await import('./shared/rsa.js')).rsaSign(fromBase64(entry.privateKey), new TextEncoder().encode(message));
    return new Uint8Array(await subtle.sign(rsa.name, await subtle.importKey('pkcs8', fromBase64(entry.privateKey), rsa, false, ['sign']), new TextEncoder().encode(message)));
  };
  const verifyWith = async (entry, signature, message) => {
    if (entry.type === 'Ed25519') return ed25519Verify(fromBase64(entry.publicKey), signature, message);
    const subtle = webCrypto();
    if (!subtle) return (await import('./shared/rsa.js')).rsaVerify(fromBase64(entry.publicKey), signature, new TextEncoder().encode(message));
    return subtle.verify(rsa.name, await subtle.importKey('spki', fromBase64(entry.publicKey), rsa, false, ['verify']), signature, new TextEncoder().encode(message));
  };
  const madeAt = entry => { const date = new Date(entry.createdAt); return Number.isFinite(+date) ? localDateTime(date).replace('T', ' ') : entry.createdAt; };
  // With the time when another key has the same name.
  const keyName = entry => vault.keys.some(other => other !== entry && other.name === entry.name) ? `${entry.name} of ${madeAt(entry)}` : entry.name;
  // An old signature or answer does not belong to a new message, to another key or to other keys. `signing` and `checking`
  // count, so that an answer which comes after that is not shown either.
  let signing = 0, checking = 0;
  const dropSignature = () => { signing++; $('[data-sign-out]').value = ''; };
  const dropAnswer = () => { checking++; put($('[data-verify-out]'), TRIES_ALL); };
  function renderKeys(wanted) {
    const other = fill($('[data-key-list]'), vault.keys.map(k => `<div class="layer-row" data-key-row="${esc(k.id)}" role="group" aria-label="${esc(keyName(k))}">
      <strong>${esc(k.name)}</strong><small>${esc(k.type)} · ${esc(madeAt(k))}</small>
      <button type="button" class="button secondary-button" data-key-pub="${esc(k.id)}">Copy public key</button>
      <button type="button" class="button secondary-button" data-key-del="${esc(k.id)}">Delete</button>
    </div>`).join('') || '<p class="muted">No keys yet.</p>');
    const chooser = $('[data-sign-key]'), chosen = chooser.value;
    fill(chooser, vault.keys.map(k => `<option value="${esc(k.id)}">${esc(k.name)} · ${esc(k.type)} · ${esc(madeAt(k))}</option>`).join('') || '<option value="">No keys yet</option>');
    chooser.value = (vault.keys.find(k => k.id === (wanted || chosen)) || vault.keys.at(-1))?.id || '';
    if (chooser.value !== chosen) dropSignature();
    if (other) dropAnswer();
  }
  $('[data-gen-key]').addEventListener('click', async () => {
    if (!vault) return;
    const own = keys, name = $('[data-key-name]').value.trim() || 'Signing key';
    try {
      const { publicKey, privateKey } = await ed25519Keys();
      if (keys !== own) return;
      const made = { id: uid(), name, type: 'Ed25519', publicKey: toBase64(publicKey), privateKey: toBase64(privateKey), createdAt: new Date().toISOString() };
      change({ ...vault, keys: [...vault.keys, made] });
      renderKeys(made.id);
      syncSummary();
      await persistAndSay('Generated Ed25519 key: ' + name + '. The private key stays inside the encrypted vault.');
    } catch (error) { if (keys === own) say(loadProblem(error) ? 'No key was made. ' + loadProblem(error) : 'Key generation failed in this browser.'); }
  });
  $('[data-key-list]').addEventListener('click', async event => {
    const { keyPub, keyDel } = event.target.closest('button')?.dataset || {};
    const entry = vault?.keys.find(k => k.id === (keyPub || keyDel));
    if (!entry) return;
    if (keyPub) { await copyAndSay(entry.publicKey, say, 'Public key copied.'); return; }
    change({ ...vault, keys: vault.keys.filter(k => k !== entry) });
    renderKeys();
    syncSummary();
    await persistAndSay('Key deleted.');
  });
  $('[data-sign]').addEventListener('click', async () => {
    const own = keys, keyEntry = vault?.keys.find(k => k.id === $('[data-sign-key]').value);
    const message = $('[data-sign-message]').value;
    if (!keyEntry) { say('Generate a key first.'); return; }
    if (!message) { say('Type a message to sign.'); return; }
    const run = ++signing;
    try {
      const signature = toBase64(await signWith(keyEntry, message));
      if (keys !== own || run !== signing) return;
      $('[data-sign-out]').value = signature;
      say('Signed with ' + keyName(keyEntry) + ' (' + keyEntry.type + ').');
    } catch (error) { if (keys === own) say(loadProblem(error) ? 'The message was not signed. ' + loadProblem(error) : 'Signing failed.'); }
  });
  for (const field of ['[data-sign-message]', '[data-sign-key]']) $(field).addEventListener('input', dropSignature);
  for (const field of ['[data-verify-message]', '[data-verify-sig]']) $(field).addEventListener('input', dropAnswer);
  $('[data-verify]').addEventListener('click', async () => {
    const own = keys, out = $('[data-verify-out]'), message = $('[data-verify-message]').value;
    if (!vault?.keys.length) { out.textContent = 'Generate a key first.'; return; }
    const run = ++checking;
    let signature, problem = '';
    try { signature = fromBase64($('[data-verify-sig]').value); } catch { out.textContent = 'The signature is not Base64 text.'; return; }
    if (!signature.length) { out.textContent = 'Paste a signature first.'; return; }
    for (const entry of [...vault.keys].reverse()) {
      const valid = await verifyWith(entry, signature, message).catch(error => { problem ||= loadProblem(error); return false; });
      if (keys !== own || run !== checking) return;
      if (valid) { out.textContent = 'Signature VALID for ' + keyName(entry) + '.'; return; }
    }
    if (problem) { out.textContent = 'The signature was not checked. ' + problem; return; }
    out.textContent = 'Signature does not match any key in this vault.';
  });

  // dialogs
  // Typed passwords do not stay in a closed dialog.
  const emptyOnClose = selector => ({ onClose: () => $$(`${selector} input:not([type=checkbox])`).forEach(field => { field.value = ''; }) });
  // Enter in a field does what the main button does.
  for (const [dialog, button] of [['[data-create-backdrop]', '[data-create]'], ['[data-change-backdrop]', '[data-change-go]'], ['[data-import-backdrop]', '[data-import-go]']]) {
    $(dialog).addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing || !event.target.matches('input:not([type=checkbox])')) return;
      event.preventDefault();
      $(button).click();
    });
  }
  const createDialog = makeDialog($('[data-create-backdrop]'), { closer: '[data-create-cancel]', first: '[data-new-label]', ...emptyOnClose('[data-create-backdrop]') });
  const whyNoNew = () => {
    if (storedVault()) return 'A vault already exists. Unlock it, or import a backup over it on the lock screen.';
    const reason = whyNot();
    return reason && 'No vault was created, because ' + reason;
  };
  const openCreate = () => { const problem = whyNoNew(); if (problem) { say(problem); return; } say(''); createDialog.open(); };
  $('[data-create-open]').addEventListener('click', openCreate);
  slowly('[data-create]', async () => {
    const label = $('[data-new-label]').value.trim(), password = $('[data-new-master]').value;
    if (password.length < 8) { say('Master password needs at least 8 characters.'); return; }
    if (password !== $('[data-confirm-master]').value) { say('Passwords do not match.'); return; }
    const made = await sealerOr('The vault was not created. ', password);
    if (!made || closed || !createDialog.isOpen) return;
    const problem = whyNoNew();
    if (problem) { say(problem); return; }
    const current = { label, entries: [], files: [], keys: [], seen: {} }, sealed = { ...made.seal(vaultText(current)), line: uid() };
    if (!changeStored(STORED, null, now => now ? undefined : sealed)) { say('The vault was not created. ' + saveProblem()); return; }
    restart();
    keep([]);
    openVault({ sealed, current, made, ring: new Map([[made.salt, made]]), password });
  });
  const changeDialog = makeDialog($('[data-change-backdrop]'), { closer: '[data-change-cancel]', first: '[data-change-new]', ...emptyOnClose('[data-change-backdrop]') });
  const openChange = () => { if (isLocked()) return; say(''); changeDialog.open(); };
  $('[data-change-pw-open]').addEventListener('click', openChange);
  slowly('[data-change-go]', async () => {
    if (isLocked()) return;
    const own = keys, password = $('[data-change-new]').value;
    if (password.length < 8) { say('New master password needs at least 8 characters.'); return; }
    if (password !== $('[data-change-confirm]').value) { say('Passwords do not match.'); return; }
    const made = await sealerOr('The master password was not changed. ', password);
    if (!made || keys !== own) return;
    // Everything up to now, also from other tabs, goes into the vault with the new password.
    const result = store();
    let problem = typeof result === 'string' ? result : await result;
    if (keys !== own || !changeDialog.isOpen) return;
    keys.set(made.salt, made);
    problem ||= write(made);
    if (problem) { keys.delete(made.salt); say('The master password was not changed. ' + problem); return; }
    key = made;
    master = password;
    changeDialog.close();
    say('Master password changed. The vault was re-encrypted; earlier backups still use the old password.');
  });
  const importDialog = makeDialog($('[data-import-backdrop]'), { closer: '[data-import-cancel]', first: '[data-import-master]', onClose: () => { importing = null; $('[data-import-master]').value = ''; $('[data-import-keep]').checked = true; } });

  // menubar
  bindMenus($('[data-menubar]'), async act => {
    if (['undo', 'redo', 'add-entry', 'del-entry', 'gen-run', 'gen-copy'].includes(act) && isLocked()) return;
    if (act === 'create') openCreate();
    else if (act === 'lock') doLock();
    else if (act === 'backup') doBackup();
    else if (act === 'import') $('[data-import-backup]').click();
    else if (act === 'undo') await undo();
    else if (act === 'redo') await redo();
    else if (act === 'add-entry') $('[data-add-entry]').click();
    else if (act === 'del-entry') { if (entryOf(selectedEntryId)) await deleteEntry(selectedEntryId); else say('Select an entry first.'); }
    else if (act === 'gen-run') runGenerator();
    else if (act === 'gen-copy') $('[data-gen-copy]').click();
    else if (act === 'change-pw') openChange();
    else if (act === 'shortcuts') say(shortcuts.text() + ' Text fields keep their own undo. Entry changes save into the encrypted vault as you edit.');
    else if (act === 'about') say('Vault: one master password encrypts password entries, TOTP codes, stored files, and signing keys in this browser profile. Auto-locks after 5 idle minutes.');
  });

  // keyboard
  const shortcuts = bindShortcuts(host, [
    ...undoKeys(undo, redo),
  ]);

  syncSummary();
  showVaultState();
  if (!storedText()) void vaultCopy('delete').catch(() => {});
  return () => {
    typed.close();
    storeNow();
    document.removeEventListener('visibilitychange', onHidden);
    for (const name of LEAVING) removeEventListener(name, storeNow);
    removeEventListener('storage', onLeft);
    closed = true;
    if (vault) { closeVault(); restart(); }
    endWatch();
    endWatchEarlier();
    shortcuts.dispose();
    links.clear();
  };
}
