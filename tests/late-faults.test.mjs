// Faults that show only later, or only in one of the open tabs.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { errorsOf, list, mainFile, marks, mod, stand, untilErrors, untilMarks } from './stand.mjs';

let s;
let page;
before(async () => {
  s = await stand({
    files: { 'sites/mods.json': list('shop.test/menu'), [mainFile('shop.test/menu')]: mod('shop.test/menu', 'one') },
  });
  page = await s.context.newPage();
  await page.goto('https://www.shop.test/');
  await untilMarks(page, 'one');
});
after(() => s?.close());

test('a mod that waits before it fails is reported too', async () => {
  const failing = mod('shop.test/menu', 'half')
    .replace('({ css', 'async ({ css')
    .replace(/\}\);\n$/, "  await new Promise((r) => setTimeout(r, 2000));\n  throw new Error('no menu here');\n});\n");
  await s.write(mainFile('shop.test/menu'), failing);
  await untilErrors(s, 'shop.test/menu');
  assert.match((await errorsOf(s))['shop.test/menu'], /no menu here/);
  assert.deepEqual(await marks(page), []);
});

test('a page that did not load does not clear the error', async () => {
  await s.write(mainFile('shop.test/menu'), "defineMod('shop.test/menu', () => { oops oops });");
  await page.waitForTimeout(2500);
  await untilErrors(s, 'shop.test/menu');
  const offline = await s.context.newPage();
  await offline.route('**/*', (route) => route.abort());
  await offline.goto('https://shop.test/').catch(() => {});
  await page.waitForTimeout(1500);
  assert.match((await errorsOf(s))['shop.test/menu'], /Ошибка в коде/);
  await offline.close();
});

test('a tab frozen by alert() does not hold up the others', async () => {
  const frozen = await s.context.newPage();
  await frozen.goto('https://shop.test/');
  const dialog = frozen.waitForEvent('dialog');
  frozen.evaluate(() => alert('stop')).catch(() => {});
  const box = await dialog;
  await s.write(mainFile('shop.test/menu'), mod('shop.test/menu', 'two'));
  await untilMarks(page, 'two');
  await s.write('sites/mods.json', '[]');
  await untilMarks(page);
  await box.dismiss();
  await untilMarks(frozen);
  await frozen.close();
});
