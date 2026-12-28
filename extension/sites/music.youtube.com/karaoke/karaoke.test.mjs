// The karaoke mod on a fake Lyrics tab: the clock is ours, LRCLIB answers with made-up songs.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { stand } from '#tests/stand.mjs';
import { EXTENSION } from '#tools/browser.mjs';
import { lyricsfile } from './fixtures.mjs';

const SONG = ['Red boat on the river', 'Slow wind in the sail', 'Count the stars with me', 'Morning comes again', 'Sing it to the shore'];
const SITE_TEXT = `${SONG[0]}\n${SONG[1]}, hey\n\n${SONG.slice(2).join('\n')}`;

const page = (title) => `<!doctype html><body style="font-family: sans-serif">
<ytmusic-player><video></video></ytmusic-player><div id="movie_player"></div>
<ytmusic-tab-renderer page-type="MUSIC_PAGE_TYPE_TRACK_LYRICS" style="display: block; width: 420px; height: 300px; overflow-y: scroll">
<ytmusic-section-list-renderer style="display: block"><ytmusic-description-shelf-renderer><p class="description"></p></ytmusic-description-shelf-renderer></ytmusic-section-list-renderer>
</ytmusic-tab-renderer>
<script>
  document.querySelector('.description').textContent = ${JSON.stringify(SITE_TEXT)};
  let now = 0;
  window.setTime = (time) => (now = time);
  Object.defineProperties(document.querySelector('video'), { duration: { value: 30 }, currentTime: { get: () => now } });
  document.querySelector('#movie_player').seekTo = setTime;
  navigator.mediaSession.metadata = new MediaMetadata({ title: '${title}', artist: 'Test Band' });
</script>`;

let s;
before(async () => {
  const mods = JSON.parse(await readFile(`${EXTENSION}/sites/mods.json`, 'utf8'));
  s = await stand({ files: { 'sites/mods.json': JSON.stringify(mods.filter((one) => one.mod === 'karaoke')) } });
  await s.context.route(/music\.youtube\.com/, (route) =>
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: page(new URL(route.request().url()).searchParams.get('song')) }),
  );
  await s.context.route(/lrclib\.net/, (route) => {
    const song = new URL(route.request().url()).searchParams.get('track_name');
    const record = { id: 1, trackName: song, artistName: 'Test Band', duration: 30, lyricsfile: lyricsfile(SONG, song === 'Indented' ? '  ' : '') };
    return route.fulfill({ json: song ? [record] : [], headers: { 'access-control-allow-origin': '*' } });
  });
});
after(() => s?.close());

async function open(song) {
  const tab = await s.context.newPage();
  await tab.goto(`https://music.youtube.com/watch?song=${song}`);
  await tab.waitForSelector('.karaoke-line', { timeout: 8000 });
  return tab;
}
const sung = (tab, text) =>
  tab.waitForFunction(
    (wanted) => {
      const line = document.querySelector('.karaoke-line.on');
      return line?.textContent === wanted && new DOMMatrix(getComputedStyle(line).transform).a > 1.4;
    },
    text,
    { timeout: 5000 },
  );

for (const song of ['Plain', 'Indented']) {
  test(`the lines stay whole and keep the verses of the site: ${song} list`, async () => {
    const tab = await open(song);
    assert.deepEqual(await tab.locator('.karaoke-line').allTextContents(), SONG);
    assert.deepEqual(await tab.locator('.karaoke-line.verse').allTextContents(), [SONG[2]]);
    assert.equal(await tab.locator('.karaoke-line').first().locator('.karaoke-word').count(), 5);
    await tab.close();
  });
}

test('the sung line grows, its neighbours make room, and a click seeks', async () => {
  const tab = await open('Plain');
  await tab.evaluate(() => setTime(5.5));
  await sung(tab, SONG[1]);
  const lines = await tab.evaluate(() =>
    [...document.querySelectorAll('.karaoke-line')].map((line) => {
      const { top, bottom } = line.getBoundingClientRect();
      return { top, bottom, bold: Number(getComputedStyle(line).fontWeight) > 500 };
    }),
  );
  assert.deepEqual(lines.map((line) => line.bold), [false, true, false, false, false]);
  for (let i = 1; i < lines.length; i++) assert.ok(lines[i].top > lines[i - 1].bottom - 1, `line ${i} runs into the one above`);

  await tab.locator('.karaoke-line').nth(3).click();
  await sung(tab, SONG[3]);
  await tab.close();
});
