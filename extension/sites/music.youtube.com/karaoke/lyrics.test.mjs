import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadPart } from '#tests/part.mjs';
import { lyricsfile } from './fixtures.mjs';

const SONG = ['Red boat on the river', 'Slow wind in the sail', 'Count the stars with me', 'Morning comes again', 'Sing it to the shore'];
const META = { title: 'Red Boat', artist: 'Test Band' };
const record = (more) => ({ id: 1, trackName: 'Red Boat', artistName: 'Test Band', duration: 30, lyricsfile: lyricsfile(SONG), ...more });

const asked = [];
function lyrics(records) {
  const fetch = async (url) => {
    asked.push(new URL(url).searchParams);
    return { ok: true, json: async () => records };
  };
  return loadPart(new URL('./lyrics.js', import.meta.url), { fetch });
}
const find = (records, meta = META) => lyrics(records).findLyrics(meta, 30);
const texts = (found) => found.lines.map((line) => line.text);

test('both layouts of the file give the same lines and words', async () => {
  const plain = await find([record()]);
  const indented = await find([record({ lyricsfile: lyricsfile(SONG, '  ') })]);
  assert.deepEqual(texts(plain), SONG);
  assert.deepEqual(indented, plain);
  assert.deepEqual(plain.lines[0].words[1], { text: 'boat', start: 1.5, end: 1.9 });
});

test('the title is cleaned from what is not the name of the song', async () => {
  for (const [title, artist] of [
    ['Red Boat - Remastered 2009', 'Test Band'],
    ['Red Boat (Official Video)', 'Test Band'],
    ['Test Band - Red Boat [Lyrics]', 'Test Band'],
    ['Test Band - Red Boat', 'Some Channel'],
  ]) {
    assert.deepEqual(texts(await find([record()], { title, artist })), SONG, title);
    assert.equal(asked.at(-2).get('track_name'), 'Red Boat', title);
  }
});

test('records that agree win over one that is off, and another song is not taken', async () => {
  const shifted = lyricsfile(SONG).replace(/_ms: (\d+)/g, (_, ms) => `_ms: ${Number(ms) + 7000}`);
  const found = await find([record({ id: 1, lyricsfile: shifted }), record({ id: 2 }), record({ id: 3 })]);
  assert.equal(found.lines[0].start, 1);
  assert.equal(await find([record({ artistName: 'Somebody Else' })]), null);
});

test('the timing of another version is marked with its length', async () => {
  assert.equal((await find([record()])).otherVersion, null);
  assert.equal((await find([record({ duration: 40 })])).otherVersion, 40);
  assert.equal(await find([record({ duration: 90 })]), null);
});

test('an empty line ends the one before it', async () => {
  const file = "lines:\n- text: 'a b'\n  start_ms: 1000\n- text: ''\n  start_ms: 4000\n- text: 'c'\n  start_ms: 20000\n- text: 'd'\n  start_ms: 21000\n- text: 'e'\n  start_ms: 22000\n";
  const { lines } = await find([record({ lyricsfile: file })]);
  assert.deepEqual(lines.map(({ text, end }) => [text, end]), [['a b', 4], ['c', 21], ['d', 22], ['e', 27]]);
});

test('verses are found although the site writes the lines a little differently', () => {
  const { verseStarts } = lyrics([]);
  const site = `${SONG[0]}, hey\n${SONG[1]}\n\nCount all the stars with me\n${SONG[3]}\n\n${SONG[4]}`;
  assert.deepEqual(verseStarts(SONG.map((text) => ({ text })), site), [false, false, true, false, true]);
  assert.deepEqual(verseStarts([{ text: SONG[0] }], ''), [false]);
});
