// Audio and video tools. The local FFmpeg does the same job on the sample, and the decoded pictures and sound of both
// files must agree.
import assert from 'node:assert/strict';
import { areas, near } from '../compare.mjs';
import { imageDimensions, pixelData, pixelOf, readEntries, samePixels } from '../images.mjs';
import { difference, frequency, loudness, pcm, pictures, probe, rms, sameFilm, sameSound } from '../media.mjs';

const exported = async ({ files }, { save }) => save(files[0].name, files[0].bytes);
const film = (filter, { sound = [], joint, tolerance, late, source = 'film.mp4' } = {}) => ({
  async check(shown, tools) {
    const path = await exported(shown, tools);
    sameFilm(path, tools.samplePath(source), filter, tolerance, late);
    if (sound) sameSound(path, tools.samplePath(source), sound, 0.1, joint);
    else assert.ok(probe(path).streams.every((stream) => stream.codec_type !== 'audio'), 'Sound is still there');
  },
});
const still = (samplePath, seconds, filter = 'null') =>
  pictures(samplePath('film.mp4'), `select='gte(t,${seconds})',${filter}`, 0)[0];
async function asPicture(bytes, save) {
  const path = await save('still.png', bytes);
  return pictures(path, 'null', 0)[0];
}
const srtText = '1\n00:00:00,000 --> 00:00:01,500\nAlpha fixture subtitle\n\n2\n00:00:01,600 --> 00:00:03,000\nSecond caption\n';
const cues = (text) => [...text.replaceAll('\r', '').matchAll(/(\d\d:\d\d:\d\d[,.]\d{3}) --> (\d\d:\d\d:\d\d[,.]\d{3})[^\n]*\n(.*)/g)].map((match) => match.slice(1));

export const exact = {
  'audio-inspector': {
    stats: { Name: 'sound.wav', 'Duration (s)': '2' },
    table: [['0', 'audio', 'pcm_s16le', '—', '22050', '2', '—']],
    async check({ stats, tree }, { sample, samplePath }) {
      assert.equal(stats.Bytes, String((await sample('sound.wav')).length));
      const { bit_rate: rate, tags, format_long_name: format } = probe(samplePath('sound.wav')).format;
      assert.deepEqual([stats['Bit rate'], stats.Format], [rate, format]);
      assert.equal(tree, `Root Object · 1encoder "${tags.encoder}"`);
    },
  },
  'video-inspector': {
    stats: { Name: 'film.mp4', 'Duration (s)': '2' },
    table: [
      ['0', 'video', 'h264', '640 × 360', '—', '—', '10'],
      ['1', 'audio', 'aac', '—', '44100', '1', '—'],
    ],
    async check({ stats, tree }, { sample, samplePath }) {
      assert.equal(stats.Bytes, String((await sample('film.mp4')).length));
      const { bit_rate: rate, tags, format_long_name: format } = probe(samplePath('film.mp4')).format;
      assert.deepEqual([stats['Bit rate'], stats.Format], [rate, format]);
      for (const [key, value] of Object.entries(tags)) assert.ok(tree.includes(`${key} "${value}"`), key);
    },
  },
  'video-converter': film('null'),
  'video-trim': film('trim=0.25:1,setpts=PTS-STARTPTS', { sound: ['-af', 'atrim=0.25:1'] }),
  'video-crop': film('crop=320:200:50:40'),
  'video-compress': {
    async check(shown, tools) {
      await film('null').check(shown, tools);
      const [before, after] = [(await tools.sample('film.mp4')).length, shown.files[0].bytes.length];
      assert.ok(after < before, `The film has grown from ${before} to ${after} bytes`);
    },
  },
  'video-resize': film('null'),
  'mute-video': film('null', { sound: null }),
  'video-rotate': film('transpose=clock'),
  'video-speed': film('setpts=PTS/1.5', { sound: ['-af', 'atempo=1.5'], late: 2 }),
  'deinterlace-tool': film('null'),
  'video-enhance': film('null'),
  deshake: { stats: { 'Largest movement (px)': '16' }, ...film('deshake=rx=16:ry=16', { tolerance: 14 }) },
  'video-joiner': {
    // The second one is green all over.
    input: { files: ['film.mp4', 'video.mp4'] },
    stats: { Clips: '2', Method: 'Copied without re-encoding' },
    async check(shown, tools) {
      await film('split[a][b];[b]drawbox=color=lime:t=fill[c];[a][c]concat', { sound: ['-af', 'asplit[a][b];[a][b]concat=v=0:a=1'], joint: 2 }).check(shown, tools);
      const packets = (path) => tools.run('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'packet=size', '-of', 'csv=p=0', path]).toString().match(/\d+/g);
      assert.equal(packets(await exported(shown, tools)).length, ['film.mp4', 'video.mp4'].flatMap((name) => packets(tools.samplePath(name))).length);
    },
  },
  'video-compare': {
    async check(shown, tools) {
      const path = await exported(shown, tools);
      const source = tools.samplePath('film.mp4');
      sameFilm(path, source, 'split[a][b];[a][b]hstack');
      sameSound(path, source);
    },
  },
  'subtitle-muxer': {
    stats: { 'Subtitle tracks': '1' },
    async check(shown, tools) {
      const path = await exported(shown, tools);
      sameFilm(path, tools.samplePath('film.mp4'));
      sameSound(path, tools.samplePath('film.mp4'));
      const own = tools.run('ffmpeg', ['-v', 'error', '-i', path, '-map', '0:s:0', '-f', 'srt', '-']).toString();
      assert.deepEqual(cues(own), [
        ['00:00:00,000', '00:00:01,500', 'Alpha fixture subtitle'],
        ['00:00:01,600', '00:00:03,000', 'Second caption'],
      ]);
    },
  },
  'subtitle-burner': {
    async check(shown, tools) {
      const path = await exported(shown, tools);
      const changed = (crop) => {
        const [burnt, plain] = [path, tools.samplePath('film.mp4')].map((name) => pictures(name, `crop=${crop}`));
        return burnt.map((picture, i) => difference(picture, plain[i]));
      };
      const [text, above] = [changed('200:30:220:320'), changed('640:300:0:0')];
      assert.ok(Math.max(...above) < 8, 'The picture above the subtitle has changed');
      // The first line ends at 1.5 seconds, the second one starts at 1.6 seconds.
      assert.ok(text[5] > 20 && text[18] > 20, 'No subtitle is drawn in the picture');
      assert.ok(text[15] < 8, 'A subtitle is shown between the two lines');
    },
  },
  'subtitle-studio': { stats: { Cues: '2', Shift: '0 ms' }, text: srtText },
  'subtitle-extractor': {
    stats: { Track: 'mov_text', Language: 'und' },
    files: {
      'video-sub-und.srt': (bytes) => assert.equal(bytes.toString().replaceAll('\r', '').trimEnd(), srtText.trimEnd()),
    },
  },
  'chapter-editor': {
    input: { chapters: '00:00:00 Intro\n00:00:01 Main part' },
    stats: { Chapters: '2' },
    async check(shown, tools) {
      const path = await exported(shown, tools);
      const { chapters } = JSON.parse(tools.run('ffprobe', ['-v', 'error', '-show_chapters', '-of', 'json', path]));
      assert.deepEqual(chapters.map((chapter) => [Number(chapter.start_time), chapter.tags.title]), [[0, 'Intro'], [1, 'Main part']]);
      sameFilm(path, tools.samplePath('film.mp4'));
      sameSound(path, tools.samplePath('film.mp4'));
    },
  },
  'video-frames': {
    stats: { Frames: '2' },
    async check({ files }, { save, samplePath }) {
      for (const [i, seconds] of [0, 1].entries()) {
        const mean = difference(await asPicture(files[i].bytes, save), still(samplePath, seconds));
        assert.ok(mean < 6, `Frame ${i + 1} is not the picture at ${seconds} s: it differs by ${mean.toFixed(1)} of 255`);
      }
    },
  },
  'filmstrip-sheet': {
    stats: { Frames: '12', Duration: '2 s' },
    async check({ files, pictures: drawn }, { save, samplePath, run }) {
      const path = await save('sheet.png', files[0].bytes);
      samePixels(files[0].bytes, drawn[0].bytes);
      for (const i of [0, 5, 11]) {
        const place = `316x178+${8 + (i % 4) * 320}+${8 + Math.floor(i / 4) * 182}`;
        const tile = await asPicture(run('magick', [path, '-crop', place, '+repage', 'png:-']), save);
        // Each tile stands for a twelfth of the film.
        const best = Math.min(...[0, 0.05, 0.1].map((late) => difference(tile, still(samplePath, Math.min(1.9, (i / 12) * 2 + late)))));
        assert.ok(best < 8, `Tile ${i + 1} is not the picture at ${((i / 12) * 2).toFixed(2)} s: it differs by ${best.toFixed(1)}`);
      }
    },
  },
  'video-thumbnails': {
    async check({ files }, { save, samplePath, run }) {
      const path = await save('sheet.png', files[0].bytes);
      const [[width, height]] = imageDimensions(files[0].bytes);
      assert.ok(Math.abs(width / height - (4 * 16) / 9) < 0.4 || Math.abs(width / height - (2 * 16) / 9) < 0.2, `Sheet of ${width} × ${height}`);
      const tile = Math.round((height * 16) / 9);
      const first = await asPicture(run('magick', [path, '-crop', `${tile}x${height}+0+0`, '+repage', 'png:-']), save);
      const mean = difference(first, still(samplePath, 0));
      assert.ok(mean < 8, `The first thumbnail is not the picture at 0 s: it differs by ${mean.toFixed(1)} of 255`);
    },
  },
  'video-to-gif': {
    check: async (shown, tools) => sameFilm(await exported(shown, tools), tools.samplePath('film.mp4'), 'trim=0:1', 16),
  },
  'video-to-webp': {
    async check({ files }, { run, samplePath }) {
      const sizes = imageDimensions(files[0].bytes);
      assert.deepEqual(sizes[0], [480, 270]);
      near(sizes.length, 24, 5, 'Pictures at 12 for every second');
      const first = run('magick', ['webp:-[0]', '-resize', '160x90!', '-depth', '8', 'rgb:-'], files[0].bytes);
      assert.ok(difference(first, still(samplePath, 0)) < 8);
    },
  },
  'sticker-maker': {
    async check({ files }, { run, samplePath }) {
      const sizes = imageDimensions(files[0].bytes);
      assert.deepEqual(sizes[0], [512, 512]);
      const first = run('magick', ['webp:-[0]', '-resize', '160x90!', '-depth', '8', 'rgb:-'], files[0].bytes);
      assert.ok(difference(first, still(samplePath, 0, 'crop=360:360')) < 10);
    },
  },
  'gif-maker-media': {
    async check({ files }, { run, sample }) {
      const delays = run('magick', ['identify', '-format', '%T ', '-'], files[0].bytes).toString().trim();
      assert.equal(delays, '27 27');
      for (const [i, name] of ['chart.png', 'chart2.png'].entries())
        samePixels(
          run('magick', [`gif:-[${i}]`, 'png:-'], files[0].bytes),
          run('magick', ['-', '-resize', '480x320!', 'png:-'], await sample(name)),
          6,
          name,
        );
    },
  },
  'gif-frames': {
    stats: { Frames: '2' },
    async check({ files }, { sample }) {
      const frames = [...(await readEntries(files[0].bytes)).values()];
      samePixels(frames[0], await sample('chart.png'), 4, 'First frame');
      samePixels(frames[1], await sample('chart2.png'), 4, 'Second frame');
    },
  },
  timelapse: {
    input: { files: ['photo.png', 'sunset.png'] },
    stats: { Frames: '2', FPS: '5' },
    async check(shown, tools) {
      const frames = pictures(await exported(shown, tools), 'null', 0);
      assert.equal(frames.length, 2);
      for (const [i, name] of ['photo.png', 'sunset.png'].entries())
        assert.ok(difference(frames[i], pictures(tools.samplePath(name), 'null', 0)[0]) < 5, `Frame ${i + 1} is not ${name}`);
    },
  },
  'scene-detector': [
    { stats: { 'Scene changes': '0' }, text: /^No scene changes/ },
    { input: { files: 'cut.mp4' }, stats: { 'Scene changes': '1' }, table: [['1', '1', '00:00:01']], text: /(^|\D)(0?1\.0+|00:00:01(\.0+)?|1 ?s)(\D|$)/ },
  ],
  'loudness-analyzer': {
    stats: { 'Loudness range (LU)': /^0(\.0+)?$/ },
    async check({ stats, text }, { run, samplePath }) {
      // The local FFmpeg's measurement
      const meter = ['-nostdin', '-i', samplePath('sound.wav'), '-af', 'loudnorm=I=-16:print_format=json', '-f', 'null', '-'];
      const report = run('sh', ['-c', 'exec ffmpeg "$@" 2>&1', 'ffmpeg', ...meter]).toString();
      const wanted = JSON.parse(report.slice(report.lastIndexOf('{'), report.lastIndexOf('}') + 1));
      const { normalization_type: kind, ...measured } = JSON.parse(text);
      assert.equal(kind, wanted.normalization_type);
      delete wanted.normalization_type;
      assert.deepEqual(Object.keys(measured), Object.keys(wanted));
      for (const [name, value] of Object.entries(measured)) near(value, Number(wanted[name]), 0.05, name);
      const shown = ['Integrated loudness (LUFS)', 'True peak (dBTP)', 'Loudness range (LU)', 'Gating threshold (LUFS)'].map((label) => stats[label]);
      assert.deepEqual(shown, [measured.input_i, measured.input_tp, measured.input_lra, measured.input_thresh]);
      near(stats['Gain to apply (dB)'], -16 - Number(measured.input_i), 0.006, 'Gain to apply');
    },
  },
  'vocal-remover': {
    input: { files: 'stereo.wav' },
    async check(shown, tools) {
      const samples = pcm(await exported(shown, tools), 0.5, 1)[0];
      near(frequency(samples), 880, 8, 'Pitch without the centre');
      // Left and right differ by a tone of 0.2, and each side keeps half of the difference.
      near(rms(samples), 0.1 / Math.SQRT2, 0.004, 'Strength of the rest');
    },
  },
  'ringtone-maker': {
    stats: { Length: '2 s' },
    async check(shown, tools) {
      const path = await exported(shown, tools);
      sameSound(path, tools.samplePath('sound.wav'), ['-af', 'afade=t=in:d=1,afade=t=out:st=1:d=1'], 0.2);
    },
  },
  'silence-splitter': {
    input: { files: 'pause.wav' },
    stats: { Segments: '2' },
    async check({ stats, files }, { save, samplePath }) {
      assert.equal(stats['Sample rate'], probe(samplePath('pause.wav')).streams[0].sample_rate);
      const parts = [...(await readEntries(files[0].bytes)).values()];
      assert.equal(parts.length, 2);
      for (const [i, wanted] of [440, 660].entries()) {
        const path = await save(`part-${i}.wav`, parts[i]);
        near(Number(probe(path).format.duration), 1.5, 0.05, `Length of part ${i + 1}`);
        const samples = pcm(path, i ? 0.8 : 0.2, 0.5)[0];
        near(frequency(samples), wanted, 8, `Pitch of part ${i + 1}`);
        near(rms(samples), (i ? 0.15 : 0.3) / Math.SQRT2, 0.005, `Strength of part ${i + 1}`);
      }
    },
  },
  'audio-waveform': {
    input: { files: 'pause.wav' },
    stats: { 'Duration (s)': '3' },
    async check({ stats, files }, { samplePath }) {
      assert.equal(stats['Sample rate'], probe(samplePath('pause.wav')).streams[0].sample_rate);
      const [[width, height]] = imageDimensions(files[0].bytes);
      const waves = areas({ size: [width, height], bytes: files[0].bytes }, '#a4be62', 70, 400).sort((a, b) => a.left - b.left);
      assert.equal(waves.length >= 2, true, `${waves.length} waves`);
      const [first, last] = [waves[0], waves.at(-1)];
      near(first.right / width, 1 / 3, 0.01, 'End of the first tone');
      near(last.left / width, 2 / 3, 0.01, 'Start of the second tone');
      near((first.top + first.bottom) / 2, height / 2, 2, 'Middle of the wave');
      near((first.bottom - first.top) / (last.bottom - last.top), 2, 0.1, 'The first tone is twice as strong');
    },
  },
  'audio-spectrogram': {
    // The sample has 22050 values in a second. 440 Hz is nearest to the tenth band of 22050 / 512 Hz.
    stats: { 'Strongest frequency (Hz)': '430.6640625', 'Maximum frequency (Hz)': '11025' },
    check({ files }) {
      const [[width, height]] = imageDimensions(files[0].bytes);
      const pixels = pixelData(files[0].bytes);
      const light = Array.from({ length: height }, (_, y) => pixelOf(pixels, width, width >> 1, y).slice(0, 3).reduce((a, b) => a + b));
      near(light.indexOf(Math.max(...light)) / height, 1 - 440 / 11025, 0.01, 'Height of the bright line');
    },
  },
  'hls-ladder': {
    // The film has 360 lines, so the larger versions are left out.
    stats: { Variants: '1' },
    async check({ stats, text, files }, { save, samplePath }) {
      const entries = await readEntries(files[0].bytes);
      assert.equal(entries.get('master.m3u8').toString(), text);
      const variants = [...text.matchAll(/BANDWIDTH=(\d+)[^\n]*RESOLUTION=(\d+)x(\d+)[^\n]*\n(\S+)/g)];
      assert.deepEqual(variants.map((variant) => variant[3]), ['360']);
      assert.equal(stats.Segments, String([...entries.keys()].filter((name) => name.endsWith('.ts')).length));
      for (const [, bandwidth, width, height, list] of variants) {
        const names = entries.get(list).toString().split('\n').filter((line) => line && !line.startsWith('#'));
        const parts = names.map((name) => entries.get(list.replace(/[^/]+$/, name)));
        const path = await save(`hls-${height}.ts`, Buffer.concat(parts));
        const video = probe(path).streams.find((stream) => stream.codec_type === 'video');
        near(video.width, Number(width), 1, 'Width in the playlist');
        assert.equal(video.height, Number(height));
        sameFilm(path, samplePath('film.mp4'));
        const rate = (parts.reduce((sum, part) => sum + part.length, 0) * 8) / 2;
        assert.ok(Number(bandwidth) >= rate, `BANDWIDTH=${bandwidth} for ${height}p, but the segments need ${Math.round(rate)}`);
      }
    },
  },
  'loudness-meter': {
    check({ stats }, { samplePath }) {
      const wanted = loudness(samplePath('sound.wav'));
      for (const [label, value] of [['Integrated LUFS', wanted.integrated], ['Momentary max LUFS', wanted.momentary], ['Peak dBFS', wanted.peak], ['RMS dBFS', wanted.rms]])
        near(stats[label], value, 0.11, label);
    },
  },
};
