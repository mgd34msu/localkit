import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { near } from '../compare.mjs';
import { frequency, pcm, probe, rms, sameFilm } from '../media.mjs';
import { openStudio } from '../studio.mjs';

export const checks = [
  {
    tool: 'video-suite',
    name: 'trims, turns and undoes a clip, exports the film and restores the clip after a reload',
    timeout: 90000,
    flow: true,
    async run(context) {
      const sample = join(await context.fixtures(), 'film.mp4');
      const folder = await mkdtemp(join(tmpdir(), 'localkit-studio-'));
      const studio = await openStudio(context, 'video-suite');
      // The part from 0.5 to 1.5 seconds, turned to the right
      const right = async () => {
        const { bytes } = await studio.exported(() => studio.click('[data-export]'));
        const path = join(folder, 'film.mp4');
        await writeFile(path, bytes);
        const film = probe(path).streams.find((stream) => stream.codec_type === 'video');
        assert.deepEqual([film.codec_name, film.width, film.height], ['h264', 360, 640]);
        sameFilm(path, sample, 'trim=start=0.5:end=1.5,setpts=PTS-STARTPTS,transpose=clock');
        const [sound] = pcm(path, 0, 3);
        near(sound.length / 16000, 1, 0.12, 'Length of the sound');
        near(frequency(sound.slice(1600, 14400)), 440, 6, 'Pitch');
        assert.ok(rms(sound.slice(1600, 14400)) > 0.03, 'The sound is too quiet');
      };
      try {
        await studio.choose('[data-add-clips]', sample);
        await studio.at('[data-clip="0"]').waitFor();
        await studio.fill('[data-trim-end]', 1.5);
        await studio.fill('[data-trim-start]', 0.5);
        await studio.menu('Clip', 'rotr');
        await studio.says(/^Rotation 90°/);
        await studio.menu('Edit', 'dup');
        assert.equal(await studio.at('[data-clip]').count(), 2);
        await studio.menu('Edit', 'undo');
        assert.equal(await studio.at('[data-clip]').count(), 1);
        await right();
        await studio.reload(/^Restored your autosaved timeline\.$/);
        assert.deepEqual([await studio.value('[data-trim-start]'), await studio.value('[data-trim-end]')], ['0.5', '1.5']);
        assert.match(await studio.text('[data-clip-info]'), /^film\.mp4 · 640×360 · 0:02.* · rotated 90°$/);
        assert.equal(await studio.at('[data-clip]').count(), 1);
        await studio.leave();
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
    },
  },
];
