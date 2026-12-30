// Rows of the popup while mods and conversations come and go under them.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chatStand } from './chat-stand.mjs';

const MENU = { site: 'shop.test', mod: 'menu', title: 'Меню' };
const BANNER = { site: 'shop.test', mod: 'banner', title: 'Без баннера' };
let it;
before(async () => {
  it = await chatStand('https://shop.test/', [MENU]);
});
after(() => it?.s.close());

const LONG = Array.from({ length: 40 }, (_, i) => `строка ${i}`).join('\n');
const atEnd = () =>
  it.opened().locator('.chat').evaluate((box) => box.scrollHeight > box.clientHeight && box.scrollTop + box.clientHeight > box.scrollHeight - 2);

test('a request typed in the first version is not lost', async () => {
  await it.s.worker.evaluate(() => chrome.storage.local.set({ 'draft:shop.test': 'старый черновик' }));
  await it.row('Новое улучшение').locator('.head').click();
  await it.popup.waitForFunction(() => document.querySelector('textarea').value === 'старый черновик');
  await it.opened().locator('textarea').fill('');
  await it.popup.waitForTimeout(200);
  const drafts = await it.s.worker.evaluate(async () => Object.keys(await chrome.storage.local.get(null)).filter((key) => key.startsWith('draft:')));
  assert.deepEqual(drafts, []);
});

test('a mod that an agent is still writing takes no request, and its row gives way to the conversation with the text kept', async () => {
  await it.ask('первая правка');
  await it.arrived({ text: 'первая правка' });
  await it.row('Новое улучшение').locator('.head').click();
  await it.ask('убери баннер');
  await it.arrived({ text: 'убери баннер' });
  await it.row('убери баннер').locator('.bubble.live').waitFor({ timeout: 15000 });

  await it.setMods([MENU, BANNER]);
  await it.row('Без баннера').locator('.head').click({ timeout: 10000 });
  await it.opened().locator('textarea').fill('и нижний тоже');
  assert.ok(await it.opened().locator('.main').isDisabled());
  assert.deepEqual(await it.titles(), ['Меню', 'Без баннера', 'первая правка', 'убери баннер', 'Новое улучшение']);

  await it.report('thr_2', 'done', LONG, 'shop.test/banner');
  await it.row('Без баннера').locator('.bubble.agent').waitFor({ timeout: 15000 });
  await it.popup.waitForFunction(() => document.querySelectorAll('.title').length === 4);
  assert.deepEqual(await it.titles(), ['Меню', 'Без баннера', 'первая правка', 'Новое улучшение']);
  await it.popup.waitForFunction(() => document.querySelector('.panel:not(.leaving) textarea').value === 'и нижний тоже');
  assert.equal(await it.popup.evaluate(() => document.activeElement.value), 'и нижний тоже', 'typing goes on');
  assert.ok(!(await it.opened().locator('.main').isDisabled()));
  assert.ok(await atEnd());
});

test('an open conversation that moves up the list keeps its place in the chat', async () => {
  await it.row('Новое улучшение').locator('.head').click();
  await it.ask('третья правка');
  await it.arrived({ text: 'третья правка' });
  await it.setMods([MENU, BANNER, { site: 'shop.test', mod: 'third', title: 'Третья' }]);
  await it.report('thr_3', 'done', LONG, 'shop.test/third');
  await it.row('Третья').locator('.bubble.agent').waitFor({ timeout: 15000 });
  await it.popup.waitForFunction(() => document.querySelectorAll('.title').length === 5);
  assert.deepEqual(await it.titles(), ['Меню', 'Без баннера', 'Третья', 'первая правка', 'Новое улучшение']);
  assert.ok(await atEnd());
});

test('a conversation that names another mod takes its open row along', async () => {
  await it.opened().locator('textarea').fill('недописанное');
  await it.report('thr_3', 'working', 'Переименовываю');
  await it.ask('назови иначе');
  await it.arrived({ text: 'назови иначе' });
  await it.opened().locator('textarea').fill('недописанное');
  await it.setMods([MENU, BANNER, { site: 'shop.test', mod: 'third', title: 'Третья' }, { site: 'shop.test', mod: 'fourth', title: 'Четвёртая' }]);
  await it.report('thr_3', 'done', 'Переименовал', 'shop.test/fourth');
  await it.row('Четвёртая').locator('.bubble.agent', { hasText: 'Переименовал' }).waitFor({ timeout: 15000 });
  assert.equal(await it.opened().locator('.title').textContent(), 'Четвёртая');
  assert.equal(await it.opened().locator('textarea').inputValue(), 'недописанное');
});

test('rows and notes change their height smoothly', async () => {
  await it.s.write('sites/mods.json', JSON.stringify([MENU, BANNER, { site: 'com', mod: 'x' }]));
  const heights = await it.popup.evaluate(async () => {
    const fold = document.querySelector('#notes').parentElement;
    const seen = new Set();
    for (let i = 0; i < 600 && seen.size < 8; i++) {
      await new Promise(requestAnimationFrame);
      seen.add(Math.round(fold.getBoundingClientRect().height));
    }
    return [...seen];
  });
  assert.ok(heights.length > 4, `heights by frame: ${heights}`);
});
