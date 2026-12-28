import assert from 'node:assert/strict';
import { chmod, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { register } from '../host/register.mjs';
import { mainFile, mod, openPopup, stand } from './stand.mjs';

// Stands in for host.mjs: writes down each message and answers from a script.
const program = (folder) => `#!${process.execPath}
const fs = require('node:fs');
const chunks = [];
process.stdin.on('data', (chunk) => {
  chunks.push(chunk);
  const all = Buffer.concat(chunks);
  if (all.length < 4 || all.length < 4 + all.readUInt32LE(0)) return;
  const message = JSON.parse(all.subarray(4).toString());
  const log = ${JSON.stringify(join(folder, 'log.jsonl'))};
  fs.appendFileSync(log, JSON.stringify(message) + '\\n');
  const asked = fs.readFileSync(log, 'utf8').split('\\n').filter((line) => line.includes('"type":"status"')).length;
  const answers = {
    improve: message.text === 'сломайся' ? { error: 'bb: нет связи' } : { threadId: 'thr_test' },
    status: asked === 1 ? { state: 'working', output: 'Смотрю меню' } : { state: 'done', output: 'Готово: меню ждёт полсекунды' },
    open: {},
    forget: {},
  };
  const body = Buffer.from(JSON.stringify(answers[message.type]));
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length);
  process.stdout.write(Buffer.concat([head, body]), () => process.exit(0));
});
`;

let s;
let page;
let popup;
const sent = async (type) =>
  (await readFile(join(s.folder, 'log.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse).filter((one) => one.type === type);
const badge = (text) =>
  s.worker.evaluate(async (wanted) => {
    while ((await chrome.action.getBadgeText({})) !== wanted) await new Promise((r) => setTimeout(r, 100));
  }, text);

before(async () => {
  s = await stand({
    files: {
      'sites/mods.json': JSON.stringify([
        { site: 'shop.test', mod: 'menu', title: 'Меню' },
        { site: 'other.test', mod: 'one', title: 'Чужой' },
      ]),
      [mainFile('shop.test/menu')]: mod('shop.test/menu', 'one'),
      [mainFile('other.test/one')]: mod('other.test/one', 'one'),
    },
    prepare: async ({ folder, profile }) => {
      const file = join(folder, 'fake-host.cjs');
      await writeFile(file, program(folder));
      await chmod(file, 0o755);
      await register(profile, file);
    },
  });
  page = await s.context.newPage();
  await page.goto('https://my.shop.test/cart?id=7');
  popup = await openPopup(s.context, s.worker, page);
});
after(() => s?.close());

test('a half-written request survives closing the popup', async () => {
  await popup.locator('#text').fill('меню закрывается');
  await popup.waitForTimeout(300);
  await popup.close();
  popup = await openPopup(s.context, s.worker, page);
  await popup.waitForFunction(() => document.querySelector('#text').value === 'меню закрывается');
});

test('a request goes to the agent with the page, and the reply comes back', async () => {
  await page.bringToFront();
  await popup.locator('#send').click();
  await popup.locator('.bubble.live', { hasText: 'Смотрю меню' }).waitFor({ timeout: 15000 });
  await popup.close();
  await badge('✓');
  popup = await openPopup(s.context, s.worker, page);
  await popup.locator('.bubble.agent', { hasText: 'Готово: меню ждёт полсекунды' }).waitFor();
  await badge('');

  const [request] = await sent('improve');
  assert.equal(request.site, 'my.shop.test');
  assert.deepEqual(request.mods, [{ id: 'shop.test/menu', title: 'Меню' }], 'a mod of the parent domain runs here too');
  assert.equal(request.url, 'https://my.shop.test/cart?id=7');
  assert.equal(request.text, 'меню закрывается');
  assert.equal(request.model, 'opus');
  assert.match(request.page.html, /Fake site/);
  assert.doesNotMatch(request.page.html, /secret/);
  assert.ok(request.page.screen.length > 1000);
});

test('the next message continues the same thread, without the page when it is switched off', async () => {
  await popup.locator('#with-page').uncheck();
  await popup.locator('#model').selectOption('sonnet');
  await popup.locator('#text').fill('сделай секунду');
  await popup.locator('#send').click();
  await popup.locator('.bubble.agent').nth(1).waitFor({ timeout: 15000 });
  const request = (await sent('improve')).at(-1);
  assert.equal(request.threadId, 'thr_test');
  assert.equal(request.model, 'sonnet');
  assert.equal(request.page, null);
});

test('a failure is shown in the chat, and a new conversation starts clean', async () => {
  await popup.locator('#text').fill('сломайся');
  await popup.locator('#send').click();
  await popup.locator('.bubble.error', { hasText: 'bb: нет связи' }).waitFor();
  await popup.waitForFunction(() => document.querySelector('#text').value === 'сломайся');
  await popup.locator('#fresh').click();
  await popup.waitForFunction(() => !document.querySelector('.bubble'));
  await popup.locator('#text').fill('заново');
  await popup.locator('#send').click();
  await popup.locator('.bubble.agent').waitFor({ timeout: 15000 });
  assert.equal((await sent('improve')).at(-1).threadId, undefined);
});

test('a web page cannot start the agent', async () => {
  const before = (await sent('improve')).length;
  await s.worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://my.shop.test/*' });
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      args: [tab.id],
      func: (tabId) =>
        void chrome.runtime.sendMessage({ type: 'improve', site: 'my.shop.test', tabId, text: 'взлом', model: 'opus', withPage: false }),
    });
  });
  await page.waitForTimeout(1000);
  assert.equal((await sent('improve')).length, before);
});
