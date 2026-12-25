// When the pictures of a video begin, read from the lists in the file, for Video Studio.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inflateRawSync } from 'node:zlib';
import { reportEveryNumber } from '../../src/shared/number-fields.js';
import { pictureAt, pictureTimes } from '../../src/shared/picture-times.js';

// Files from FFmpeg with pictures of 32 × 32, compressed, the pictures of the MP4 files blanked out. The times are those that
// ffprobe gives for the packets that are shown.
const FILES = [
  ['pictures that are stored in another order', [0, 0.04, 0.08, 0.12, 0.16, 0.2, 0.24, 0.28, 0.32, 0.36],
    '7VdBaxNBFH6z3dSijcSaUpWAK0TwUGtbSw9SMIKHCoIHaUFRcJPZpKG72WVnsqAHWcSDHopHf4B46E0E/4FHe6seBMGLF8GDVy/1zeysmW7b0F48zSMvM/Nm3nsz731fIABQa/PHUZeFAYAFYkSdD6KFOQAYa8eeB1B+HlCXgxEjRowYMWLEiBEjRowY+Q8yeisIwwQn' +
    'fpCs0d175xsA4ykQEJ+BkEKIwroxPOEIfqZ47K7j/AFflzlH9kbDvDA8z755HaUAdY9yhmPN8xkfeIi4lvK1XgW06wqPgBbfPo9ahZWPcnF5jfpxvpN0qaefXMV1uOz2qO+JM9a1oNtrC+8kkEH1a9ZptlejsdfWnjHej30nm5M/jDd9nP9knFHtzFf885wcUArxaAeW' +
    'cVzOT0zcdpPW4tWZuZm52XkniLzOwm6PMzs7+P3IY5TJvqRpegcD2zjecE5JUxlrurVUQssVjPjuN3592DydpSfO2PbGGGwR265WruP6vZ5wFH0I1hkqkcsidWOh1SaPs3ao6OImjMtW5S87Llsk7Sy3W2qvJN7YGpw/ltkt5Tuanz3MegHjtwawlPEtbcxttmZfQp8n' +
    'WhXxrvZrHO+jnszU3hDvRp1Abau5KKjDeCtUfhiTnMX7fMfmrwCUn2GKh0NoYe1DC0KOTschtLCVL/l8MC3ET0Il3Y8WLOz39JN3cU0HtCCpokWFBbuCHoYSNxUlnhYo0UNKuHueTWTB5VVRFnWAX8Q6CoBPNSbl5uy2UAHw0uSL1R/wD7YDmKozWfu4Dkc7Q4bMLNpS' +
    '0+BECnqpABsB41+oX1A/ob5VtroGEbGeRoggxE68xIJ8Q5i8Qds51omoCBqHvp9DU5K5xpodQbZ8JyeMGN0+5aJW9wKP5zW7oDcQmx67UeTrTZzuZiipb/IwlE1ypbMsNvK9nfP9Lw=='],
  ['written while it was recorded', [0.04, 0.168, 0.208, 0.248, 0.288, 0.328, 0.368, 0.408, 0.448, 0.488],
    '7Vi9axRBFH+z2TsOc8glXtAi4Aqxiia5GA4E0dgdIliIAT8KN9ndy5Gd22VnsqiFXJkmXcC/wCKdiNY2Vmq6IGJvI6SwFSG+mdn1Zi97hwEbw77b2Tdv5r2ZN/N+7JsbALA8/jTssIACGCA4liaWRRouNQBK4zQIYgDwabzuQIZ+Kkbk0yeS1RqUl2EkGfjM88jewPoj' +
    'viHnHBsx+vHmtZIC5CN1OraQqDO4rkX5vvdessvrjh+lPXHHcXXNFZSDlt11fFfokJh2uh5W6jGVg+ouzDiqb9qJXE9zsboZ+VayjU3GV32sf2ecOZrOVwxGPHQDLPy1kLdSjcnbdrzWvDLXmGssLFo0dNtLWYtzh4f4fuwyhwlxrNfr3cGBTeQ3rQmpsndNlBK2zOOI' +
    'r37g6+3uGTU9sSr72xXYI6ZZr91A+bU+YRltCIYRaqHNwsRjUeqrPOKgjS50GOdM8wxltqbJdZSfDawXddYCLc7vRsDFyAMKOTZMycPhcDm/PAwuLNjs6pp3UXY0uJQTuNQYzQz6F1CBDwlUng9ApYtQsY8siUCt7yo09cBfxD0SgT+7PCU7F/ZFEYEvTW2tfIM/4dTC' +
    'p3T+TfigRWP3idhaHkkOGmQyMNf6jZx+e9PhYuX3qcvTHbighwNDGNlh6OtGlzo+E4ua2eVBILfclsZycES1l6IaxV/4KZThot66vuVbiD/RPsNV+9W+c6VZgHIbwHyhQAd17jl8wPMWjwROxktYN9HUVKBVdmqtsuUBtqX10xq8kzri/6gfRt8PU1QOkoY8P6aVHwZR' +
    'dmXxITjA8hnrXyhuDBRUUEEFFVTQiSBSzcnpxuicXj1UKuZ2fk6vtvs5/ZTI6Zi0SV3lXXNb5XB1HEOaTLg30D6RcH94Thd+yJz+KT+nV+T5RvkxRtS5uHwrtUn4Syw9cUDAvjdFji+ooIIKKug/oR3qReL/+nWOnGSvPYzsFVBpliQJGybbaQpVTbq1kX9zpFlXIGuN' +
    'Z4covdDY+Q0='],
  ['the same with pictures that begin before they are decoded', [0.04, 0.08, 0.12, 0.16, 0.2, 0.24, 0.28, 0.32, 0.36, 0.4],
    '7Vi9axRBFH+z90HQIJd4QYuAK8QqMV+GQ0E0docIFmJATeEmu2uO7Nwuu3NLtJAr01wXyF9gkU5EaxsrNV0QsbcRgwhWFp5vPtabW/diAjbKvru3b97MezNv5v24N7cAYLrsYdCI/BqAAVwiU+R5GizMAZSOU9+PAcCj8ZoNffRdCiK+PSL9Vml9EQ4kA78zLLTWsb3M' +
    '1sWahQNmP9q6pmIgb6jdsLhG7fS+5sXz9ishzq/ZXpiMxA3b0S2XUPfrVtP2HG5DYtpoutioxlRMqocwYcuxcTt0XC3E4VbomeoYaxFb8bD9KWKRrdl8wGTEAw/AxE8dZT2xGL1hxau1C9Nz03Oz8yYNnAcL/R6nu1183nciO+Jqod1u38SJiyivmSPCZPcy5xL2zOCM' +
    'T7/i48XOSbk8MYf2OkOwS4rFauUq6s/0BcvoQzCNUAmsKFARc66usJCBNju3iRiLtMhQj1Y1vYr6o9R+0WbV1/L88gC4GFlAIUeGKbk3GC5nFgfBJfJbTd3yFuq2Bpeygkslon2THgIq8FpB5XEKKk2EivXblghUeqFCTU/8OTwjnvhTi2NicHaPM098aWxz6SP8SqeW' +
    'Pmnzd9IHdRo7G/xoWSgkaJDpg7k2bmSMWy2b8Z3foQ5LTuCsng5MYWgFgac7TTW8iG9qYof5vjhySziLyRHVboJqVD/jT6FIF3XX9CPfQPzx/gkm+y/1gitNyliL2xJ0UGWuzVKRX2Rhq0ngWIkbIn+ToC1uq/G7shtOdLs/dLmcsa7RW1f47KuOrHXH5boGkX5lLveR' +
    '32H7PcWDgJxyyimnnHL6L4gMZ9RwXiI3B9fw4S+qhneya/iQuMRoNbyMrlVVwzuqDldUzR5V0k31jyjpDa7pPA7h8za7pos4pmQcBSLvweXriY+ST5Db/IKAY8/zGp9TTjnllNM/QlvUDfn/8ysMJel/zZF611OaJCQp4ZCUUNmlext/9C6mvPHuECYvMLZ+Ag=='],
  ['a part from the middle of a picture on', [0, 0.04, 0.08],
    '7VW9TsMwEL6UEDp04KcDQ4cgdSw/LYgJ8bN1QGICCYkBUzsQEZMoNpFgygv0DXgBkJAQEm+AxMTGxCOw8QTl7CSqW34k9pxyvjv77rvz+aQAQMOTV5EvQg5QASWROzxaawNA1YsZA5jc5JRIKKmkkkoq6V80ccPDMEEl4MkZHT3rIE+lYIH6hmSNQYzZ238nrOD3ImNy' +
    'jvqRPNc5J76jYV74O8+Ped2cAZqMSoGywQIhhxEK10mz2MoWpz5REZz+dPca7D9rY/GMBnFxkviUmZ4HaIddckEDpnysD+5feKjUE65BzTKbNDtr0Jh5xjVql3HgZrp1J+RJgPqHkIIaPu/420t+aYW6tAtdlN3CY3aXJL311aX2Unul4/KIna6NRswPBrgeM0GFHoQ0' +
    'TfcQ2Ea5485ol9cNgPvHSdxZRsSHT1yebuey9JZbfetX4dWy7fr0FtqPZkIHYyx8apiOiIjyihXXT2ScP0eGrioRUj9VcTNHTwn6YgfMfcUrvaGvne05+VgVfiN2AzF6YxhOLlt4dm10BPftvqoZeRbZy/WZrJZeaOC0kMkllWp8DjnTUtGCOSo4XjGJosBse8vP5rF5' +
    'K8NQjwLRwfpJsYVe0cIv'],
  ['from the 10th second on', [10, 10.04, 10.08, 10.12, 10.16, 10.2, 10.24, 10.28, 10.32, 10.36],
    '7VfNaxNBFH+z3cRYrcSa4gcFV4yQQ61NDD1IwQoechA8SAuKBzeZTRu6m112JgE9SJAe9FA8+geoh95E8D/o0d6qB0Hw4kXw4LUXfTOz20zSNrQXT/NjX+brfcy8936HAMB0kz+NWiwMACwQI0oliKplAMg1Y88DmFgPqMvBwMDAwMDAwMDAwMDA4D8g6wZh2MWJH3RX' +
    '6eDZLsB4CYDIrw8y5GJovTg64Bh+V3nsruH8MV+TMcf2eRNxYXScA+M6iQDMeZQzHEuez9L/mBac3IK/CGVL5ZaaW68D2nKFdUCH81BBKcDSllxcX6V+nJ50W9TTNZdxHdbcNvU9oWPdClrtprDuBtKpfuUiVWfTNPaa2pNOd2LfUXOyy3jdx/kvxhnVdL7hH+nuIWkR' +
    'CXCghmMt1Zi853Yb8zdny7PluYoTRN5KddDiAqYE4InHKJM16vV699GxjeMd56xU2V4QksGdG+jxwx/8+bR5ToUnTm5nIwfbxLYL+du4/qgHzKINwTxDPnJZlNxYSKHO46Q0yru4CeOybOnLxmWJ5D5je2VUZxnxxkZf/4TatxLbbKp7lHUV/Tf6LSr9W9qY7tna/gLa' +
    'PNOyiHe13+D4COWMEntDvBtlEqWZzEVCHcYbYWKHPslFvM8PLP4SwMQLDNEaQRHrAIoQcnxqHkKRdxpF1jU/5MvhFLmMrvO9gyjCwk5b13yAa9qnCOklFMmzYMDpUehxN6HH8yF6tJEe7r4UEJl8eVXEvN7s1/DdotnPL06pzOwIEc2emXq5/BP2WlhrWaWjSsn11rRV' +
    'l8jIPfECrbXIkJSGWki09G+UryifUd4ne0WtXcR6BtsF2+3UK0zId2yZt7h3ia1EVDiNQ99P21QSe5rVVwTx0pOUPGJ0O5SLXD0MPJ7m7IpeQCx67EaRrxdxpqU6prjJw1AWyZXGMtnI/WbK/X8='],
  ['the same as MKV', [10, 10.04, 10.08, 10.12, 10.16, 10.2, 10.24, 10.28, 10.32, 10.36],
    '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'],
  ['without any lengths', [0, 0.2, 0.4, 0.6],
    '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'],
];
const read = (data) => new Blob([inflateRawSync(Buffer.from(data, 'base64'))]);
for (const [name, times, data] of FILES) {
  test('rest-40 021 the times of the pictures are those that ffprobe gives: ' + name, async () => {
    const found = await pictureTimes(read(data));
    assert.deepEqual(found.times.map((at) => Math.round(at * 1000) / 1000), times);
    assert.equal(found.isCut, false);
  });
}
test('rest-40 015 the content of a file begins with its sound or its picture and ends with the last of them', async () => {
  const [, , , , mp4, mkv, live] = await Promise.all(FILES.map(([, , data]) => pictureTimes(read(data)))), near = (got, wanted) => assert.ok(Math.abs(got - wanted) < 0.001, got + ' for ' + wanted);
  // The sound starts 128 ms before the first picture.
  near(mp4.begin, 9.872);
  near(mp4.end, 10.4);
  near(mkv.begin, 10);
  near(mkv.end, 10.528);
  near(live.end, 0.8);
});

// ---- MKV by hand
const element = (id, ...content) => { const body = content.flat(); return [...id, 0x40 | (body.length >> 8), body.length & 255, ...body]; };
const number = (value) => [value >> 8, value & 255];
const film = (codec, ...clusters) => element([0x18, 0x53, 0x80, 0x67], element([0x16, 0x54, 0xae, 0x6b], element([0xae], element([0xd7], 1), element([0x83], 1), element([0x86], [...codec].map((letter) => letter.charCodeAt(0))))), ...clusters);
const cluster = (at, ...blocks) => element([0x1f, 0x43, 0xb6, 0x75], element([0xe7], ...number(at)), ...blocks);
const block = (at, first = 0x10) => [0x81, ...number(at & 0xffff), 0, first, 0, 0];
const file = (bytes) => new Blob([Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0x80, ...bytes])]);
test('rest-40 021 pictures that are never shown do not count, and lengths of single pictures do', async () => {
  const blocks = [cluster(1000, element([0xa3], block(0)), element([0xa3], block(-40))), cluster(2000, element([0xa3], block(0, 0)), element([0xa0], element([0xa1], block(500)), element([0x9b], ...number(8000))))];
  assert.deepEqual(await pictureTimes(file(film('V_VP8', ...blocks))), { times: [0.96, 1, 2.5], begin: 0.96, end: 10.5, isCut: false });
  assert.deepEqual((await pictureTimes(file(film('V_VP9', ...blocks)))).times, [0.96, 1, 2, 2.5]);
});
test('rest-40 015 a file that was cut off is known by its lengths, and other files give no times', async () => {
  const whole = film('V_VP9', cluster(0, element([0xa3], block(0)), element([0xa3], block(40))), cluster(1000, element([0xa3], block(0))));
  assert.deepEqual((({ times, isCut }) => [times, isCut])(await pictureTimes(file(whole.slice(0, -12)))), [[0, 0.04], true]);
  // Only the beginning of it is read.
  assert.deepEqual((await pictureTimes(file(whole), whole.length - 20)).times, [0, 0.04]);
  for (const other of [[], [1, 2, 3], [...'RIFF....AVI LIST'].map((letter) => letter.charCodeAt(0)), [0, 0, 0, 3, ...[...'moov'].map((letter) => letter.charCodeAt(0))], [0, 0, 1, 0, ...[...'moov'].map((letter) => letter.charCodeAt(0))]]) assert.equal(await pictureTimes(new Blob([Uint8Array.from(other)])), null);
  assert.equal(await pictureTimes(file([])), null);
});
test('rest-40 021 the picture at a time is the last one that has begun', () => {
  const times = [0, 1 / 60, 2 / 60, 5];
  assert.deepEqual([-1, 0, 0.0166, 0.016667, 0.02, 4.999, 5, 99].map((at) => pictureAt(times, at)), [-1, 0, 0, 1, 1, 2, 3, 3]);
});
test('rest-40 021 the lists of a film of three hours are read in a moment', async () => {
  // 648,000 pictures, 60 per second, in an MP4 with one run of equal lengths.
  const text = (value) => [...value].map((letter) => letter.charCodeAt(0)), long = (value) => [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
  const box = (type, ...content) => { const body = content.flat(); return [...long(body.length + 8), ...text(type), ...body]; };
  const track = box('trak', box('tkhd', long(0), long(0), long(0), long(1)), box('mdia', box('mdhd', long(0), long(0), long(0), long(60)), box('hdlr', long(0), long(0), text('vide')), box('minf', box('stbl', box('stts', long(0), long(1), long(648000), long(1))))));
  const { times, end } = await pictureTimes(new Blob([Uint8Array.from([...box('ftyp', text('isom')), ...box('moov', box('mvhd', long(0), long(0), long(0), long(1000)), track)])]));
  assert.deepEqual([times.length, times.at(-1), end], [648000, 647999 / 60, 10800]);
});

test('a number field tells every value once, also in a browser that sends no change for the value of the last one', async () => {
  // A page with one field. `silent` is Firefox: it compares with the value of its last `change`, not with what the page wrote.
  const page = (silent, type = 'number') => {
    const listeners = {}, field = { type, value: '0' }, told = [];
    const send = (name, more = {}) => (listeners[name] || []).forEach((listener) => listener({ target: field, ...more }));
    field.dispatchEvent = ({ type: name }) => { if (name === 'change') told.push(field.value); send(name); };
    reportEveryNumber({ addEventListener: (name, listener) => (listeners[name] ||= []).push(listener) });
    let last = '0';
    const change = () => { if (field.value === last) return; last = field.value; field.dispatchEvent({ type: 'change' }); };
    return {
      told,
      write: (value) => { field.value = value; if (!silent) last = value; },
      press: (value) => { send('keydown', { key: 'ArrowUp' }); field.value = value; send('input'); change(); send('keyup', { key: 'ArrowUp' }); },
      type: (value) => { send('keydown', { key: '1' }); field.value = value; send('input'); send('keyup', { key: '1' }); },
      enter: () => { send('keydown', { key: 'Enter' }); change(); send('keyup', { key: 'Enter' }); },
      leave: () => { change(); send('focusout'); },
      click: (value) => { send('pointerdown'); if (value) { field.value = value; send('input'); } send('pointerup'); if (value) change(); },
    };
  };
  for (const silent of [true, false]) {
    const one = page(silent);
    for (const value of ['1', '2', '3']) one.press(value);
    one.write('2');
    for (const value of ['3', '4']) one.press(value);
    assert.deepEqual(one.told, ['1', '2', '3', '3', '4']);
    // What is typed is told when it is finished, not letter by letter, and not by a click into the field.
    one.write('0');
    one.type('4');
    one.click();
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(one.told.length, 5);
    one.leave();
    one.write('0');
    one.type('4');
    one.enter();
    one.write('0');
    one.click('4');
    await new Promise((resolve) => setTimeout(resolve, 5));
    one.leave();
    assert.deepEqual(one.told.slice(5), ['4', '4', '4']);
  }
  const words = page(true, 'text');
  words.type('a');
  words.enter();
  words.write('b');
  words.type('a');
  words.leave();
  assert.deepEqual(words.told, ['a']);
});
