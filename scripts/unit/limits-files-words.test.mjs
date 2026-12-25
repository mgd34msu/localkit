// Files that change after they were chosen, and the words of dates in more languages.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { refuseChanged } from '../../src/shared/changed-files.js';
import { readHolidays } from '../../src/shared/holidays.js';
import { readMoment } from '../../src/shared/dates.js';
import { readTimestamp } from '../../src/shared/timestamps.js';
import { processorTime } from './processor-time.mjs';

// A Blob as Firefox has it: a file from disk and every part of it keep their size, and give what stands on the disk now, a whole
// file also what was added to it.
// With `byDate` a reading of a file that was written again fails when it begins, as in Chromium and Safari.
function browser(byDate) {
  const log = { read: 0 };
  class Blob {
    #parts;
    constructor(parts = []) {
      this.#parts = parts.map(part => part instanceof Blob ? { source: part } : part.disk ? { disk: part.disk, from: 0, to: part.disk.bytes.length, version: part.disk.version, isWhole: true } : { disk: { bytes: new Uint8Array(typeof part === 'string' ? new TextEncoder().encode(part) : part) } });
      for (const part of this.#parts) if (!part.source && part.to === undefined) Object.assign(part, { from: 0, to: part.disk.bytes.length });
      this.#parts = this.#parts.flatMap(part => part.source ? part.source.#parts : [part]);
    }
    get size() { return this.#parts.reduce((sum, { from, to }) => sum + to - from, 0); }
    slice(from = 0, to = this.size) {
      const part = new Blob();
      let at = 0;
      for (const piece of this.#parts) {
        const length = piece.to - piece.from, start = Math.max(0, from - at), end = Math.min(length, to - at);
        if (end > start) part.#parts.push({ ...piece, from: piece.from + start, to: piece.from + end, isWhole: false });
        at += length;
      }
      return part;
    }
    async arrayBuffer() {
      const chunks = [];
      for (const { disk, from, to: end, version, isWhole } of this.#parts) {
        const to = isWhole ? disk.bytes.length : end;
        if (byDate && version !== disk.version) throw new DOMException('changed', 'NotReadableError');
        // Half of it is read, then other programs may write.
        const middle = (from + to) >> 1;
        chunks.push(disk.bytes.slice(from, middle));
        await disk.between?.();
        chunks.push(disk.bytes.slice(middle, to));
      }
      const bytes = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
      log.read += bytes.length;
      chunks.reduce((at, chunk) => (bytes.set(chunk, at), at + chunk.length), 0);
      return bytes.buffer;
    }
    async text() { return new TextDecoder().decode(await this.arrayBuffer()); }
    stream() { return new Response('').body; }
  }
  class File extends Blob { constructor(parts, name) { super(parts); this.name = name; } }
  const scope = { Blob, File, createImageBitmap: async blob => new Uint8Array(await blob.arrayBuffer())[0] };
  const guard = refuseChanged(scope, !byDate), choose = bytes => {
    const disk = { bytes, version: 0 }, file = new File([{ disk }], 'a.bin');
    guard.watch([file]);
    return { file, write(next) { disk.bytes = next; disk.version++; }, disk };
  };
  return { scope, guard, choose, log };
}
const letters = (size, letter = 65) => new Uint8Array(size).fill(letter);
const refused = { name: 'NotReadableError', message: /changed, moved or deleted. Choose it again\.$/ };
const settle = () => new Promise(resolve => { setTimeout(resolve, 20); });

for (const byDate of [false, true]) test(`a chosen file that was written again is refused in every way of reading, where the browser ${byDate ? 'compares the dates' : 'compares nothing'}`, async () => {
  for (const size of [10, 200000, 20 << 20]) for (const next of [letters(size, 66), letters(size + 5), letters(size >> 1)]) {
    // Of a large file that only grew, the places that are compared stay as they were, and so does what is read.
    if (size > 16 << 20 && next.length > size && !byDate) continue;
    const { scope, choose, guard } = browser(byDate), { file, write } = choose(letters(size));
    await settle();
    const before = file.slice(1, 9);
    assert.equal(await before.text(), 'AAAAAAAA');
    write(next);
    const ways = [() => file.arrayBuffer(), () => file.text(), () => new scope.Blob(['x', file, 'y']).arrayBuffer(), () => new scope.File([file], 'b').text(), () => scope.createImageBitmap(file), () => new Response(file.stream()).arrayBuffer()];
    for (const read of ways) await assert.rejects(read, error => error.name === refused.name && refused.message.test(error.message), `${size} ${next.length} ${read}`);
    assert.equal(await guard.hasChanged(file), true);
  }
});

for (const byDate of [false, true]) test(`a file that is written while it is read is refused, where the browser ${byDate ? 'compares the dates' : 'compares nothing'}`, async () => {
  const size = 20 << 20, { choose } = browser(byDate), { file, write, disk } = choose(letters(size));
  await settle();
  disk.between = () => { disk.between = undefined; write(letters(size, 66)); };
  await assert.rejects(file.arrayBuffer(), refused);
});

test('a file that stays as it is is read exactly, and a large one costs little', async () => {
  const size = 20 << 20, bytes = new Uint8Array(size).map((_, i) => i * 31 + (i >> 8)), { scope, choose, guard, log } = browser(false), { file } = choose(bytes);
  await settle();
  assert.equal(await guard.hasChanged(file), false);
  assert.ok(log.read < 1 << 20, `${log.read} bytes were read`);
  for (const [from, to] of [[0, 1], [5, 70000], [size - 3, size], [1 << 24, (1 << 24) + 321]]) assert.deepEqual(new Uint8Array(await file.slice(from, to).arrayBuffer()), bytes.slice(from, to));
  assert.deepEqual(new Uint8Array(await new scope.Blob([new Uint8Array([1, 2]), file.slice(7, 9)]).arrayBuffer()), Uint8Array.of(1, 2, bytes[7], bytes[8]));
  assert.ok(Buffer.from(await file.arrayBuffer()).equals(Buffer.from(bytes)));
  assert.equal(guard.isWatched(file), true);
  assert.equal(guard.isWatched(new scope.Blob(['x'])), false);
});

test('what a file was like can be stored with it, and tells whether the stored one has other content', async () => {
  for (const size of [10, 200000, 20 << 20]) {
    const { scope, choose, guard } = browser(false), { file, write } = choose(letters(size)), early = guard.describe(file);
    await settle();
    const seen = structuredClone(guard.describe(file)), stored = (length, letter) => new scope.Blob([letters(length, letter)]);
    assert.equal(await guard.fits(stored(size), seen), true);
    for (const other of [stored(size, 66), stored(size + 1), stored(7)]) assert.equal(await guard.fits(other, seen), false);
    // Before the fingerprint is ready, only the size is known.
    assert.deepEqual([await guard.fits(stored(size), early), await guard.fits(stored(7), early)], [true, false]);
    write(letters(size, 66));
    assert.equal(await guard.hasChanged(file), true);
    assert.equal(await guard.fits(stored(size), guard.describe(file)), false);
  }
  const { choose, guard } = browser(true);
  assert.equal(guard.describe(choose(letters(10)).file), undefined);
});

const ranges = {
  ru: ['с 2026-12-24 по 2026-12-28', 'с понедельника 2026-12-21 по пятницу 2026-12-25', 'с пн 2026-12-21 по пт 2026-12-25', '2026-12-21 пн - 2026-12-25 пт', 'пн 2026-12-21 - пт 2026-12-25', 'отпуск с 2026-12-24', 'со среды 2026-12-23 до субботы 2026-12-26', '2026-12-24 вплоть до 2026-12-28', 'по 2026-12-28 включительно', 'начиная с 2026-12-24', 'между 2026-12-24 и 2026-12-28', '2026-12-24 выходные до понедельника', '2026-12-24 по 28', 'от 2026-12-24 до 2026-12-28', 'начало 2026-12-24 конец 2026-12-28'],
  uk: ['з 2026-12-24 по 2026-12-28', 'із 2026-12-24 до 2026-12-28', 'з понеділка 2026-12-21 по п\u02bcятницю 2026-12-25', 'з пн 2026-12-21 по пт 2026-12-25', 'пн 2026-12-21 - нд 2026-12-27', "2026-12-21 по п'ятницю 2026-12-25", 'відпустка з 2026-12-24', 'починаючи з 2026-12-24', 'між 2026-12-24 та 2026-12-28', '2026-12-24 аж до 2026-12-28', 'по 2026-12-28 включно', '2026-12-24 вихідні до понеділка', 'від 2026-12-24 до 2026-12-28'],
  hu: ['2026-12-24-től 2026-12-28-ig', '2026-12-24-étől 2026-12-28-áig', '2026-12-28-ig', '2026-12-24-től', '2026-12-24 és 2026-12-28 között', '2026-12-24 és 2026-12-28 közt', 'hétfő 2026-12-21 - péntek 2026-12-25', 'h 2026-12-21 - p 2026-12-25', '2026-12-21 hétfőtől 2026-12-25 péntekig', '2026-12-24 óta', '2026-12-28-cal bezárólag', '2026-12-24 szabadság 2026-12-28-ig'],
  ro: ['de la 2026-12-24 până la 2026-12-28', 'din 2026-12-24 până în 2026-12-28', 'până în 2026-12-28', 'până pe 2026-12-28', 'pînă la 2026-12-28', '2026-12-24 până la data de 2026-12-28', 'concediu de la 2026-12-24', 'începând cu 2026-12-24', 'începând din 2026-12-24', 'între 2026-12-24 și 2026-12-28', 'de luni 2026-12-21 până vineri 2026-12-25', 'lun. 2026-12-21 - vin. 2026-12-25', 'Lu 2026-12-21 - Vi 2026-12-25', '2026-12-24 la 2026-12-28', '2026-12-24 liber până luni'],
  tr: ["2026-12-24'ten 2026-12-28'e kadar", "2026-12-24'den itibaren", '2026-12-24 ile 2026-12-28 arası', '2026-12-24 ve 2026-12-28 arasında', '2026-12-24 tarihinden 2026-12-28 tarihine kadar', "2026-12-28'e kadar", "2026-12-28\u2019ye dek", '2026-12-28 tarihine değin', 'Pazartesi 2026-12-21 - Cuma 2026-12-25', 'Pzt 2026-12-21 - Cum 2026-12-25', "2026-12-21 Pazartesi'den 2026-12-25 Cuma'ya kadar", '2026-12-21 Salı gününden 2026-12-25 Cuma gününe kadar', '2026-12-24 tatil 2026-12-28 tarihine kadar'],
  da: ['fra 2026-12-24 til 2026-12-28', 'fra og med 2026-12-24', 'f.o.m. 2026-12-24 t.o.m. 2026-12-28', 'fra den 2026-12-24', 'ferie fra 2026-12-24', 'indtil 2026-12-28', 'mellem 2026-12-24 og 2026-12-28', 'man. 2026-12-21 - fre. 2026-12-25', 'tirs. 2026-12-22 - tors. 2026-12-24', '2026-12-24 frem til 2026-12-28', 'fom 2026-12-24', '2026-12-24 fri til mandag', 'siden 2026-12-24', 'til og med d. 2026-12-28'],
  nb: ['fra 2026-12-24 til 2026-12-28', 'f.o.m. 2026-12-24', 'inntil 2026-12-28', 'mellom 2026-12-24 og 2026-12-28', 'ma. 2026-12-21 - fr. 2026-12-25', 'ti 2026-12-22 – to 2026-12-24', 'tir. 2026-12-22 - lør. 2026-12-26', 'fram til 2026-12-28', 'frå 2026-12-24', 'måndag 2026-12-21 - laurdag 2026-12-26', 'sidan 2026-12-24'],
  sv: ['från 2026-12-24 till 2026-12-28', 'från och med 2026-12-24', 'fr.o.m. 2026-12-24 t.o.m. 2026-12-28', 'fr o m 2026-12-24', '2026-12-24 t o m 2026-12-28', 'fom 2026-12-24', 'mellan 2026-12-24 och 2026-12-28', 'mån 2026-12-21 - fre 2026-12-25', 'tis 2026-12-22 - lör 2026-12-26', 'ledig från 2026-12-24', 'sedan 2026-12-24', '2026-12-24 ledigt till måndag'],
  fi: ['2026-12-24 alkaen', '2026-12-28 asti', '2026-12-28 saakka', '2026-12-24 lähtien', '2026-12-24 ja 2026-12-28 välillä', '2026-12-24 ja 2026-12-28 välisenä aikana', 'ma 2026-12-21 - pe 2026-12-25', 'to 2026-12-24 - su 2026-12-27', 'maanantai 2026-12-21 - perjantai 2026-12-25', '2026-12-21 maanantaista 2026-12-25 perjantaihin', '2026-12-24:stä 2026-12-28:aan', '2026-12-24 loma 2026-12-28 asti'],
  is: ['frá 2026-12-24 til 2026-12-28', 'milli 2026-12-24 og 2026-12-28', 'frá og með 2026-12-24', 'mán. 2026-12-21 - fös. 2026-12-25'],
  nl: ['ma 2026-12-21 - vr 2026-12-25'], pl: ['pon. 2026-12-21 - pt. 2026-12-25'],
};
const lists = {
  ru: ['2026-12-31 и 2027-01-01', '2026-12-31 выходной, 2027-01-01 Новый год', '2026-03-08 Международный женский день 2026-05-09 День Победы', '2026-12-25 пт 2026-12-28 пн', '2026-12-24 по случаю Рождества', '2026-05-01 Праздник Весны и Труда, 2026-06-12 День России'],
  uk: ['2026-12-25 Різдво та 2027-01-01 Новий рік', '2026-08-24 День Незалежності 2026-10-01 День захисників', '2026-12-25 вихідний; 2026-12-28 вихідний'],
  hu: ['2026-12-24 és 2026-12-25', '2026-08-20 Szent István 2026-10-23 nemzeti ünnep', '2026-12-24-én 2026-12-25-én', '2026-12-24. csütörtök, 2026-12-25. péntek', '2026-05-01 IG Metall, 2026-12-25'],
  ro: ['2026-12-25 și 2026-12-26', '2026-12-01 Ziua Națională 2026-12-25 Crăciunul', 'Crăciunul din 2026-12-25, a doua zi 2026-12-26', '2026-12-25 vineri, 2026-12-26 sâmbătă'],
  tr: ['2026-10-29 Cumhuriyet Bayramı 2027-01-01 Yılbaşı', '2026-04-23 ve 2026-05-19', '2026-10-29 Per, 2026-08-30 Paz', '2026-12-31 yarım gün, 2027-01-01 resmî tatil'],
  da: ['2026-12-24 og 2026-12-25', '2026-06-05 Grundlovsdag 2026-12-25 1. juledag', '2026-12-24 den 2026-12-25', '2026-12-24 juleaften, 2026-12-31 nytårsaften', '2026-12-24 fri, 2026-12-31 fri'],
  nb: ['2026-05-17 Grunnlovsdag 2026-12-25 Første juledag', '2026-05-01 og 2026-05-17', '2026-12-24 to., 2026-12-25 fr.'],
  sv: ['2026-06-06 nationaldagen 2026-12-25 juldagen', '2026-12-24 och 2026-12-25', '2026-12-24 tors, 2026-12-25 fre', '2026-01-06 trettondedag jul 2026-06-20 midsommardagen'],
  fi: ['2026-12-06 itsenäisyyspäivä 2026-12-25 joulupäivä', '2026-12-24 ja 2026-12-25', '2026-12-24 to, 2026-12-25 pe', '2026-05-01 vappu 2026-12-24 jouluaatto'],
  is: ['2026-06-17 Þjóðhátíðardagurinn 2026-12-25 jóladagur'],
};

test('ranges of holidays are refused in the words of speakers of more languages', () => {
  for (const [language, list] of Object.entries(ranges)) for (const text of list) assert.throws(() => readHolidays(text), /^Error: Holiday dates, line 1: (?:write each day of a range as a date of its own|".*" is not a date such as 2026-12-25)\.$/, `${language}: ${text}`);
});

test('single days beside words of these languages are read as days', () => {
  for (const [language, list] of Object.entries(lists)) for (const text of list) {
    const { times, note } = readHolidays(text);
    assert.deepEqual(times, text.match(/\d{4}-\d\d-\d\d/g).map(Date.parse), `${language}: ${text}`);
    if (!text.includes('1. juledag')) assert.equal(note, undefined, `${language}: ${text}`);
  }
  // A day moved from a Saturday
  assert.equal(readHolidays('2026-12-24 перенос с субботы, 2026-12-28 перенос с субботы').times.length, 2);
  assert.equal(readHolidays('Asti Palio 2026-09-06, 2026-12-25').times.length, 2);
});

test('a second day without its year is no name, also in these languages', () => {
  for (const text of ['2026-12-24 и 28 декабря', '2026-12-24, 28 дек.', '2026-12-24 та 28 грудня', '2026-12-24, 28 лист.', '2026-12-24, 28-го', '2026-12-24 és december 28', '2026-12-24, 28 ara.', '2026-12-24, 28 aralık', '2026-12-24 și 28 decembrie', '2026-12-24, 28. joulukuuta', '2026-12-24, 28. des.', '2026-12-24 och 28:e']) assert.throws(() => readHolidays(text), /is not a date such as 2026-12-25\./, text);
});

test('long lines with words of these languages are read in a time that grows with their length', () => {
  for (const words of ['праздник ', 'с ', 'kada ']) {
    const start = processorTime();
    try { readHolidays(`2026-12-24 ${words.repeat(40000)}x 2026-12-28 y`); } catch { /* a range */ }
    assert.ok(processorTime() - start < 3000, words);
  }
});

test('dates with the weekdays of the Nordic languages are read, and words such as "to" are no Thursday', () => {
  for (const language of ['da', 'nb', 'nn', 'sv', 'de']) for (const weekday of ['long', 'short']) for (let day = 1; day < 8; day++) {
    const text = new Intl.DateTimeFormat(language, { weekday, day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(2024, 7, day));
    assert.equal(readMoment(text)?.iso, `2024-08-0${day}`, text);
  }
  assert.equal(readMoment('den 5. august 2024')?.iso, '2024-08-05');
  for (const text of ['on 5 May 2024', 'to 5 Sep 2024', 'la 5 mars 2024']) assert.equal(readMoment(text), null, text);
});

test('a weekday in brackets behind a date is read in every language of the holidays', () => {
  for (const language of ['da', 'nb', 'nn', 'sv', 'fi', 'is', 'cs', 'hu', 'ro', 'tr', 'ru', 'uk']) for (const weekday of ['long', 'short']) for (let day = 1; day < 8; day++) {
    const text = `2024-08-0${day} (${new Intl.DateTimeFormat(language, { weekday, timeZone: 'UTC' }).format(Date.UTC(2024, 7, day))})`;
    assert.equal(+readTimestamp(text).date, Date.UTC(2024, 7, day), text);
  }
  assert.equal(+readTimestamp("2024-08-02 (п'ятниця)").date, Date.UTC(2024, 7, 2));
});
