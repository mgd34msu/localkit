import assert from 'node:assert/strict';
import { createDecipheriv, pbkdf2Sync } from 'node:crypto';
import { openStudio } from '../studio.mjs';

const master = 'correct horse battery';
// Opens a backup without the code of LocalKit: AES-256-GCM, the key from PBKDF2 with SHA-256
function openBackup(bytes, password) {
  const [salt, iv, data] = ['salt', 'iv', 'data'].map((key) => Buffer.from(JSON.parse(bytes)[key], 'base64'));
  const cipher = createDecipheriv('aes-256-gcm', pbkdf2Sync(password, salt, 150000, 32, 'sha256'), iv);
  cipher.setAuthTag(data.subarray(-16));
  return JSON.parse(Buffer.concat([cipher.update(data.subarray(0, -16)), cipher.final()]));
}
export const checks = [
  {
    tool: 'vault-suite',
    name: 'creates a vault, keeps and undoes entries, refuses a wrong password, exports a backup and opens after a reload',
    flow: true,
    async run(context) {
      const studio = await openStudio(context, 'vault-suite');
      const field = (name) => studio.value(`[data-entry] [data-f=${name}]`);
      const unlock = async (password) => {
        await studio.fill('[data-master]', password);
        await studio.click('[data-unlock]');
      };
      await studio.click('[data-create-open]');
      await studio.fill('[data-new-label]', 'Home');
      await studio.fill('[data-new-master]', master);
      await studio.fill('[data-confirm-master]', master);
      await studio.click('[data-create]');
      await studio.says(/^Vault unlocked\. 0 entries/);
      await studio.click('[data-add-entry]');
      await studio.says(/^Entry added\.$/);
      await studio.fill('[data-entry] [data-f=title]', 'Mail');
      await studio.fill('[data-entry] [data-f=username]', 'ada');
      await studio.fill('[data-entry] [data-f=password]', 'first secret');
      await studio.fill('[data-entry] [data-f=password]', 'second secret');
      await studio.menu('Edit', 'undo');
      await studio.says(/^Undone\. The vault was re-saved\.$/);
      assert.equal(await field('password'), 'first secret');
      const { bytes } = await studio.exported(() => studio.menu('File', 'backup'));
      assert.doesNotMatch(bytes.toString(), /secret|Mail/);
      const [entry, ...others] = openBackup(bytes, master).entries;
      assert.deepEqual([others.length, entry.title, entry.username, entry.password], [0, 'Mail', 'ada', 'first secret']);
      await studio.menu('File', 'lock');
      await unlock('wrong password');
      await studio.says(/^Wrong master password\.$/);
      await studio.reopen();
      assert.equal(await studio.at('[data-entry]').count(), 0);
      await unlock(master);
      await studio.says(/^Vault unlocked\. 1 entries/);
      assert.deepEqual([await field('title'), await field('username'), await field('password')], ['Mail', 'ada', 'first secret']);
      await studio.leave();
    },
  },
];
