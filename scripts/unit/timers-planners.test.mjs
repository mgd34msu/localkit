import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tiltOf, voiceFor } from '../../src/shared/device.js';
import { PERIODS, shortTimeLeft, tapCounter, timeLeft, yearlyCost } from '../../src/shared/planners.js';
import { audioFinder, parsePlaylist, trackName } from '../../src/shared/playlist.js';
import { wrapLines } from '../../src/shared/text-lines.js';

const near = (actual, wanted, label) => assert.ok(Math.abs(actual - wanted) < 0.05, `${label}: ${actual}, not ${wanted}`);
const inZone = (zone, run) => {
  const before = process.env.TZ;
  process.env.TZ = zone;
  try { run(); } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
};
const span = (from, to) => { const { days, hours, minutes, seconds } = timeLeft(new Date(from), new Date(to)); return `${days} ${hours} ${minutes} ${seconds}`; };

test('LK-971 days are counted on the local calendar, also over a clock change', () => {
  inZone('America/New_York', () => {
    assert.equal(new Date('2027-03-20T12:00') - new Date('2027-03-10T12:00'), 10 * 86400000 - 3600000);
    assert.equal(span('2027-03-10T12:00', '2027-03-20T12:00'), '10 0 0 0');
    assert.equal(span('2027-03-10T09:00', '2027-03-20T12:00'), '10 3 0 0');
    assert.equal(span('2026-11-01T12:00', '2026-11-11T11:30'), '9 23 30 0');
    // The clocks go back in the night to 1 November 2026: 25 hours to the next noon, but one day.
    assert.equal(span('2026-10-31T12:00', '2026-11-01T12:00'), '1 0 0 0');
    assert.equal(span('2026-11-01T00:30', '2026-11-02T00:00'), '0 24 30 0');
    // 02:30 does not exist on 14 March 2027.
    assert.equal(span('2027-03-13T02:30', '2027-03-14T03:10'), '0 23 40 0');
    assert.equal(span('2027-03-14T01:59:59', '2027-03-14T03:00:00'), '0 0 0 1');
  });
  for (const zone of ['UTC', 'Asia/Tokyo', 'Australia/Lord_Howe']) inZone(zone, () => {
    assert.equal(span('2027-01-30T23:59:58', '2027-03-01T00:00:01'), '29 0 0 3', zone);
    assert.equal(span('2028-02-28T10:00', '2028-03-01T09:00'), '1 23 0 0', zone);
    assert.equal(span('2027-01-02T10:00', '2027-01-01T09:00'), '0 0 0 0', zone);
  });
  // Every span leads back to its end.
  inZone('Europe/Berlin', () => {
    const start = new Date('2027-03-20T02:15');
    for (let hour = 0; hour < 24 * 14; hour += 5) {
      const from = new Date(start.getTime() + hour * 3600000), to = new Date('2027-04-03T02:45');
      const { days, hours, minutes, seconds } = timeLeft(from, to);
      const back = new Date(from);
      back.setDate(back.getDate() + days);
      assert.equal(back.getTime() + ((hours * 60 + minutes) * 60 + seconds) * 1000, to.getTime(), from.toString());
    }
  });
});

test('LK-958 short times show minutes on the last day', () => {
  const left = (minutes) => shortTimeLeft(0, minutes * 60000);
  assert.deepEqual([2 * 1440 + 210, 1440, 1439, 60, 40, 1, 0.9].map(left), ['2d 3h', '1d 0h', '23h 59m', '1h 0m', '40m', '1m', '<1m']);
});

test('LK-266 the yearly cost follows the name of the period', () => {
  // 1.1.0 stored 1 for a month and 12 for a year.
  assert.equal(yearlyCost({ cost: 10, label: 'month', periodsPerYear: 1 }), 120);
  assert.equal(yearlyCost({ cost: 120, label: 'year', periodsPerYear: 12 }), 120);
  assert.equal(yearlyCost({ cost: 10, label: 'week', periodsPerYear: 52 }), 520);
  assert.equal(yearlyCost({ cost: 1, label: 'day', periodsPerYear: 365 }), 365);
  assert.equal(yearlyCost({ cost: 30, label: 'quarter', periodsPerYear: 4 }), 120);
  assert.equal(yearlyCost({ cost: 5, label: 'constructor', periodsPerYear: 2 }), 10);
  assert.equal(PERIODS.month, 12);
});

test('LK-955 a pause between taps is not a beat', () => {
  const taps = tapCounter();
  let time = 1000, last;
  const beat = (count, every) => { for (let i = 0; i < count; i++) { last = taps.tap(time); time += every; } return [last.count, last.bpm && Math.round(last.bpm)]; };
  assert.deepEqual(beat(1, 500), [1, null]);
  assert.deepEqual(beat(5, 500), [6, 120]);
  for (const pause of [1500, 4500]) {
    time += pause;
    assert.deepEqual(beat(1, 500), [1, null], `after ${pause + 500} ms`);
    assert.deepEqual(beat(3, 500), [4, 120]);
  }
  // Slow and uneven taps go on.
  taps.clear();
  assert.deepEqual(beat(4, 2900), [4, 21]);
  taps.clear();
  assert.deepEqual(beat(12, 400), [9, 150]);
  time += 400;
  assert.deepEqual(beat(1, 400)[0], 9, 'one missed beat');
});

test('LK-690 playlist entries find their files', () => {
  const file = (name) => ({ name });
  const files = ['song one.wav', '100% real.mp3', 'a%20b.mp3', 'Käse.mp3'.normalize('NFD'), 'UPPER.MP3', 'x#1.mp3', 'dir\\odd.ogg'].map(file);
  const find = audioFinder(files);
  for (const [path, name] of [
    ['song one.wav', 'song one.wav'], ['/home/me/song one.wav', 'song one.wav'], ['C:\\Music\\song one.wav', 'song one.wav'],
    ['sub\\song one.wav', 'song one.wav'], ['\\\\server\\share\\song one.wav', 'song one.wav'], ['file:///home/me/song%20one.wav', 'song one.wav'], ['file:///C:/My%20Music/song%20one.wav', 'song one.wav'],
    ['http://host/song%20one.wav?token=a/b#t=1', 'song one.wav'], ['..\\100% real.mp3', '100% real.mp3'], ['a%20b.mp3', 'a%20b.mp3'], ['K%C3%A4se.mp3', files[3].name], ['upper.mp3', 'UPPER.MP3'],
    ['/m/x#1.mp3', 'x#1.mp3'], ['dir\\odd.ogg', 'dir\\odd.ogg'],
  ]) assert.equal(find(path)?.name, name, path);
  assert.equal(find('song two.wav'), undefined);
  assert.equal(find('C:\\Music\\'), undefined);
  assert.equal(trackName('C:\\Music\\song one.wav'), 'song one.wav');
  assert.equal(trackName('file:///m/song%20one.wav'), 'song one.wav');
  assert.deepEqual(parsePlaylist('#EXTM3U\r\n#EXTINF:12,Artist, Song\r\nC:\\M\\a b.mp3\r\n# note\r\n\r\nD:\\c%20d.mp3\n'), [{ title: 'Artist, Song', path: 'C:\\M\\a b.mp3' }, { title: 'c d.mp3', path: 'D:\\c%20d.mp3' }]);
});

test('LK-262 a flat phone and one on its edge are level', () => {
  const tilt = (beta, gamma, sideways, forward, turned) => { const now = tiltOf(beta, gamma, turned), what = `beta ${beta}, gamma ${gamma}`; near(now.sideways, sideways, what + ' sideways'); near(now.forward, forward, what + ' forward'); return now; };
  tilt(0, 0, 0, 0);
  tilt(180, 0, 0, 0);
  // Flat: the upper side raised, and the left side raised, where the bubble goes.
  near(tilt(5, 0, 0, 5).up, 5, 'up');
  near(tilt(0, 5, -5, 0).right, -5, 'right');
  // Upright: gamma turns it around the vertical axis and changes nothing.
  tilt(90, 0, 0, 0);
  tilt(90, 30, 0, 0);
  // Upright and rolled by 5 degrees, or leaning back by 10.
  near(tilt(85, -90, 5, 0).right, 5, 'right');
  near(tilt(80, 0, 0, 10).up, 10, 'up');
  // On its long edge, once without and once with a turned page.
  near(tilt(0, -90, 0, 0).up, 0, 'up');
  near(tilt(5, -90, -5, 0).up, 5, 'the upper side of the phone is raised');
  near(tilt(5, -90, -5, 0, 90).right, -5, 'which is on the left of a turned page');
  near(tilt(0, 5, 0, -5, 90).up, -5, 'flat and turned');
});

test('LK-959 the first voice speaks the language of the browser', () => {
  const voice = (name, lang, more) => ({ name, lang, localService: true, default: false, ...more });
  const voices = [voice('Afrikaans', 'af', { default: true }), voice('Google US', 'en-US', { localService: false }), voice('British', 'en-GB'), voice('American', 'en_US'), voice('Deutsch', 'de-DE')];
  const pick = (language, list = voices) => voiceFor(list, language)?.name;
  assert.equal(pick('en-US'), 'American');
  assert.equal(pick('en-GB'), 'British');
  assert.equal(pick('en-AU'), 'British');
  assert.equal(pick('de'), 'Deutsch');
  assert.equal(pick('fr-FR'), undefined);
  assert.equal(pick('en-US', []), undefined);
  assert.equal(pick('en-US', voices.slice(0, 2)), 'Google US');
});

test('LK-684 LK-950 lines for a picture break where a text allows it', () => {
  const wrap = (text, width = 10) => wrapLines(text, width, (part) => [...part].length);
  assert.deepEqual(wrap('My own heading\nsecond line', 30), ['My own heading', 'second line']);
  assert.deepEqual(wrap('one two three four'), ['one two', 'three four']);
  assert.deepEqual(wrap('a\r\n\r\n  b  c'), ['a', '', '  b  c']);
  const chinese = '天地玄黄宇宙洪荒日月盈昃辰宿列张寒来暑往秋收冬藏';
  const lines = wrap(chinese);
  assert.equal(lines.join(''), chinese);
  assert.ok(lines.length >= 3 && lines.every((line) => [...line].length <= 10), lines.join('|'));
  assert.deepEqual(wrap('x'.repeat(25)), ['x'.repeat(10), 'x'.repeat(10), 'xxxxx']);
  assert.deepEqual(wrap('用Kubernetes写', 10), ['用', 'Kubernetes', '写']);
  assert.deepEqual(wrap('👩‍👩‍👧👩‍👩‍👧', 5), ['👩‍👩‍👧', '👩‍👩‍👧']);
  assert.deepEqual(wrap(''), ['']);
});
