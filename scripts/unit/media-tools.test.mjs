import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clearDefault, flagArgs, keepOff, segmentRates } from '../../src/shared/media.js';
import { channelWeights, levels, loudness, pauses, sampleRateOf, speakersOf, wavBlob } from '../../src/shared/sound.js';
import { bareBraces, cueLines, engineText, plainBraces, readAss, withoutJoiners } from '../../src/shared/subtitles.js';
import { convertSubtitles, readSubtitles } from '../../src/shared/subtitle-files.js';

const bytes = (...parts) => Uint8Array.from(parts.flatMap((part) => (typeof part === 'string' ? [...part].map((char) => char.charCodeAt(0)) : part)));
const le = (value) => [0, 8, 16, 24].map((shift) => (value >> shift) & 255);
const near = (actual, expected, tolerance, label) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: expected ${expected} ± ${tolerance}, got ${actual}`);

test('LK-469 the sample rate comes from the head of the file', () => {
  const fmt = (rate) => ['fmt ', le(16), [1, 0, 2, 0], le(rate), le(rate * 4), [4, 0, 16, 0]];
  assert.equal(sampleRateOf(bytes('RIFF', le(0), 'WAVE', ...fmt(8000), 'data')), 8000);
  assert.equal(sampleRateOf(bytes('RIFF', le(0), 'WAVE', 'LIST', le(3), [1, 2, 3, 0], ...fmt(44100), 'data')), 44100);
  assert.equal(sampleRateOf(bytes('fLaC', [0, 0, 0, 34], Array(10).fill(0), [0x0a, 0xc4, 0x42, 0xf0], Array(30).fill(0))), 44100);
  const ogg = (packet) => ['OggS', Array(22).fill(0), [1, 30], packet];
  assert.equal(sampleRateOf(bytes(...ogg('\x01vorbis'), le(0), [2], le(22050), Array(20).fill(0))), 22050);
  assert.equal(sampleRateOf(bytes(...ogg('OpusHead'), [1, 2, 0, 0], le(16000), Array(9).fill(0))), 48000);
  const frame = (second, third, size) => [0xff, second, third, 0, ...Array(size - 4).fill(0)];
  const mp3 = [...frame(0xfb, 0x90, 417), ...frame(0xfb, 0x90, 417)];
  assert.equal(sampleRateOf(bytes(mp3)), 44100);
  assert.equal(sampleRateOf(bytes('ID3', [4, 0, 0, 0, 0, 1, 2], Array(130).fill(0xff), mp3)), 44100);
  assert.equal(sampleRateOf(bytes([...frame(0xf3, 0x80, 208), ...frame(0xf3, 0x80, 208)])), 22050);
  for (const other of [bytes(), bytes('RIFF'), bytes('not a sound'), bytes([0, 0, 0, 24], 'ftypM4A '), bytes([0xff, 0xf1, 0x50, 0x80, 0, 0, 0])]) assert.equal(sampleRateOf(other), 0);
});

test('LK-121 pauses need silence on every channel, and none lies before the first or after the last sound', () => {
  const channel = (text) => Float32Array.from(text, (char) => (char === '#' ? 0.5 : 0.001));
  assert.deepEqual(pauses([channel('..##....##...')], 0.1, 3), [6]);
  assert.deepEqual(pauses([channel('.....##......'), channel('..##....##...')], 0.1, 3), []);
  assert.deepEqual(pauses([channel('....#........'), channel('..##......#..')], 0.1, 3), [8]);
  assert.deepEqual(pauses([channel('..##....##...')], 0.1, 5), []);
  assert.deepEqual(pauses([channel('......')], 0.1, 1), []);
});
test('LK-121 WAV files hold every channel and name the speakers', async () => {
  const wavFile = async (channels, rate, speakers) => new DataView(await wavBlob(channels, rate, 1, speakers).arrayBuffer());
  const stereo = await wavFile([Float32Array.of(0.5, -2), Float32Array.of(-0.5, 2)], 8000);
  assert.deepEqual([stereo.getUint16(20, true), stereo.getUint16(22, true), stereo.getUint32(24, true), stereo.getUint32(40, true), stereo.byteLength], [1, 2, 8000, 8, 52]);
  assert.deepEqual([44, 46, 48, 50].map((at) => stereo.getInt16(at, true)), [16384, -16384, -32768, 32767]);
  const six = await wavFile(Array.from({ length: 6 }, () => new Float32Array(3)), 48000, speakersOf(6, '5.1'));
  assert.deepEqual([six.getUint16(20, true), six.getUint32(40, true), six.byteLength, six.getUint32(4, true)], [0xfffe, 0x3f, 104, 96]);
});

test('LK-916 the bass channel does not count and those behind and beside count 1.41 times', () => {
  const weights = (count, layout) => channelWeights(count, speakersOf(count, layout));
  assert.deepEqual(weights(6, '5.1'), [1, 1, 1, 0, 1.41, 1.41]);
  assert.deepEqual(weights(6, '5.1(side)'), [1, 1, 1, 0, 1.41, 1.41]);
  assert.deepEqual(weights(6), [1, 1, 1, 0, 1.41, 1.41]);
  assert.deepEqual(weights(3, '2.1'), [1, 1, 0]);
  assert.deepEqual(weights(3, '3.0'), [1, 1, 1]);
  assert.deepEqual(weights(4, 'quad'), [1, 1, 1.41, 1.41]);
  assert.deepEqual(weights(8, '7.1(wide)'), [1, 1, 1, 0, 1.41, 1.41, 1, 1]);
  assert.deepEqual(weights(1), [1]);
  assert.deepEqual(weights(2, 'stereo'), [1, 1]);
});
test('LK-916 loudness matches the test signals of EBU Tech 3341 at several sample rates', () => {
  const tone = (rate, db, seconds = 2) => Float32Array.from({ length: rate * seconds }, (_, i) => 10 ** (db / 20) * Math.sin((2 * Math.PI * 1000 * i) / rate));
  for (const rate of [8000, 22050, 44100, 48000]) near(loudness([tone(rate, -23), tone(rate, -23)], rate).integrated, -23, 0.1, rate + ' Hz');
  const five = [-28, -28, -24, 0, -30, -30].map((db) => tone(48000, db));
  near(loudness(five, 48000, channelWeights(6, speakersOf(6))).integrated, -23, 0.1, '5.1');
  const quiet = loudness([new Float32Array(48000)], 48000);
  assert.deepEqual(quiet, { integrated: -Infinity, momentary: -Infinity });
});
test('LK-916 peak and mean level come from the samples of all channels', () => {
  assert.deepEqual(levels([new Float32Array(9)]), { peak: -Infinity, rms: -Infinity });
  const { peak, rms } = levels([Float32Array.of(0.5, -0.5), Float32Array.of(0, -1)]);
  assert.deepEqual([peak, rms.toFixed(3)], [0, (10 * Math.log10(1.5 / 4)).toFixed(3)]);
});
test('loudness of recordings with more blocks than a function takes arguments', () => {
  assert.equal(loudness([new Float32Array(400000)], 10).momentary, -Infinity);
});

test('LK-616 data rates come from the segments', () => {
  const second = (bits, seconds = 1) => ({ seconds, bytes: (bits * seconds) / 8 });
  assert.deepEqual(segmentRates([second(1000, 6), second(4000, 6), second(1000, 6)], 6), { average: 2000, peak: 4000 });
  // A short rest at the end does not count alone.
  assert.deepEqual(segmentRates([second(1000, 6), second(9000, 0.5)], 6), { average: Math.ceil(10500 / 6.5), peak: Math.ceil(10500 / 6.5) });
  assert.deepEqual(segmentRates([second(3000, 2)], 6), { average: 3000, peak: 3000 });
});

const convert = (source, target, options = {}) => convertSubtitles(source, { target, ...options }).text;
const srt = (...cues) => cues.map(([from, to, text], i) => `${i + 1}\n00:00:0${from},000 --> 00:00:0${to},000\n${text}\n`).join('\n');
const events = (text) => text.split('\n').filter((line) => line.startsWith('Dialogue:'));

test('LK-204 LK-608 every format can be read back', () => {
  const source = srt([1, 2, 'Hello, world'], [3, 4, 'Two\nlines']);
  for (const format of ['SRT', 'VTT', 'ASS']) {
    const written = convert(source, format);
    for (const lineEnd of ['\n', '\r\n', '\r']) assert.equal(convert(written.replaceAll('\n', lineEnd), 'SRT', { name: 'a.' + format.toLowerCase() }), source, format);
  }
  assert.equal(convert('WEBVTT\n00:01.000 --> 00:02.000 align:start\nA', 'SRT'), srt([1, 2, 'A']));
  assert.equal(events(convert(srt([1, 2, 'Hello']), 'ASS'))[0], 'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Hello');
});
test('LK-204 WebVTT keeps its header, notes, styles, cue names and settings', () => {
  const vtt = 'WEBVTT - Title\nKind: captions\n\nSTYLE\n::cue { color: red }\n\nNOTE one\ntwo\n\nintro\n00:00:01.000 --> 00:00:02.500 line:0 align:start\n<v Roger>Hello <00:00:01.500><c.yellow>there</c>\n';
  assert.equal(convert(vtt, 'VTT'), vtt);
  assert.equal(convert(vtt, 'VTT', { shift: 1500 }), vtt.replace('01.000 -->', '02.500 -->').replace('02.500 line', '04.000 line').replace('<00:00:01.500>', '<00:00:03.000>'));
  assert.equal(convert(vtt, 'SRT'), '1\n00:00:01,000 --> 00:00:02,500\n{\\an8}Hello there\n');
  assert.deepEqual(convertSubtitles(vtt, { target: 'SRT' }).lost, ['colours and fonts', 'speaker names']);
});
const ass = `[Script Info]
Title: Test

[V4+ Styles]
Format: Name, Fontname, Fontsize, Bold, Italic, Alignment
Style: Main,Arial,20,-1,0,2
Style: Thought,Arial,20,-1,-1,8

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Comment: 0,0:00:01.00,0:00:02.00,Main,,0,0,0,,note
Dialogue: 0,0:00:05.00,0:00:06.50,Main,,0,0,0,,Hello, world\\Nand {\\i1}more{\\i0} \\{x\\}
Dialogue: 0,0:00:01.00,0:00:02.00,Thought,Ann,0,0,0,fade,{\\fs30}Hmm
Dialogue: 0,0:00:07.00,0:00:08.00,Main,,0,0,0,,{\\p1}m 0 0 l 9 9{\\p0}
Dialogue: 0,0:00:08.00,0:00:09.00,Main,,0,0,0,,Bye
`;
test('LK-608 ASS keeps styles when only times change, and converts in the order of time', () => {
  assert.equal(convert(ass, 'ASS', { name: 'a.ass' }), ass);
  assert.equal(convert(ass, 'ASS', { shift: 1250 }), ass.replace(/0:00:0(\d)\.(\d)0/g, (_, s, tenth) => { const ms = Number(s) * 1000 + tenth * 100 + 1250; return `0:00:${String(Math.floor(ms / 1000)).padStart(2, '0')}.${String((ms % 1000) / 10).padStart(2, '0')}`; }));
  assert.equal(convert(ass, 'SRT'), '1\n00:00:01,000 --> 00:00:02,000\n{\\an8}<b><i>Hmm</i></b>\n\n2\n00:00:05,000 --> 00:00:06,500\n<b>Hello, world\nand <i>more</i> {x}</b>\n\n3\n00:00:08,000 --> 00:00:09,000\n<b>Bye</b>\n');
  assert.equal(convertSubtitles(ass, { target: 'VTT' }).count, 3);
});
test('LK-609 tags stay, and signs that are no tags are text', () => {
  const line = '<i>Italic</i> and x<5 while y>3 & <b>bold</b>';
  assert.equal(convert(srt([1, 2, line]), 'SRT'), srt([1, 2, line]));
  const vtt = convert(srt([1, 2, line]), 'VTT');
  assert.match(vtt, /\n<i>Italic<\/i> and x&lt;5 while y&gt;3 &amp; <b>bold<\/b>\n/);
  assert.equal(convert(vtt, 'SRT'), srt([1, 2, line]));
  const styled = convert(srt([1, 2, line]), 'ASS');
  assert.match(styled, /,,\{\\i1\}Italic\{\\i0\} and x<5 while y>3 & \{\\b1\}bold\{\\b0\}\n/);
  assert.equal(convert(styled, 'SRT'), srt([1, 2, line]));
  const odd = srt([1, 2, '{note} C:\\new <font color="red">x</font>']);
  assert.equal(convert(odd, 'SRT'), odd);
  assert.equal(convert(convert(odd, 'ASS'), 'SRT'), srt([1, 2, '{note} C:\\new x']));
  assert.deepEqual(convertSubtitles(odd, { target: 'ASS' }).lost, ['colours and fonts']);
});
test('LK-609 italic, bold and underlined cues keep their tags, however many there are', () => {
  const styled = (style, ...cues) => `[Script Info]\n\n[V4+ Styles]\n${style}Format: Name, Fontname, Fontsize, Bold, Italic, Underline, StrikeOut\nStyle: It,Arial,20,0,-1,0,0\nStyle: Gone,Arial,20,0,0,0,-1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n` + cues.map(([name, text], i) => `Dialogue: 0,0:00:0${i * 2 + 1}.00,0:00:0${i * 2 + 2}.00,${name},,0,0,0,,${text}\n`).join('');
  const song = styled('', ['It', 'Song one'], ['It', 'Song {\\b1}two{\\b0} {\\i0}(end)'], ['Default', 'Spoken']);
  assert.equal(convert(song, 'SRT'), srt([1, 2, '<i>Song one</i>'], [3, 4, '<i>Song <b>two </b></i>(end)'], [5, 6, 'Spoken']));
  assert.match(convert(song, 'VTT'), /\n<i>Song one<\/i>\n/);
  assert.equal(convert(convert(convert(song, 'SRT'), 'ASS'), 'SRT'), convert(song, 'SRT'));
  assert.deepEqual(convertSubtitles(styled('', ['Gone', 'x'], ['Gone', 'y']), { target: 'VTT' }).lost, ['strikethrough']);
  assert.equal(convert(styled('', ['Gone', 'x']), 'SRT'), srt([1, 2, '<s>x</s>']));
  // Version 1.1.0 wrote everything in a bold style, also plain text.
  const old = 'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Arial,20,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,-1,0,0,0,100,100,0,0,1,2,0,2,10,10,10,1\n';
  assert.equal(convert(styled(old, ['Default', 'Plain'], ['It', 'Song']), 'SRT'), srt([1, 2, 'Plain'], [3, 4, '<i>Song</i>']));
});
test('LK-608 ASS files with missing sections or columns are read', () => {
  const hello = srt([1, 2, 'Hello, you']);
  assert.equal(convert('Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Hello, you\n', 'SRT', { name: 'a.ass' }), hello);
  assert.equal(convert('[Events]\nFormat: Start, End, Text\nDialogue: 0:00:01.00,0:00:02.00,Hello, you\n', 'SRT'), hello);
  assert.equal(convert('Format: start, end, text\nDialogue: 0:00:01.00,0:00:02.00,Hello, you\n', 'VTT', { name: 'a.ass' }), 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello, you\n');
  assert.equal(convert('[V4 Styles]\nFormat: Name, Bold\nStyle: Default,0\n[Events]\nDialogue: Marked=0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Hello, you\n', 'SRT'), hello);
  for (const empty of ['[Events]\nFormat: Layer, Text\nDialogue: 0,Hello\n', '[Events]\nDialogue:\n', '[Events]\n']) assert.throws(() => convert(empty, 'SRT'), /No subtitle cues were found/);
});
test('LK-911 a spoken line that begins with Dialogue: is text', () => {
  const source = srt([1, 2, 'Dialogue: is key'], [3, 4, 'Dialogue: a,b,c,d,e,f,g,h,i,j']);
  assert.equal(readSubtitles(source, 'a.srt').format, 'SRT');
  assert.equal(convert(source, 'SRT'), source);
  assert.equal(readSubtitles(convert(source, 'VTT')).cues.length, 2);
});
test('LK-912 spaces in an empty line, missing empty lines and empty lines inside a cue', () => {
  const [first, second] = [srt([1, 2, 'A']).trimEnd(), '2\n00:00:03,000 --> 00:00:04,000\nB\n'];
  for (const between of ['\n\n', '\n \n', '\n \t \n\n', '\n', '\n\n\n']) assert.equal(convert(first + between + second, 'SRT'), srt([1, 2, 'A'], [3, 4, 'B']), JSON.stringify(between));
  assert.equal(convert(first + '\n\nmore\n\n' + second, 'SRT'), srt([1, 2, 'A\nmore'], [3, 4, 'B']));
  assert.equal(convert('WEBVTT\n\n00:01.000 --> 00:02.000\nA\n \n2\n00:03.000 --> 00:04.000\nB\n  \nC\n', 'SRT'), srt([1, 2, 'A'], [3, 4, 'B\nC']));
  assert.equal(convertSubtitles(srt([1, 2, 'A']) + '\n2\n00:00:xx,000 --> 00:00:04,000\nB\n', { target: 'SRT' }).unread, 1);
});
test('LK-913 cues that would end before zero are left out', () => {
  const source = srt([1, 3, 'First'], [4, 6, 'Second'], [7, 8, 'Third']);
  for (const [target, start] of [['SRT', '00:00:00,000 --> 00:00:01,000'], ['VTT', '00:00:00.000 --> 00:00:01.000'], ['ASS', '0:00:00.00,0:00:01.00']]) {
    const { text, count, dropped } = convertSubtitles(convert(source, target), { target, shift: -5000 });
    assert.deepEqual([count, dropped, text.includes('First'), text.includes(start)], [2, 1, false, true], target);
  }
  assert.equal(convertSubtitles(source, { target: 'SRT', shift: -3000 }).count, 2);
  assert.throws(() => convertSubtitles(source, { target: 'SRT', shift: -8000 }), /every cue would end before the start/);
  assert.throws(() => convertSubtitles('no times here', { target: 'SRT' }), /No subtitle cues were found/);
});
test('braces in the text of an ASS cue are drawn, lines of drawings are not', () => {
  const text = (raw) => cueLines(raw).map((line) => line.map((piece) => piece.text).join('')).join('\n');
  assert.equal(text('\\{x\\} {\\i1}y'), '{x} y');
  assert.equal(text('{\\p1}m 0 0{\\p0}after'), 'after');
  assert.equal(readAss(ass).cues[0].text, 'Hello, world\nand more {x}');
});
test('signs that the media engine would take for tags or commands are marked as text', () => {
  const line = 'x<5 while y>3 </q> a < b <i>c</i> <font color="red">d</font> C:\\new';
  assert.equal(engineText(line), 'x<\u20605 while y>3 <\u2060/q> a < b <i>c</i> <font color="red">d</font> C:\\\u2060new');
  assert.equal(withoutJoiners(engineText(line)), line);
  assert.equal(engineText('WEBVTT\n\n00:01.000 --> 00:02.000\nx<5 while y>3 a < b <i>c</i> <v Ann>d</v> <00:01.500>\\N'), 'WEBVTT\n\n00:01.000 --> 00:02.000\nx&lt;5 while y>3 a &lt; b <i>c</i> <v Ann>d</v> <00:01.500>\\\u2060N');
  assert.equal(plainBraces(engineText('{note} {A: hi} {\\an8}up {y:i}x {S: hi} {a {b} c} }')), '\\{note\\} \\{A: hi\\} {\\an8}up {y:i}x \\{\u2060S: hi\\} \\{a \\{b\\} c\\} \\}');
});
test('LK-609 a backslash before a tag does not turn the tag into text', () => {
  const source = srt([1, 2, '<b>C:\\dir\\</b> I like \\<i>it</i>']);
  const styled = convert(source, 'ASS');
  assert.match(styled, /,,\{\\b1\}C:\\dir\\\u2060\{\\b0\} I like \\\u2060\{\\i1\}it\{\\i0\}\n/);
  assert.equal(readAss(styled).cues[0].text, 'C:\\dir\\ I like \\it');
  assert.equal(convert(styled, 'SRT'), source);
  assert.equal(convert(convert(source, 'VTT'), 'SRT'), source);
  assert.equal(engineText('<b>C:\\</b> \\<br> \\<font color="red">x</font>'), '<b>C:\\\u2060</b> \\\u2060<br> \\\u2060<font color="red">x</font>');
  assert.equal(engineText('WEBVTT\n\n00:01.000 --> 00:02.000\n<b>C:\\</b>'), 'WEBVTT\n\n00:01.000 --> 00:02.000\n<b>C:\\\u2060</b>');
});
test('LK-609 braces after each other, at the end of a line or without a partner stay', () => {
  const source = srt([1, 2, 'Hi {{name}} {} {\\oops'], [3, 4, 'a {\nb {c:']);
  assert.equal(convert(convert(source, 'ASS'), 'SRT'), source);
  assert.equal(engineText('{{name}} {\\oops {\nb {c: {\\an8}'), '{{name}} {\u2060\\oops {\u2060\nb {\u2060c: {\\an8}');
  assert.equal(plainBraces('{{name}} {}'), '\\{\u2060\\{name\\}\\} \\{\u2060\\}');
  assert.equal(events(convert(srt([1, 2, '{{name}}']), 'ASS'))[0].split(',,').at(-1), '\\{\u2060\\{name\\}\\}');
  // Text of an ASS file for formats that know no \{ and \}.
  assert.equal(bareBraces('\\{\\{name\\}\\} {\\b1}x{\\b0} \\{\\\u2060new\\}'), '{{name}} {\\b1}x{\\b0} {\u2060\\\u2060new}');
});
test('LK-609 the sign <> and text over two lines are no tags', () => {
  for (const [text, marked] of [['if a <> b', 'if a <\u2060> b'], ['a </> b', 'a <\u2060/> b'], ['a < > b', 'a < > b'], ['a <b\nand c> d', 'a <b\nand c> d']]) {
    assert.equal(engineText(text), marked);
    assert.equal(withoutJoiners(marked), text);
    assert.equal(convert(convert(srt([1, 2, text]), 'ASS'), 'SRT'), srt([1, 2, text]));
  }
});
test('LK-609 a sign without its partner is not matched with one of a later cue', () => {
  const source = srt([1, 2, 'a {\\oops and <b'], [3, 4, 'x<5 while y>3 } {note}']);
  for (const lineEnd of ['\n', '\r\n']) {
    const marked = engineText(source.replaceAll('\n', lineEnd));
    assert.equal(marked, source.replace('{\\', '{\u2060\\').replace('x<', 'x<\u2060').replaceAll('\n', lineEnd));
    assert.equal(plainBraces(marked), marked.replace(/[{}]/g, '\\$&'));
  }
  assert.match(engineText('WEBVTT\n\n00:01.000 --> 00:02.000\na <c\n\n00:03.000 --> 00:04.000\nb'), /a &lt;c\n\n00:03\.000 --> /);
});
test('LK-609 text that only looks like a tag stays text in SRT', () => {
  const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nThe &lt;i&gt; tag is <i>slanted</i>\n';
  assert.equal(convert(vtt, 'SRT'), srt([1, 2, 'The <\u2060i> tag is <i>slanted</i>']));
  assert.equal(convert(convert(vtt, 'SRT'), 'VTT'), vtt);
});
test('LK-205 a copied track gets the flags of its source', () => {
  assert.deepEqual(flagArgs('s:0', { disposition: { default: 0, forced: 0 } }), ['-disposition:s:0', '0']);
  assert.deepEqual(flagArgs(3, { disposition: { default: 1, comment: 0, forced: 1 } }), ['-disposition:3', 'default+forced']);
  assert.deepEqual(flagArgs('s:1'), ['-disposition:s:1', '0']);
});
test('LK-205 the mark "on by default" of an MP4 track is found by the number of the track', () => {
  const box = (type, ...parts) => { const data = Buffer.concat(parts), head = Buffer.alloc(8); head.writeUInt32BE(data.length + 8); head.write(type, 4); return Buffer.concat([head, data]); };
  const number = (value, bytes = 4) => Buffer.concat([Buffer.alloc(bytes - 4), Buffer.from([0, 0, 0, value])]);
  const track = (id, flags, version = 0) => box('trak', box('tkhd', Buffer.from([version, 0, 0, flags]), Buffer.alloc(version ? 16 : 8), number(id), Buffer.alloc(60)), box('mdia', Buffer.alloc(5)));
  // The media data comes first, states its size in 64 bits and contains something that looks like a track header.
  const inside = track(2, 3);
  const file = (...flags) => Buffer.concat([box('ftyp', Buffer.alloc(4)), number(1), Buffer.from('mdat'), number(inside.length + 16, 8), inside, box('moov', box('mvhd', Buffer.alloc(100)), track(1, 3), track(2, flags[0]), track(4, flags[1], 1))]);
  assert.deepEqual(Buffer.from(clearDefault(new Uint8Array(file(3, 7)), [2, 4])), file(2, 6));
  assert.deepEqual(Buffer.from(clearDefault(new Uint8Array(file(3, 7)), [3])), file(3, 7));
  // Other files and damaged sizes stay as they are.
  const cut = new Uint8Array(file(3, 7)).slice(0, -9);
  assert.deepEqual(clearDefault(cut.slice(), [4]), cut);
});
test('LK-205 only subtitles are switched off, picture and sound that were not default in an MKV stay on', async () => {
  const stream = (type, on) => ({ codec_type: type, disposition: { default: on } });
  // The three tracks that the engine turned on in a result. In the source none was marked.
  const found = ['video', 'audio', 'subtitle'].map((type, i) => ({ ...stream(type, 1), id: '0x' + (i + 1) }));
  const box = (type, data) => { const head = Buffer.alloc(8); head.writeUInt32BE(data.length + 8); head.write(type, 4); return Buffer.concat([head, data]); };
  const file = (...flags) => new Uint8Array(box('moov', Buffer.concat(flags.map((flag, i) => box('trak', box('tkhd', Buffer.from([0, 0, 0, flag, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, i + 1])))))));
  const kept = (sources, name = 'mov,mp4,m4a,3gp,3g2,mj2') => keepOff({ probe: async () => ({ format: { format_name: name }, streams: found }) }, 'output', file(3, 3, 3), sources);
  const off = ['video', 'audio', 'subtitle'].map(type => stream(type, 0));
  assert.deepEqual(await kept(off), file(3, 3, 2));
  assert.deepEqual(await kept([...off.slice(0, 2), stream('subtitle', 1)]), file(3, 3, 3));
  // A subtitle without a source is the one that was added.
  assert.deepEqual(await kept([...off.slice(0, 2), undefined]), file(3, 3, 3));
  assert.deepEqual(await kept(off, 'matroska,webm'), file(3, 3, 3));
});
