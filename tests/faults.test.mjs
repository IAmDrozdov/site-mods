// What the user and the agent see when a mod or the list is broken.
import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { errorsOf, list, mainFile, marks, mod, stand, untilErrors, untilMarks } from './stand.mjs';

let s;
let page;
const readList = async () => JSON.parse(await readFile(join(s.folder, 'extension/sites/mods.json'), 'utf8'));

before(async () => {
  s = await stand({
    files: {
      'sites/mods.json': list('shop.test/menu', 'shop.test/extra'),
      [mainFile('shop.test/menu')]: mod('shop.test/menu', 'two'),
      [mainFile('shop.test/extra')]: mod('shop.test/extra', 'extra'),
    },
  });
  page = await s.context.newPage();
  await page.goto('https://www.shop.test/');
});
after(() => s?.close());

test('a broken mod shows its error and does not stop the others', async () => {
  await s.write(mainFile('shop.test/wrong'), '// no defineMod here');
  await s.write('sites/mods.json', list('shop.test/missing', 'shop.test/wrong', 'shop.test/menu', 'shop.test/extra'));
  await s.write(mainFile('shop.test/extra'), mod('shop.test/extra', 'extra'));
  await untilMarks(page, 'two', 'extra');
  await untilErrors(s, 'shop.test/missing', 'shop.test/wrong');
});

test('a syntax error is reported, and the fixed file starts again', async () => {
  const error = async () => (await errorsOf(s))['shop.test/extra'];
  await s.write(mainFile('shop.test/extra'), "defineMod('shop.test/extra', () => { oops oops });");
  await page.waitForTimeout(3000);
  assert.match(await error(), /Ошибка в коде/);
  await s.write(mainFile('shop.test/extra'), mod('shop.test/extra', 'extra'));
  await page.waitForTimeout(3000);
  assert.equal(await error(), undefined);
  assert.deepEqual((await marks(page)).sort(), ['extra', 'two']);
});

test('a syntax error in a part of an open mod is reported too', async () => {
  const entry = { site: 'shop.test', mod: 'parts', title: 'Из частей', files: ['words.js', 'main.js'] };
  await s.write('sites/shop.test/parts/words.js', "definePart('shop.test/parts/words', () => ({ hello: 'hello' }));");
  await s.write(mainFile('shop.test/parts'), "defineMod('shop.test/parts', ({ part }) => void part('words').hello);");
  const before = await readList();
  await s.write('sites/mods.json', JSON.stringify([...before, entry]));
  await page.waitForTimeout(2500);
  assert.equal((await errorsOf(s))['shop.test/parts'], undefined);
  await s.write('sites/shop.test/parts/words.js', "definePart('shop.test/parts/words', () => ({ oops oops }));");
  await page.waitForTimeout(3000);
  assert.match((await errorsOf(s))['shop.test/parts'], /Мод упал/);
  await s.write('sites/mods.json', JSON.stringify(before));
});

test('a mod that fails is reported and undone', async () => {
  const failing = mod('shop.test/extra', 'half').replace(/\}\);\n$/, "  throw new Error('no menu here');\n});\n");
  await s.write(mainFile('shop.test/extra'), failing);
  await untilErrors(s, 'shop.test/extra', 'shop.test/missing', 'shop.test/wrong');
  assert.match((await errorsOf(s))['shop.test/extra'], /Мод упал: no menu here/);
  assert.deepEqual(await marks(page), ['two']);
});

test('a fault of a mod whose site was closed is noticed when a page of it opens', async () => {
  await s.write(mainFile('closed.test/late'), "defineMod('closed.test/late', () => { oops oops });");
  await s.write('sites/mods.json', list('shop.test/menu', 'closed.test/late'));
  await untilErrors(s);
  await page.waitForTimeout(2500);
  assert.deepEqual(await errorsOf(s), {});
  const late = await s.context.newPage();
  await late.goto('https://closed.test/');
  await untilErrors(s, 'closed.test/late');
  await s.write(mainFile('closed.test/late'), mod('closed.test/late', 'fixed'));
  await untilErrors(s);
  assert.deepEqual(await marks(late), ['fixed']);
  await late.close();
});

test('a bad entry is reported and the rest of the list works', async () => {
  const bad = [{ site: 'com', mod: 'all' }, { site: 'shop.test', mod: '../core' }, null];
  await s.write('sites/mods.json', JSON.stringify([...bad, ...JSON.parse(list('shop.test/menu', 'shop.test/menu'))]));
  await untilErrors(s, 'mods.json: com/all', 'mods.json: shop.test/../core', 'mods.json: shop.test/menu', 'mods.json: undefined/undefined');
  await untilMarks(page, 'two');
});

test('mods from private/ run beside the others, and the folder may come and go', async () => {
  await s.write('sites/mods.json', list('shop.test/menu'));
  await s.write('private/shop.test/own/main.js', mod('shop.test/own', 'own'));
  await s.write('private/mods.json', list('shop.test/own'));
  await untilErrors(s);
  await untilMarks(page, 'own', 'two');
  await s.write('private/mods.json', '[ { broken');
  await untilErrors(s, 'private/mods.json');
  assert.deepEqual((await marks(page)).sort(), ['own', 'two']);
  await s.write('private/mods.json', list('shop.test/own', 'shop.test/menu'));
  await untilErrors(s, 'private/mods.json: shop.test/menu');
  await rm(join(s.folder, 'extension/private'), { recursive: true });
  await untilErrors(s);
  await untilMarks(page, 'two');
});

test('an unreadable list keeps the mods, even when the browser starts with it', async () => {
  await s.write('sites/mods.json', list('shop.test/menu'));
  await untilErrors(s);
  for (const text of ['{ "mods": [] }', 'null', '[ { broken']) {
    await s.write('sites/mods.json', text);
    await untilErrors(s, 'mods.json');
    await page.waitForTimeout(2200);
    assert.deepEqual(await marks(page), ['two']);
  }
  await s.worker.evaluate(async () => {
    await chrome.scripting.unregisterContentScripts();
    await chrome.storage.session.clear();
  });
  await untilErrors(s, 'mods.json');
  await page.reload();
  await untilMarks(page, 'two');
  await s.write('sites/mods.json', list('shop.test/menu', 'other.test/one'));
  await untilErrors(s, 'other.test/one');
});
