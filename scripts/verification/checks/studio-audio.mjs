import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { near } from '../compare.mjs';
import { frequency, pcm, probe, rms } from '../media.mjs';
import { openStudio } from '../studio.mjs';

export const checks = [
  {
    tool: 'audio-suite',
    name: 'mixes two tracks, trims, moves, undoes, exports WAV and MP3 and restores the tracks after a reload',
    flow: true,
    async run(context) {
      const samples = await context.fixtures();
      const folder = await mkdtemp(join(tmpdir(), 'localkit-studio-'));
      const studio = await openStudio(context, 'audio-suite');
      // Length and pitch of the exported file: 440 Hz until 1.0 s, 660 Hz from 1.5 s to 2.5 s
      const right = async (kind) => {
        const { bytes } = await studio.exported(() => studio.menu('File', 'exp:' + kind));
        const path = join(folder, 'mix.' + kind);
        await writeFile(path, bytes);
        const { streams, format } = probe(path);
        assert.deepEqual([streams[0].codec_name, streams[0].sample_rate, streams[0].channels], [kind === 'wav' ? 'pcm_s16le' : 'mp3', '44100', 2]);
        near(Number(format.duration), 2.5, 0.08, 'Length');
        const [samples] = pcm(path, 0, 3);
        const part = (from, to) => samples.slice(from * 16000, to * 16000);
        near(frequency(part(0.2, 0.8)), 440, 6, 'Pitch of the first track');
        near(frequency(part(1.8, 2.3)), 660, 6, 'Pitch of the second track');
        assert.ok(rms(part(0.2, 0.8)) > 0.03 && rms(part(1.8, 2.3)) > 0.03, 'The tracks are too quiet');
        assert.ok(rms(part(1.15, 1.35)) < 0.002, 'No silence between the tracks');
      };
      try {
        await studio.choose('[data-add-tracks]', ['sound.wav', 'tone.wav'].map((name) => join(samples, name)));
        await studio.at('[data-track-row="1"]').waitFor();
        await studio.click('[data-track-row="0"]');
        await studio.fill('[data-trim-end]', 1);
        await studio.click('[data-track-row="1"]');
        await studio.fill('[data-offset]', 1.5);
        await right('wav');
        await studio.click('[data-track-del="0"]');
        assert.equal(await studio.at('[data-track-row]').count(), 1);
        await studio.menu('Edit', 'undo');
        assert.equal(await studio.at('[data-track-row]').count(), 2);
        await right('mp3');
        await studio.reload(/^Restored your autosaved session\.$/);
        await right('wav');
        await studio.leave();
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
    },
  },
];
