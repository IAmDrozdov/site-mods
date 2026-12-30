// Conversations in the popup and the worker, with a fake host in place of bb.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chatStand } from './chat-stand.mjs';

const MENU = { site: 'shop.test', mod: 'menu', title: 'Меню', about: 'Не прячется' };
let it;
before(async () => {
  it = await chatStand('https://my.shop.test/cart?id=7', [MENU, { site: 'other.test', mod: 'one', title: 'Чужой' }]);
});
after(() => it?.s.close());

test('a half-written request survives closing the popup', async () => {
  await it.row('Новое улучшение').locator('.head').click();
  await it.opened().locator('textarea').fill('кнопка корзины');
  await it.popup.waitForTimeout(300);
  await it.reopen();
  await it.popup.waitForFunction(() => document.querySelector('.fold.add textarea')?.value === 'кнопка корзины');
});

test('a request goes to the agent with the page, and the row for the next one stays free', async () => {
  await it.ask('кнопка корзины');
  const mine = it.row('кнопка корзины');
  await mine.locator('.bubble.live', { hasText: 'Смотрю меню' }).waitFor({ timeout: 15000 });
  assert.match(await mine.locator('.status').textContent(), /Агент работает, 0:\d\d/);
  assert.ok(await mine.locator('.main').isDisabled());
  await it.badge('…');

  const [request] = await it.sent('improve');
  assert.equal(request.site, 'my.shop.test');
  assert.match(request.chat, /^my\.shop\.test_[a-z0-9]+$/);
  assert.equal(request.mod, undefined);
  assert.deepEqual(request.mods, [{ id: 'shop.test/menu', title: 'Меню' }], 'a mod of the parent domain runs here too');
  assert.deepEqual(request.others, []);
  assert.equal(request.url, 'https://my.shop.test/cart?id=7');
  assert.equal(request.model, 'opus');
  assert.match(request.page.html, /Fake site/);
  assert.doesNotMatch(request.page.html, /secret/);
  assert.ok(request.page.screen.length > 1000);

  assert.equal(await it.row('Новое улучшение').count(), 1);
});

test('a second conversation about the same site runs beside the first', async () => {
  await it.row('Новое улучшение').locator('.head').click();
  await it.ask('вторая правка');
  await it.row('вторая правка').locator('.bubble.live').waitFor({ timeout: 15000 });
  assert.deepEqual(await it.popup.locator('.status.busy').count(), 2);
  assert.deepEqual(await it.titles(), ['Меню', 'кнопка корзины', 'вторая правка', 'Новое улучшение']);
  assert.equal(await it.popup.locator('.panel:not(.leaving)').count(), 1, 'one row is open at a time');
  const [first, second] = await it.sent('improve');
  assert.notEqual(first.chat, second.chat);
  assert.deepEqual(second.others, [{ text: 'кнопка корзины' }]);
});

test('a reply waits in its own row while another one is open, and is read when the popup opens', async () => {
  await it.report('thr_1', 'done', 'Готово: кнопка синяя');
  await it.row('кнопка корзины').locator('.status.ready', { hasText: 'Агент ответил' }).waitFor({ timeout: 15000 });
  await it.badge('✓');
  await it.reopen();
  await it.row('кнопка корзины').locator('.bubble.agent', { hasText: 'Готово: кнопка синяя' }).waitFor();
  await it.badge('…');
  assert.equal(await it.row('вторая правка').locator('.panel').count(), 0);
});

test('the next message continues the same thread, without the page when it is switched off', async () => {
  await it.opened().locator('[name=withPage]').uncheck();
  await it.opened().locator('[name=model]').selectOption('sonnet');
  await it.report('thr_1', 'done', 'Теперь красная', 'shop.test/cart');
  await it.setMods([MENU, { site: 'shop.test', mod: 'cart', title: 'Корзина', about: 'Красная кнопка' }]);
  await it.ask('сделай красной');
  const request = await it.arrived({ text: 'сделай красной' });
  assert.equal(request.threadId, 'thr_1');
  assert.equal(request.model, 'sonnet');
  assert.equal(request.page, null);
});

test('a finished conversation moves to the row of its mod, still open', async () => {
  const cart = it.row('Корзина');
  await cart.locator('.bubble.agent', { hasText: 'Теперь красная' }).waitFor({ timeout: 15000 });
  assert.equal(await cart.locator('.bubble').count(), 4);
  await it.popup.waitForFunction(() => document.querySelectorAll('.title').length === 4);
  assert.deepEqual(await it.titles(), ['Меню', 'Корзина', 'вторая правка', 'Новое улучшение']);
  await it.ask('чуть ярче');
  assert.equal((await it.arrived({ text: 'чуть ярче' })).mod, 'shop.test/cart');
});

test('a mod starts a conversation of its own, and a new one starts clean', async () => {
  await it.row('Меню').locator('.head').click();
  await it.ask('подожди секунду');
  await it.row('Меню').locator('.bubble.me').waitFor();
  await it.badge('…');
  const request = await it.arrived({ text: 'подожди секунду' });
  assert.equal(request.mod, 'shop.test/menu');
  assert.equal(request.threadId, undefined);
  await it.report('thr_3', 'done', 'Ждёт секунду');
  await it.row('Меню').locator('.bubble.agent').waitFor({ timeout: 15000 });
  await it.row('Меню').locator('.fresh').click();
  await it.popup.waitForFunction(() => !document.querySelector('.panel:not(.leaving) .bubble'));
  assert.equal(await it.row('Меню').locator('.panel').count(), 1, 'the row stays open');
  await it.arrived({ type: 'forget', chat: request.chat });
});

test('a failure is shown in the chat, returns the text, and the row can be removed', async () => {
  await it.row('Новое улучшение').locator('.head').click();
  await it.ask('сломайся');
  const broken = it.row('сломайся');
  await broken.locator('.bubble.error', { hasText: 'bb: нет связи' }).waitFor();
  await it.popup.waitForFunction(() => document.querySelector('.panel:not(.leaving) textarea').value === 'сломайся');
  await broken.locator('.fresh', { hasText: 'Убрать' }).click();
  await it.popup.waitForFunction(() => ![...document.querySelectorAll('.title')].some((one) => one.textContent === 'сломайся'));
  assert.equal((await it.titles()).length, 4);
});

test('a conversation from the time of one chat per site goes on', async () => {
  await it.s.worker.evaluate(() =>
    chrome.storage.local.set({
      'chat:my.shop.test': { messages: [{ from: 'me', text: 'старая просьба' }], phase: 'working', threadId: 'thr_old', since: Date.now(), live: '', misses: 0 },
      'chat:empty.shop.test': { messages: [], phase: null },
    }),
  );
  await it.row('старая просьба').locator('.head').click();
  await it.report('thr_old', 'done', 'Старый ответ');
  await it.row('старая просьба').locator('.bubble.agent', { hasText: 'Старый ответ' }).waitFor({ timeout: 15000 });
});

test('a web page cannot start the agent', async () => {
  const before = (await it.sent('improve')).length;
  await it.s.worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://my.shop.test/*' });
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      args: [tab.id],
      func: (tabId) =>
        void chrome.runtime.sendMessage({ type: 'improve', id: 'my.shop.test_x', site: 'my.shop.test', tabId, text: 'взлом', model: 'opus', withPage: false }),
    });
  });
  await it.page.waitForTimeout(1000);
  assert.equal((await it.sent('improve')).length, before);
});
