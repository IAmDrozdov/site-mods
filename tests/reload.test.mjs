// The extension reloads itself when the files of its worker change on disk.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { afterEach, test } from 'node:test';
import { untilSynced } from '../tools/browser.mjs';
import { errorsOf, list, mainFile, mod, openPopup, stand, untilMarks } from './stand.mjs';

const BACKGROUND = 'core/background.js';
const background = await readFile(new URL(`../extension/${BACKGROUND}`, import.meta.url), 'utf8');
const site = { 'sites/mods.json': list('shop.test/menu'), [mainFile('shop.test/menu')]: mod('shop.test/menu', 'one') };

let s;
afterEach(() => s?.close());

const nextWorker = () => s.context.waitForEvent('serviceworker', { timeout: 15000 });
const openShop = async () => {
  const page = await s.context.newPage();
  await page.goto('https://www.shop.test/');
  return page;
};

test('a changed worker file reloads the extension once, and the mods go on', async () => {
  s = await stand({ files: site });
  const page = await openShop();
  await untilMarks(page, 'one');
  const reloaded = nextWorker();
  await s.write(BACKGROUND, `${background}globalThis.isNew = true;\n`);
  const worker = await reloaded;
  await untilSynced(worker);
  assert.equal(await worker.evaluate(() => globalThis.isNew), true);
  await s.write(mainFile('shop.test/menu'), mod('shop.test/menu', 'two'));
  await untilMarks(page, 'two');

  let again = false;
  s.context.on('serviceworker', () => (again = true));
  await page.waitForTimeout(6000);
  assert.equal(again, false);
});

test('a request on its way to bb is not cut off by a reload', async () => {
  s = await stand({ files: site });
  const page = await openShop();
  const setPhase = (phase) =>
    s.worker.evaluate((value) => chrome.storage.local.set({ 'chat:x.test': { messages: [], phase: value, since: Date.now() } }), phase);
  await setPhase('sending');
  let isReloaded = false;
  const reloaded = nextWorker().then(() => (isReloaded = true));
  await s.write(BACKGROUND, `${background}\n`);
  await page.waitForTimeout(6000);
  assert.equal(isReloaded, false);
  await setPhase(null);
  await reloaded;
});

test('opening the popup replaces a worker that cannot do it itself', async () => {
  const old = `chrome.storage.session.set({ applied: {}, errors: { 'shop.test/menu': 'Нет файла' } });`;
  s = await stand({ files: { ...site, [BACKGROUND]: old } });
  const page = await openShop();
  await s.write(BACKGROUND, background);
  const reloaded = nextWorker();
  await openPopup(s.context, s.worker, page).catch(() => {}); // the reload closes it
  const worker = await reloaded;
  await untilSynced(worker);
  await untilMarks(page, 'one');
  assert.deepEqual(await errorsOf({ worker }), {});
  const popup = await openPopup(s.context, worker, page);
  await popup.locator('.fold').first().waitFor();
  assert.equal(await popup.locator('.error').first().textContent(), '');
});
