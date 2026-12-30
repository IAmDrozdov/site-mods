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
const { allChats, forget, improve, isBusy, loadChat, loadDraft, mayBeWriting, poll, saveDraft } = await import('../extension/core/chats.js');
const { rowsOn } = await import('../extension/core/registry.js');

const SITE = 'shop.test';
const ID = 'shop.test_a1';
const request = { id: ID, site: SITE, tabId: 1, text: 'почини меню', model: 'opus', withPage: false, mods: [] };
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
  assert.ok(isBusy(await loadChat(ID)));
  answer = () => ({ state: 'working', output: 'дальше' });
  await nextPoll();
  answer = () => ({ error: 'bb перезапускается' });
  for (let i = 0; i < 5; i++) await nextPoll();
  assert.ok(isBusy(await loadChat(ID)), 'an answer resets the count');
  await nextPoll();
  const chat = await loadChat(ID);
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
  assert.match((await loadChat(ID)).messages.at(-1).text, /не дошёл до bb/);
  deliver({ threadId: 'thr_late' });
  await sending;
  const chat = await loadChat(ID);
  assert.ok(!isBusy(chat));
  assert.equal(chat.threadId, undefined);
});

test('a failed request returns its text to the draft', async () => {
  answer = () => ({ error: 'нет проекта' });
  await improve(request);
  assert.equal(await loadDraft(ID), 'почини меню');
  assert.equal((await loadChat(ID)).messages.at(-1).text, 'нет проекта');
});

test('two conversations about one site run side by side, and each agent hears of the other', async () => {
  answer = ({ type, threadId, chat }) =>
    type === 'improve' ? { threadId: `thr_${chat.split('_')[1]}` } : { state: threadId === 'thr_a1' ? 'done' : 'working', output: threadId };
  await improve(request);
  await improve({ ...request, id: 'shop.test_b2', text: 'спрячь баннер' });
  assert.deepEqual(calls.at(-1).others, [{ mod: undefined, text: 'почини меню' }]);
  await nextPoll();
  assert.equal((await loadChat(ID)).messages.at(-1).text, 'thr_a1');
  assert.ok(isBusy(await loadChat('shop.test_b2')));
});

test('a mod gets one conversation, even when two name it in the same round', async () => {
  answer = ({ type, chat }) => (type === 'improve' ? { threadId: `thr_${chat.split('_')[1]}` } : { state: 'done', output: 'готово', mod: 'shop.test/menu' });
  await improve(request);
  await improve({ ...request, id: 'shop.test_b2' });
  await nextPoll();
  const owners = (await allChats()).map((chat) => chat.mod);
  assert.deepEqual(owners, ['shop.test/menu', undefined]);
});

test('a failure keeps what was typed while the request was on its way', async () => {
  answer = async () => {
    await saveDraft(ID, 'и ещё одно');
    return { error: 'нет связи' };
  };
  await improve(request);
  assert.equal(await loadDraft(ID), 'и ещё одно');
});

test('a mod that appears while an agent works may be its own', () => {
  const chat = { phase: 'working', known: ['shop.test/menu'] };
  assert.ok(mayBeWriting(chat, { id: 'shop.test/new' }));
  assert.ok(!mayBeWriting(chat, { id: 'shop.test/menu' }));
  assert.ok(!mayBeWriting({ ...chat, phase: null }, { id: 'shop.test/new' }));
  assert.ok(!mayBeWriting({ ...chat, mod: 'shop.test/menu' }, { id: 'shop.test/new' }));
  assert.ok(!mayBeWriting({ phase: 'working' }, { id: 'shop.test/new' }), 'a conversation of the first version does not know');
});

test('a host name with an underscore is a site like any other', async () => {
  stored = { 'chat:my_app.test': { messages: [] }, 'chat:my_app.test_b2': { messages: [] } };
  assert.deepEqual((await allChats()).map((chat) => chat.site), ['my_app.test', 'my_app.test']);
});

test('a removed conversation is not brought back by a late answer', async () => {
  await improve(request);
  let deliver;
  answer = ({ type }) => (type === 'status' ? new Promise((resolve) => (deliver = resolve)) : {});
  const polling = nextPoll();
  while (!deliver) await new Promise(setImmediate);
  await forget(ID);
  deliver({ state: 'done', output: 'поздно' });
  await polling;
  assert.equal(await loadChat(ID), null);
});

test('the popup lists mods with their conversations first, then conversations without a mod', () => {
  const mods = [
    { id: 'shop.test/menu', site: 'shop.test' },
    { id: 'other.test/one', site: 'other.test' },
  ];
  const said = [{ from: 'me', text: 'x' }];
  const chats = [
    { id: 'my.shop.test_a', site: 'my.shop.test', messages: said },
    { id: 'shop.test_b', site: 'shop.test', messages: said, mod: 'shop.test/menu' },
    { id: 'my.shop.test_c', site: 'my.shop.test', messages: said, mod: 'shop.test/deleted' },
    { id: 'my.shop.test', site: 'my.shop.test', messages: [] },
    { id: 'other.test_d', site: 'other.test', messages: said },
  ];
  const rows = rowsOn('my.shop.test', 'my.shop.test', mods, chats).map(({ mod, chat }) => [mod?.id, chat?.id]);
  assert.deepEqual(rows, [
    ['shop.test/menu', 'shop.test_b'],
    [undefined, 'my.shop.test_a'],
    [undefined, 'my.shop.test_c'],
  ]);
});

test('the one conversation of the first version goes to the first mod of its site', () => {
  const mods = ['shop.test/menu', 'shop.test/cart'].map((id) => ({ id, site: 'shop.test' }));
  const said = [{ from: 'me', text: 'x' }];
  const list = (chats) => rowsOn('shop.test', 'shop.test', mods, chats).map(({ mod, chat }) => [mod?.id, chat?.id]);
  assert.deepEqual(list([{ id: 'shop.test', site: 'shop.test', messages: said }]), [['shop.test/menu', 'shop.test'], ['shop.test/cart', undefined]]);
  const loose = { id: 'shop.test_a', site: 'shop.test', messages: said };
  assert.deepEqual(list([loose]), [['shop.test/menu', undefined], ['shop.test/cart', undefined], [undefined, 'shop.test_a']]);
});

test('a conversation learns its mod from the row it is continued in', async () => {
  stored = { [`chat:${SITE}`]: { messages: [{ from: 'me', text: 'x' }], phase: null, threadId: 'thr_1' } };
  await improve({ ...request, id: SITE, mod: 'shop.test/menu' });
  assert.equal((await loadChat(SITE)).mod, 'shop.test/menu');
});
