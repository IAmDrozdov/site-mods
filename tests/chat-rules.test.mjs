// The rules of a conversation without a browser: chats.js with a stand-in for chrome and a clock of our own.
import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';

let stored;
let answer;
const calls = [];
globalThis.chrome = {
  storage: {
    local: {
      get: async (key) => structuredClone(key === null ? stored : key in stored ? { [key]: stored[key] } : {}),
      set: async (values) => void Object.assign(stored, structuredClone(values)),
      remove: async (key) => void delete stored[key],
    },
  },
  runtime: {
    sendNativeMessage: async (host, message) => {
      calls.push(message);
      return answer(message);
    },
  },
  tabs: { get: async () => ({ url: 'https://shop.test/', title: 'Shop' }) },
};
mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
const { improve, isBusy, loadChat, loadDraft, poll } = await import('../extension/core/chats.js');

const SITE = 'shop.test';
const request = { site: SITE, tabId: 1, text: 'почини меню', model: 'opus', withPage: false, mods: [] };
const nextPoll = async () => {
  mock.timers.tick(5000);
  await poll();
};
beforeEach(() => {
  stored = {};
  calls.length = 0;
  answer = ({ type }) => (type === 'improve' ? { threadId: 'thr_1' } : { state: 'working', output: 'смотрю' });
});

test('a few failed polls are forgiven, six in a row end the wait', async () => {
  await improve(request);
  answer = () => ({ error: 'bb перезапускается' });
  for (let i = 0; i < 5; i++) await nextPoll();
  assert.ok(isBusy(await loadChat(SITE)));
  answer = () => ({ state: 'working', output: 'дальше' });
  await nextPoll();
  answer = () => ({ error: 'bb перезапускается' });
  for (let i = 0; i < 5; i++) await nextPoll();
  assert.ok(isBusy(await loadChat(SITE)), 'an answer resets the count');
  await nextPoll();
  const chat = await loadChat(SITE);
  assert.ok(!isBusy(chat));
  assert.deepEqual(chat.messages.at(-1), { from: 'error', text: 'bb перезапускается' });
});

test('a request that never reaches bb is given up after two minutes, and its late answer is ignored', async () => {
  let deliver;
  answer = () => new Promise((resolve) => (deliver = resolve));
  const sending = improve(request);
  while (!deliver) await new Promise(setImmediate);
  mock.timers.tick(121_000);
  await poll();
  assert.match((await loadChat(SITE)).messages.at(-1).text, /не дошёл до bb/);
  deliver({ threadId: 'thr_late' });
  await sending;
  const chat = await loadChat(SITE);
  assert.ok(!isBusy(chat));
  assert.equal(chat.threadId, undefined);
});

test('a failed request returns its text to the draft', async () => {
  answer = () => ({ error: 'нет проекта' });
  await improve(request);
  assert.equal(await loadDraft(SITE), 'почини меню');
  assert.equal((await loadChat(SITE)).messages.at(-1).text, 'нет проекта');
});
