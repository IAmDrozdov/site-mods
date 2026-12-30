import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { list, mainFile, marks, mod, openPopup, stand, untilMarks } from './stand.mjs';

let s;
let page;
let other;
before(async () => {
  s = await stand({
    files: { 'sites/mods.json': list('shop.test/menu'), [mainFile('shop.test/menu')]: mod('shop.test/menu', 'one') },
  });
  page = await s.context.newPage();
  await page.goto('https://www.shop.test/');
  other = await s.context.newPage();
  await other.goto('https://notshop.test/');
});
after(() => s?.close());

test('a mod runs on its domain and subdomains, and nowhere else', async () => {
  await untilMarks(page, 'one');
  assert.deepEqual(await marks(other), []);
  assert.equal(await page.locator('h1').evaluate((node) => getComputedStyle(node).color), 'rgb(1, 2, 3)');
});

test('an edited file replaces the running mod without a page reload', async () => {
  await page.evaluate(() => (window.sameDocument = true));
  await s.write(mainFile('shop.test/menu'), mod('shop.test/menu', 'two'));
  await untilMarks(page, 'two');
  assert.equal(await page.evaluate(() => window.sameDocument), true);
  await page.reload();
  await untilMarks(page, 'two');
});

test('a mod stopped while it waits leaves nothing behind', async () => {
  const slow = (text) => mod('shop.test/extra', text).replace('=> {', '=> {\n  await new Promise((r) => setTimeout(r, 4000));').replace('({', 'async ({');
  await s.write(mainFile('shop.test/extra'), slow('late'));
  await s.write('sites/mods.json', list('shop.test/menu', 'shop.test/extra'));
  await page.waitForTimeout(2500);
  await s.write(mainFile('shop.test/extra'), mod('shop.test/extra', 'fresh'));
  await page.waitForTimeout(5000);
  assert.deepEqual((await marks(page)).sort(), ['fresh', 'two']);
});

test('a mod may consist of several files', async () => {
  const entry = { site: 'shop.test', mod: 'parts', title: 'Из частей', files: ['words.js', 'main.js'] };
  const main = mod('shop.test/parts', '').replace('onStop }', 'onStop, part }').replace("textContent = ''", "textContent = part('words').hello");
  await s.write('sites/shop.test/parts/words.js', "definePart('shop.test/parts/words', () => ({ hello: 'from a part' }));");
  await s.write(mainFile('shop.test/parts'), main);
  await s.write('sites/mods.json', JSON.stringify([...JSON.parse(list('shop.test/menu')), entry]));
  await untilMarks(page, 'two', 'from a part');
  await s.write('sites/shop.test/parts/words.js', "definePart('shop.test/parts/words', () => ({ hello: 'edited' }));");
  await untilMarks(page, 'two', 'edited');
  await s.write('sites/mods.json', list('shop.test/menu'));
  await untilMarks(page, 'two');
});

test('the popup lists only mods of this site, and its switch turns a mod off and on', async () => {
  const popup = await openPopup(s.context, s.worker, page);
  await popup.locator('.fold').first().waitFor();
  assert.deepEqual(await popup.locator('.title').allTextContents(), ['Мод shop.test/menu', 'Новое улучшение']);
  await popup.locator('.switch:visible').click();
  await untilMarks(page);
  await page.reload();
  await page.waitForTimeout(500);
  assert.deepEqual(await marks(page), []);
  await popup.locator('.switch:visible').click();
  await untilMarks(page, 'two');
  await popup.close();
});
