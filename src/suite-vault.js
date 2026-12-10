// Vault Suite: one master password unlocks password entries, TOTP codes,
// encrypted files, and a keyring (Ed25519 with RSA fallback, sign/verify).
// The whole vault is a single AES-GCM encrypted JSON blob in the profile
// storage (encryptText from storage.js). Auto-locks after 5 idle minutes.
import { load, save, encryptText, decryptText } from './storage.js';
const dl = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; return a; };
const uid = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
const b64encode = buf => { const bytes = new Uint8Array(buf); let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const b64decode = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const WORDS = ['amber', 'basil', 'cobalt', 'dune', 'ember', 'fable', 'gale', 'harbor', 'iris', 'jade', 'keel', 'lunar', 'maple', 'nimbus', 'onyx', 'prairie', 'quartz', 'ridge', 'saffron', 'tide', 'umber', 'velvet', 'willow', 'xenon'].filter(Boolean);
const strengthOf = pw => {
  if (!pw) return { bits: 0, label: 'Empty' };
  let pool = 0;
  if (/[a-z]/.test(pw)) pool += 26;
  if (/[A-Z]/.test(pw)) pool += 26;
  if (/[0-9]/.test(pw)) pool += 10;
  if (/[^a-zA-Z0-9]/.test(pw)) pool += 32;
  let bits = pw.length * Math.log2(pool || 1);
  if (/(.)\1{2,}/.test(pw)) bits -= 8;
  if (/abc|bcd|cde|def|efg|fgh|ghi|hij|ijk|jkl|klm|lmn|mno|nop|opq|pqr|qrs|rst|stu|tuv|uvw|vwx|wxy|xyz|123|234|345|456|567|678|789|000|111|222|333|444|555|666|777|888|999/i.test(pw)) bits -= 10;
  const common = ['password', 'letmein', 'admin', 'welcome', 'qwerty', 'iloveyou', 'monkey', 'dragon', 'football', 'sunshine', 'master', 'shadow', 'superman', 'trustno1'];
  if (common.some(w => pw.toLowerCase().includes(w))) bits = Math.min(bits, 18);
  bits = Math.max(0, Math.round(bits));
  return { bits, label: bits < 28 ? 'Very weak' : bits < 50 ? 'Weak' : bits < 75 ? 'Fair' : bits < 100 ? 'Strong' : 'Excellent' };
};
const randInt = max => {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] % max;
};
const generatePassword = ({ length = 20, symbols = true, memorable = false }) => {
  if (memorable) {
    const words = Array.from({ length: 4 }, () => WORDS[randInt(WORDS.length)]);
    return words.map((w, i) => i ? w[0].toUpperCase() + w.slice(1) : w).join('-') + '-' + (randInt(90) + 10);
  }
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789' + (symbols ? '!@#$%^&*()-_=+[]{};:,.<>?' : '');
  const out = [];
  const buf = new Uint8Array(length * 2);
  crypto.getRandomValues(buf);
  let i = 0;
  while (out.length < length) {
    const b = buf[i++ % buf.length];
    const max = 256 - (256 % alphabet.length);
    if (b < max) out.push(alphabet[b % alphabet.length]);
  }
  return out.join('');
};
const base32Decode = s => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = s.toUpperCase().replace(/[\s-]/g, '').replace(/=+$/, '');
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
  const counter = Math.floor(at / 1000 / 30);
  const msg = new DataView(new ArrayBuffer(8));
  msg.setUint32(0, Math.floor(counter / 2 ** 32));
  msg.setUint32(4, counter >>> 0);
  const cryptoKey = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, msg.buffer));
  const offset = sig[19] & 0x0f;
  const code = ((sig[offset] & 0x7f) << 24) | (sig[offset + 1] << 16) | (sig[offset + 2] << 8) | sig[offset + 3];
  return String(code % 1000000).padStart(6, '0');
};
const slug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'vault-backup';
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
    </section>
    <section data-vault-layout hidden>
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
          </div>
          <div class="vault-panel">
            <h4>Encrypted files</h4>
            <div>
              <div class="widget-controls">
                <label>Add file <input type="file" data-add-file></label>
                <span class="muted">Files up to about 2 MB fit comfortably in the vault blob.</span>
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
              <label>Sign message <input type="text" data-sign-message placeholder="Message to sign"></label>
              <button type="button" class="button secondary-button" data-sign>Sign</button>
              <input type="text" data-sign-out readonly aria-label="Signature" placeholder="signature (base64)">
            </div>
            <div class="widget-controls">
              <label>Verify message <input type="text" data-verify-message placeholder="Message"></label>
              <label>Signature <input type="text" data-verify-sig placeholder="base64 signature"></label>
              <button type="button" class="button secondary-button" data-verify>Verify</button>
              <span class="muted" data-verify-out></span>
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
        <div class="create-actions">
          <button type="button" class="button ghost-button" data-change-cancel>Cancel</button>
          <button type="button" class="button primary-button" data-change-go>Change password</button>
        </div>
      </div>
    </div>
  </div>
  <style>
    .vault-editor { font-size: 14px; }
    .vault-editor .vault-studio-layout { display: grid; grid-template-columns: minmax(0, 1fr) 340px; gap: 12px; align-items: start; }
    .vault-editor .vault-center-col { min-width: 0; }
    .vault-editor .vault-inspector { display: flex; flex-direction: column; gap: 12px; }
    .vault-editor .vault-panel { background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 12px; }
    .vault-editor .vault-entry { border: 1px solid var(--border); border-radius: 8px; padding: 12px; margin: 10px 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
    .vault-editor .vault-entry input, .vault-editor .vault-entry textarea { width: 100%; min-width: 0; box-sizing: border-box; }
    .vault-editor .vault-entry .password-field { display: flex; gap: 6px; align-items: center; min-width: 0; }
    .vault-editor .vault-entry .password-field input { flex: 1; }
    .vault-editor .vault-entry [data-strength] { align-self: center; font-size: 12px; }
    .vault-editor .vault-entry [data-f="totpSecret"] { grid-column: span 2; }
    .vault-editor .vault-entry .widget-controls, .vault-editor .vault-entry textarea { grid-column: 1 / -1; }
    .vault-editor .vault-entry.selected { outline: 2px solid #ffb020; }
    .vault-editor .totp-row { display: flex; gap: 10px; align-items: baseline; padding: 4px 0; }
    .vault-editor .create-backdrop { position: fixed; inset: 0; background: rgba(8,10,16,.72); display: grid; place-items: center; z-index: 120; }
    .vault-editor .create-backdrop[hidden] { display: none; }
    .vault-editor .create-dialog { background: var(--panel); border-radius: 12px; padding: 22px; width: min(520px, calc(100vw - 32px)); }
    .vault-editor .create-actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 16px; flex-wrap: wrap; }
    .vault-suite .editor-menubar { display: flex; gap: 2px; align-items: center; flex-wrap: wrap; margin-bottom: 8px; position: relative; z-index: 30; }
    .vault-suite .menu { position: relative; }
    .vault-suite .menu > button { background: none; border: 0; color: inherit; padding: 6px 10px; border-radius: 6px; cursor: pointer; font: inherit; }
    .vault-suite .menu > button:hover { background: var(--rail); }
    .vault-suite .menu-list { position: absolute; top: calc(100% + 2px); left: 0; min-width: 240px; background: var(--panel); border: 1px solid var(--border); border-radius: 8px; box-shadow: 0 10px 30px rgba(0,0,0,.4); padding: 4px; z-index: 60; }
    .vault-suite .menu-list button { display: block; width: 100%; text-align: left; background: none; border: 0; color: inherit; padding: 7px 10px; border-radius: 6px; cursor: pointer; font: inherit; }
    .vault-suite .menu-list button:hover { background: var(--rail); }
    .vault-suite .editor-contextbar { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; padding: 6px 10px; border: 1px solid var(--border); border-radius: 8px; margin-bottom: 10px; }
    .vault-suite .spacer { flex: 1; }
    @media (max-width: 900px) { .vault-editor .vault-studio-layout { grid-template-columns: 1fr; } }
  </style>`;
  const $ = sel => host.querySelector(sel);
  const $$ = sel => [...host.querySelectorAll(sel)];
  const status = host.querySelector('[role=status]');
  const say = text => { status.textContent = text; };
  let vault = null; // { label, entries, files, keys }
  let master = null;
  let lockTimer = null;
  let totpTimer = null;
  let selectedEntryId = null;
  let undoStack = [], redoStack = [];
  const hasVault = () => Boolean(load('vault-suite-blob', null));
  const persist = async () => {
    if (!vault || !master) return;
    const payload = await encryptText(JSON.stringify(vault), master);
    save('vault-suite-blob', payload);
  };
  const snapshot = () => vault ? JSON.stringify(vault) : '';
  function syncUndoButtons() {}
  function syncSummary() {
    const sel = vault?.entries.find(e => e.id === selectedEntryId);
    $('[data-vault-summary]').textContent = vault
      ? `${vault.label || 'Vault'} · ${vault.entries.length} entries · ${vault.files.length} files · ${vault.keys.length} keys${sel ? ` · selected: ${sel.title}` : ''}`
      : 'Locked';
    $('[data-backup-name]').textContent = `Backup file: ${backupName()}`;
    syncUndoButtons();
  }
  const backupName = () => `${slug(vault?.label || '')}.json`;
  function pushHistory() { if (!vault) return; undoStack.push(snapshot()); if (undoStack.length > 40) undoStack.shift(); redoStack = []; syncUndoButtons(); }
  async function undo() {
    if (!vault || !undoStack.length) { say('Nothing to undo.'); return; }
    redoStack.push(snapshot());
    vault = JSON.parse(undoStack.pop());
    if (!vault.entries.some(e => e.id === selectedEntryId)) selectedEntryId = vault.entries[0]?.id || null;
    await persist();
    renderEntries(); renderFiles(); renderKeys(); renderTotp(); syncSummary();
    say('Undone. The vault was re-saved.');
  }
  async function redo() {
    if (!vault || !redoStack.length) { say('Nothing to redo.'); return; }
    undoStack.push(snapshot());
    vault = JSON.parse(redoStack.pop());
    if (!vault.entries.some(e => e.id === selectedEntryId)) selectedEntryId = vault.entries[0]?.id || null;
    await persist();
    renderEntries(); renderFiles(); renderKeys(); renderTotp(); syncSummary();
    say('Redone. The vault was re-saved.');
  }
  const armLock = () => {
    clearTimeout(lockTimer);
    if (!vault) return;
    lockTimer = setTimeout(() => lockNow('Vault locked after 5 idle minutes.'), 5 * 60 * 1000);
  };
  const bumpActivity = () => armLock();
  host.addEventListener('pointerdown', bumpActivity);
  host.addEventListener('keydown', bumpActivity);
  const lockNow = message => {
    vault = null;
    master = null;
    selectedEntryId = null;
    undoStack = []; redoStack = [];
    clearTimeout(lockTimer);
    clearInterval(totpTimer);
    $('[data-vault-layout]').hidden = true;
    $('[data-locked-panel]').hidden = false;
    $('[data-master]').value = '';
    syncSummary();
    say(message || 'Locked.');
  };
  const showVaultState = () => {
    $('[data-vault-state]').textContent = hasVault() ? 'A vault exists in this profile. Enter its master password to unlock.' : 'No vault yet. Create one with a master password.';
  };
  const openVault = (data, password) => {
    vault = {
      label: String(data.label || ''),
      entries: Array.isArray(data.entries) ? data.entries : [],
      files: Array.isArray(data.files) ? data.files : [],
      keys: Array.isArray(data.keys) ? data.keys : [],
    };
    master = password;
    selectedEntryId = vault.entries[0]?.id || null;
    undoStack = []; redoStack = [];
    $('[data-locked-panel]').hidden = true;
    $('[data-vault-layout]').hidden = false;
    renderEntries();
    renderFiles();
    renderKeys();
    renderTotp();
    syncSummary();
    clearInterval(totpTimer);
    totpTimer = setInterval(renderTotp, 5000);
    armLock();
    say('Vault unlocked. ' + vault.entries.length + ' entries, ' + vault.files.length + ' files, ' + vault.keys.length + ' keys.');
  };
  $('[data-unlock]').addEventListener('click', async () => {
    const blob = load('vault-suite-blob', null);
    if (!blob) { say('No vault exists yet. Create one below.'); return; }
    const password = $('[data-master]').value;
    if (!password) { say('Type the master password.'); return; }
    try {
      const text = await decryptText(blob, password);
      openVault(JSON.parse(text), password);
    } catch { say('Wrong master password.'); }
  });
  $('[data-master]').addEventListener('keydown', e => { if (e.key === 'Enter') $('[data-unlock]').click(); });
  $('[data-import-backup]').addEventListener('change', async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    try {
      const payload = JSON.parse(await file.text());
      if (payload?.app !== 'localkit-backup') throw new Error('not a backup');
      save('vault-suite-blob', payload);
      showVaultState();
      say('Backup imported. Unlock with its master password.');
    } catch { say('That file is not a LocalKit encrypted backup.'); }
  });
  const doLock = () => lockNow('Locked.');
  const doBackup = async () => {
    const blob = load('vault-suite-blob', null);
    if (!blob) { say('Nothing to export.'); return; }
    const name = backupName();
    const link = dl(new Blob([JSON.stringify(blob, null, 2)], { type: 'application/json' }), name);
    document.body.append(link); link.click(); link.remove();
    say(`Encrypted backup ${name} downloaded. It only opens with the master password.`);
  };
  $('[data-lock]').addEventListener('click', doLock);
  $('[data-lock-top]').addEventListener('click', doLock);
  $('[data-export-backup]').addEventListener('click', doBackup);
  $('[data-export-backup-top]').addEventListener('click', doBackup);
  const visibleEntries = () => {
    const q = $('[data-entry-search]').value.trim().toLowerCase();
    return vault.entries.filter(e => !q || [e.title, e.username, e.url, e.category].join(' ').toLowerCase().includes(q));
  };
  const renderEntries = () => {
    if (!vault) return;
    const list = $('[data-entry-list]');
    const shown = visibleEntries();
    list.innerHTML = shown.map(e => `<div class="vault-entry${e.id === selectedEntryId ? ' selected' : ''}" data-entry="${e.id}">
      <input type="text" data-f="title" value="${String(e.title).replaceAll('"', '&quot;')}" placeholder="Title" aria-label="Title">
      <input type="text" data-f="username" value="${String(e.username || '').replaceAll('"', '&quot;')}" placeholder="Username" aria-label="Username">
      <span class="password-field"><input type="password" data-f="password" value="${String(e.password || '').replaceAll('"', '&quot;')}" placeholder="Password" aria-label="Password"><button type="button" class="icon-button" data-show="${e.id}" title="Show or hide password" aria-label="Show or hide password">👁</button></span>
      <span class="muted" data-strength="${e.id}"></span>
      <input type="text" data-f="url" value="${String(e.url || '').replaceAll('"', '&quot;')}" placeholder="URL" aria-label="URL">
      <input type="text" data-f="category" value="${String(e.category || '').replaceAll('"', '&quot;')}" placeholder="Category" aria-label="Category">
      <input type="text" data-f="totpSecret" value="${String(e.totpSecret || '').replaceAll('"', '&quot;')}" placeholder="TOTP secret (Base32, optional)" aria-label="TOTP secret">
      <div class="widget-controls">
        <button type="button" class="button secondary-button" data-copy-field="username">Copy user</button>
        <button type="button" class="button secondary-button" data-copy-field="password">Copy password</button>
        <button type="button" class="button secondary-button" data-gen-for="${e.id}">Generate password</button>
        <button type="button" class="button secondary-button" data-del-entry="${e.id}">Delete</button>
      </div>
      <textarea data-f="notes" rows="2" placeholder="Notes" aria-label="Notes">${String(e.notes || '').replaceAll('<', '&lt;')}</textarea>
    </div>`).join('') || '<p class="muted">No entries match.</p>';
    list.querySelectorAll('[data-entry]').forEach(card => {
      const entry = vault.entries.find(e => e.id === card.dataset.entry);
      card.addEventListener('click', ev => {
        if (ev.target.closest('button') || ev.target.closest('input, textarea')) return;
        selectedEntryId = entry.id;
        list.querySelectorAll('[data-entry]').forEach(c => c.classList.toggle('selected', c === card));
        syncSummary();
      });
      card.querySelectorAll('[data-f]').forEach(input => input.addEventListener('change', async () => {
        pushHistory();
        entry[input.dataset.f] = input.value;
        const strengthEl = card.querySelector('[data-strength]');
        if (input.dataset.f === 'password' && strengthEl) {
          const s = strengthOf(input.value);
          strengthEl.textContent = `${s.bits} bits · ${s.label}`;
        }
        await persist();
        renderTotp();
        syncSummary();
      }));
      const strengthEl = card.querySelector('[data-strength]');
      if (strengthEl && entry.password) {
        const s = strengthOf(entry.password);
        strengthEl.textContent = `${s.bits} bits · ${s.label}`;
      }
      card.querySelector(`[data-show="${entry.id}"]`)?.addEventListener('click', () => {
        const input = card.querySelector('[data-f="password"]');
        input.type = input.type === 'password' ? 'text' : 'password';
      });
      card.querySelectorAll('[data-copy-field]').forEach(btn => btn.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(String(entry[btn.dataset.copyField] || '')); say('Copied ' + btn.dataset.copyField + '.'); }
        catch { say('Clipboard unavailable.'); }
      }));
      card.querySelector(`[data-gen-for="${entry.id}"]`)?.addEventListener('click', async () => {
        pushHistory();
        entry.password = generatePassword({ length: Number($('[data-gen-length]').value) || 20, symbols: $('[data-gen-symbols]').checked, memorable: $('[data-gen-memorable]').checked });
        await persist();
        renderEntries();
        say('New password generated for ' + entry.title + '.');
      });
      card.querySelector(`[data-del-entry="${entry.id}"]`)?.addEventListener('click', async () => {
        pushHistory();
        vault.entries = vault.entries.filter(e => e.id !== entry.id);
        if (selectedEntryId === entry.id) selectedEntryId = vault.entries[0]?.id || null;
        await persist();
        renderEntries();
        renderTotp();
        syncSummary();
        say('Entry deleted.');
      });
    });
  };
  $('[data-entry-search]').addEventListener('input', renderEntries);
  $('[data-add-entry]').addEventListener('click', async () => {
    if (!vault) return;
    pushHistory();
    const entry = { id: uid(), title: 'New entry', username: '', password: '', url: '', category: '', notes: '', totpSecret: '' };
    vault.entries.unshift(entry);
    selectedEntryId = entry.id;
    await persist();
    renderEntries();
    syncSummary();
    say('Entry added.');
  });
  const runGenerator = () => {
    const pw = generatePassword({ length: Number($('[data-gen-length]').value) || 20, symbols: $('[data-gen-symbols]').checked, memorable: $('[data-gen-memorable]').checked });
    $('[data-gen-out]').value = pw;
    const s = strengthOf(pw);
    $('[data-gen-strength]').textContent = `${s.bits} bits · ${s.label}`;
    return pw;
  };
  $('[data-gen-run]').addEventListener('click', runGenerator);
  $('[data-gen-copy]').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('[data-gen-out]').value); say('Generated password copied.'); }
    catch { say('Clipboard unavailable.'); }
  });
  $('[data-gen-fill]').addEventListener('click', async () => {
    if (!vault?.entries.length) { say('Add an entry first.'); return; }
    const target = vault.entries.find(e => e.id === selectedEntryId) || vault.entries[0];
    const pw = $('[data-gen-out]').value || runGenerator();
    pushHistory();
    target.password = pw;
    await persist();
    renderEntries();
    say('Password for ' + target.title + ' set from the generator.');
  });
  const renderTotp = async () => {
    const box = $('[data-totp-list]');
    if (!vault || !box) return;
    const withSecret = vault.entries.filter(e => e.totpSecret?.trim());
    if (!withSecret.length) { box.innerHTML = '<p class="muted">No TOTP secrets yet. Paste one into an entry.</p>'; return; }
    const remaining = 30 - Math.floor(Date.now() / 1000) % 30;
    const rows = [];
    for (const e of withSecret) {
      let code = '------';
      try { code = await totpCode(e.totpSecret.trim()); } catch { code = 'invalid secret'; }
      rows.push(`<div class="totp-row"><strong>${e.title}</strong><code>${code}</code><span class="muted">refreshes in ${remaining}s</span></div>`);
    }
    box.innerHTML = rows.join('');
  };
  $('[data-totp-refresh]').addEventListener('click', renderTotp);
  const renderFiles = () => {
    if (!vault) return;
    $('[data-file-list]').innerHTML = vault.files.map(f => `<div class="layer-row" data-file-row="${f.id}">
      <strong>${f.name}</strong><small>${(f.data.length / 1024).toFixed(1)} KB stored</small>
      <button type="button" class="button secondary-button" data-file-dl="${f.id}">Download</button>
      <button type="button" class="button secondary-button" data-file-del="${f.id}">Delete</button>
    </div>`).join('') || '<p class="muted">No files stored.</p>';
    host.querySelectorAll('[data-file-dl]').forEach(btn => btn.addEventListener('click', () => {
      const f = vault.files.find(x => x.id === btn.dataset.fileDl);
      if (!f) return;
      const link = dl(new Blob([b64decode(f.data)], { type: f.type || 'application/octet-stream' }), f.name);
      document.body.append(link); link.click(); link.remove();
    }));
    host.querySelectorAll('[data-file-del]').forEach(btn => btn.addEventListener('click', async () => {
      pushHistory();
      vault.files = vault.files.filter(x => x.id !== btn.dataset.fileDel);
      await persist();
      renderFiles();
      syncSummary();
      say('File removed from vault.');
    }));
  };
  $('[data-add-file]').addEventListener('change', async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file || !vault) return;
    if (file.size > 2 * 1024 * 1024) { say('File is over 2 MB. The vault blob holds small files comfortably.'); return; }
    pushHistory();
    const data = b64encode(await file.arrayBuffer());
    vault.files.push({ id: uid(), name: file.name, type: file.type || 'application/octet-stream', data });
    await persist();
    renderFiles();
    syncSummary();
    say('Stored ' + file.name + ' in the vault.');
  });
  const importPublic = async (entry) => {
    if (entry.type === 'Ed25519') return crypto.subtle.importKey('raw', b64decode(entry.publicKey), { name: 'Ed25519' }, false, ['verify']);
    return crypto.subtle.importKey('spki', b64decode(entry.publicKey), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  };
  const importPrivate = async (entry) => {
    if (entry.type === 'Ed25519') return crypto.subtle.importKey('pkcs8', b64decode(entry.privateKey), { name: 'Ed25519' }, false, ['sign']);
    return crypto.subtle.importKey('pkcs8', b64decode(entry.privateKey), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  };
  $('[data-gen-key]').addEventListener('click', async () => {
    if (!vault) return;
    const name = $('[data-key-name]').value.trim() || 'Signing key';
    try {
      let pair, type = 'Ed25519', pub;
      try {
        pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
        pub = b64encode(await crypto.subtle.exportKey('raw', pair.publicKey));
      } catch {
        pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify']);
        type = 'RSA-2048';
        pub = b64encode(await crypto.subtle.exportKey('spki', pair.publicKey));
      }
      const priv = b64encode(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
      pushHistory();
      vault.keys.push({ id: uid(), name, type, publicKey: pub, privateKey: priv, createdAt: new Date().toISOString() });
      await persist();
      renderKeys();
      syncSummary();
      say('Generated ' + type + ' key: ' + name + '. The private key stays inside the encrypted vault.');
    } catch { say('Key generation failed in this browser.'); }
  });
  const renderKeys = () => {
    if (!vault) return;
    $('[data-key-list]').innerHTML = vault.keys.map(k => `<div class="layer-row" data-key-row="${k.id}">
      <strong>${k.name}</strong><small>${k.type} · ${k.createdAt}</small>
      <button type="button" class="button secondary-button" data-key-pub="${k.id}">Copy public key</button>
      <button type="button" class="button secondary-button" data-key-del="${k.id}">Delete</button>
    </div>`).join('') || '<p class="muted">No keys yet.</p>';
    host.querySelectorAll('[data-key-pub]').forEach(btn => btn.addEventListener('click', async () => {
      const k = vault.keys.find(x => x.id === btn.dataset.keyPub);
      try { await navigator.clipboard.writeText(k.publicKey); say('Public key copied.'); } catch { say('Clipboard unavailable.'); }
    }));
    host.querySelectorAll('[data-key-del]').forEach(btn => btn.addEventListener('click', async () => {
      pushHistory();
      vault.keys = vault.keys.filter(x => x.id !== btn.dataset.keyDel);
      await persist();
      renderKeys();
      syncSummary();
      say('Key deleted.');
    }));
  };
  $('[data-sign]').addEventListener('click', async () => {
    const keyEntry = vault?.keys[vault.keys.length - 1];
    const message = $('[data-sign-message]').value;
    if (!keyEntry) { say('Generate a key first.'); return; }
    if (!message) { say('Type a message to sign.'); return; }
    try {
      const priv = await importPrivate(keyEntry);
      const sig = await crypto.subtle.sign(priv.algorithm.name, priv, new TextEncoder().encode(message));
      $('[data-sign-out]').value = b64encode(sig);
      say('Signed with ' + keyEntry.name + ' (' + keyEntry.type + ').');
    } catch { say('Signing failed.'); }
  });
  $('[data-verify]').addEventListener('click', async () => {
    const keyEntry = vault?.keys[vault.keys.length - 1];
    const message = $('[data-verify-message]').value;
    const sigB64 = $('[data-verify-sig]').value.trim();
    const out = $('[data-verify-out]');
    if (!keyEntry) { out.textContent = 'Generate a key first.'; return; }
    try {
      const pub = await importPublic(keyEntry);
      const valid = await crypto.subtle.verify(pub.algorithm.name, pub, b64decode(sigB64), new TextEncoder().encode(message));
      out.textContent = valid ? 'Signature VALID for ' + keyEntry.name + '.' : 'Signature does not match.';
    } catch { out.textContent = 'Verification error (bad signature encoding?).'; }
  });


  // dialogs
  const createBackdrop = $('[data-create-backdrop]');
  const openCreate = () => { if (hasVault()) { say('A vault already exists. Unlock it, or import a backup over it on the lock screen.'); return; } createBackdrop.hidden = false; $('[data-new-label]').focus(); };
  const closeCreate = () => { createBackdrop.hidden = true; };
  $('[data-create-open]').addEventListener('click', openCreate);
  $('[data-create-cancel]').addEventListener('click', closeCreate);
  createBackdrop.addEventListener('pointerdown', e => { if (e.target === createBackdrop) closeCreate(); });
  $('[data-create]').addEventListener('click', async () => {
    const password = $('[data-new-master]').value;
    const confirm = $('[data-confirm-master]').value;
    if (password.length < 8) { say('Master password needs at least 8 characters.'); return; }
    if (password !== confirm) { say('Passwords do not match.'); return; }
    if (hasVault()) { say('A vault already exists. Unlock it, or import a backup over it below.'); return; }
    vault = { label: $('[data-new-label]').value.trim(), entries: [], files: [], keys: [] };
    master = password;
    await persist();
    $('[data-new-master]').value = '';
    $('[data-confirm-master]').value = '';
    closeCreate();
    openVault(vault, password);
    showVaultState();
  });
  const changeBackdrop = $('[data-change-backdrop]');
  const openChange = () => { if (!vault) { say('Unlock the vault first.'); return; } changeBackdrop.hidden = false; $('[data-change-new]').focus(); };
  const closeChange = () => { changeBackdrop.hidden = true; };
  $('[data-change-pw-open]').addEventListener('click', openChange);
  $('[data-change-cancel]').addEventListener('click', closeChange);
  changeBackdrop.addEventListener('pointerdown', e => { if (e.target === changeBackdrop) closeChange(); });
  $('[data-change-go]').addEventListener('click', async () => {
    if (!vault) { say('Unlock the vault first.'); return; }
    const password = $('[data-change-new]').value;
    const confirm = $('[data-change-confirm]').value;
    if (password.length < 8) { say('New master password needs at least 8 characters.'); return; }
    if (password !== confirm) { say('Passwords do not match.'); return; }
    master = password;
    await persist();
    $('[data-change-new]').value = '';
    $('[data-change-confirm]').value = '';
    closeChange();
    say('Master password changed. The vault was re-encrypted; earlier backups still use the old password.');
  });

  // menubar
  $$('[data-menu]').forEach(btn => btn.addEventListener('click', e => {
    e.stopPropagation();
    const list = btn.nextElementSibling, was = list.hidden;
    $$('.menu-list').forEach(m => { m.hidden = true; });
    if (was) list.hidden = false;
  }));
  document.addEventListener('pointerdown', onDocDown);
  function onDocDown(e) { if (!host.contains(e.target)) $$('.menu-list').forEach(m => { m.hidden = true; }); }
  $$('[data-menu-action]').forEach(b => b.addEventListener('click', async () => {
    $$('.menu-list').forEach(m => { m.hidden = true; });
    const act = b.dataset.menuAction;
    if (act === 'create') openCreate();
    else if (act === 'lock') doLock();
    else if (act === 'backup') await doBackup();
    else if (act === 'import') $('[data-import-backup]').click();
    else if (act === 'undo') await undo();
    else if (act === 'redo') await redo();
    else if (act === 'add-entry') $('[data-add-entry]').click();
    else if (act === 'del-entry') {
      const target = vault?.entries.find(e => e.id === selectedEntryId);
      if (!target) { say('Select an entry first.'); return; }
      pushHistory();
      vault.entries = vault.entries.filter(e => e.id !== target.id);
      selectedEntryId = vault.entries[0]?.id || null;
      await persist();
      renderEntries(); renderTotp(); syncSummary();
      say('Entry deleted.');
    }
    else if (act === 'gen-run') runGenerator();
    else if (act === 'gen-copy') $('[data-gen-copy]').click();
    else if (act === 'change-pw') openChange();
    else if (act === 'shortcuts') say('Shortcuts: Ctrl+Z undo, Ctrl+Shift+Z / Ctrl+Y redo (outside text fields). Entry changes save into the encrypted vault as you edit.');
    else if (act === 'about') say('Vault: one master password encrypts password entries, TOTP codes, stored files, and Ed25519/RSA signing keys in this browser profile. Auto-locks after 5 idle minutes.');
  }));

  // keyboard
  function onKey(e) {
    const t = e.target;
    const typing = t && (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || (t.tagName === 'INPUT' && !['checkbox', 'file'].includes(t.type)));
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      if (typing) return;
      e.preventDefault(); if (e.shiftKey) redo(); else undo(); return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { if (typing) return; e.preventDefault(); redo(); return; }
  }
  document.addEventListener('keydown', onKey);

  syncSummary();
  showVaultState();
  return () => {
    document.removeEventListener('pointerdown', onDocDown);
    document.removeEventListener('keydown', onKey);
    clearTimeout(lockTimer); clearInterval(totpTimer); host.removeEventListener('pointerdown', bumpActivity); host.removeEventListener('keydown', bumpActivity); vault = null; master = null;
  };
}

