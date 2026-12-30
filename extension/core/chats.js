// Conversations, any number per site, each with a bb thread of its own. This file sends requests and collects replies.
// Only this file knows how a conversation and a draft are stored.

const HOST = 'com.site_mods.host';
const POLL_EVERY = 5000; // ms
const SENDING_LIMIT = 120000; // ms
const MISSES_LIMIT = 6; // polls in a row
const PREFIX = 'chat:';
const DRAFT_PREFIX = 'draft:';

// The first version kept one conversation per site, under the site alone: such an id is still good.
export const newChatId = (site) => `${site}_${Date.now().toString(36)}`;
const siteOf = (id) => id.replace(/_[a-z0-9]+$/, '');

export async function loadChat(id) {
  return (await chrome.storage.local.get(PREFIX + id))[PREFIX + id] ?? null;
}

export async function allChats() {
  const stored = await chrome.storage.local.get(null);
  return Object.entries(stored)
    .filter(([key]) => key.startsWith(PREFIX))
    .map(([key, chat]) => ({ ...chat, id: key.slice(PREFIX.length), site: siteOf(key.slice(PREFIX.length)) }));
}

export const isBusy = (chat) => Boolean(chat?.phase);
// The mod appeared after this conversation sent its request: its agent may be the author, and still at work.
export const mayBeWriting = (chat, mod) => isBusy(chat) && !chat.mod && Boolean(chat.known) && !chat.known.includes(mod.id);
export const isSending = (chat) => chat.phase === 'sending' && Date.now() - chat.since <= SENDING_LIMIT;

export const loadDraft = async (id) => (await chrome.storage.local.get(DRAFT_PREFIX + id))[DRAFT_PREFIX + id] ?? '';
export const saveDraft = (id, text) =>
  text ? chrome.storage.local.set({ [DRAFT_PREFIX + id]: text }) : chrome.storage.local.remove(DRAFT_PREFIX + id);

export function watchChats(onChange) {
  chrome.storage.local.onChanged.addListener((changes) => {
    if (Object.keys(changes).some((key) => key.startsWith(PREFIX))) onChange();
  });
}

// Edits run one after another, so a reply never overwrites a request that is being sent.
let queue = Promise.resolve();
function inTurn(work) {
  const job = queue.then(work);
  queue = job.catch(() => {});
  return job;
}

// A conversation that is gone stays gone, unless the edit brings a fresh one.
const change = (id, edit, fresh = null) =>
  inTurn(async () => {
    const chat = (await loadChat(id)) ?? fresh;
    if (!chat) return;
    await edit(chat);
    await chrome.storage.local.set({ [PREFIX + id]: chat });
  });

async function ask(message) {
  let answer;
  try {
    answer = await chrome.runtime.sendNativeMessage(HOST, message);
  } catch (error) {
    throw new Error(`Нет связи с bb: ${error.message} Поможет «pnpm install-host» в папке проекта.`);
  }
  if (answer.error) throw new Error(answer.error);
  return answer;
}

// The page as the user sees it, signed in. Scripts and field values are cut from the HTML; the picture shows all.
async function takeSnapshot(tab) {
  const [{ result: html }] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => {
      const copy = document.documentElement.cloneNode(true);
      copy.querySelectorAll('script, noscript').forEach((node) => node.remove());
      copy.querySelectorAll('input').forEach((node) => node.removeAttribute('value'));
      copy.querySelectorAll('textarea').forEach((node) => node.replaceChildren());
      return copy.outerHTML;
    },
  });
  // The capture takes whatever tab is in front, so make sure it is still this one.
  const isInFront = async () => (await chrome.tabs.get(tab.id)).active;
  const wasInFront = await isInFront();
  const screen = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 75 });
  if (!wasInFront || !(await isInFront())) throw new Error('Вы переключили вкладку раньше, чем снялся снимок страницы.');
  return { html, screen: screen.slice(screen.indexOf(',') + 1) };
}

const finish = (chat, from, text) => {
  chat.phase = null;
  chat.live = '';
  chat.unread = true;
  chat.messages.push({ from, text });
};

// What the other agents on this site are busy with, so that this one keeps out of their way.
const othersOn = async (site, id) =>
  (await allChats())
    .filter((chat) => chat.site === site && chat.id !== id && isBusy(chat))
    .map((chat) => ({ mod: chat.mod, text: chat.messages[0].text.slice(0, 200) }));

export async function improve({ id, mod, site, tabId, text, model, withPage, mods }) {
  const since = Date.now();
  // An answer that comes after the conversation was removed or timed out belongs to nobody.
  const isCurrent = (chat) => chat.phase === 'sending' && chat.since === since;
  await change(
    id,
    (chat) => {
      chat.messages.push({ from: 'me', text });
      chat.mod ??= mod;
      Object.assign(chat, { phase: 'sending', since, live: '', misses: 0, unread: false, known: mods.map((one) => one.id) });
    },
    { messages: [] },
  );
  try {
    const tab = await chrome.tabs.get(tabId);
    const page = withPage ? await takeSnapshot(tab) : null;
    const { threadId } = (await loadChat(id)) ?? {};
    const known = mods.map((one) => ({ id: one.id, title: one.title }));
    const others = await othersOn(site, id);
    const answer = await ask({ type: 'improve', chat: id, mod, site, url: tab.url, title: tab.title, text, model, threadId, page, mods: known, others });
    await change(id, (chat) => isCurrent(chat) && Object.assign(chat, { threadId: answer.threadId, phase: 'working' }));
  } catch (error) {
    // The draft first: the popup looks for it when it sees the error. What was typed meanwhile matters more.
    if (isCurrent((await loadChat(id)) ?? {}) && !(await loadDraft(id))) await saveDraft(id, text);
    await change(id, (chat) => isCurrent(chat) && finish(chat, 'error', error.message));
  }
}

export async function openInBb(id) {
  const { threadId } = await loadChat(id);
  try {
    await ask({ type: 'open', threadId });
  } catch (error) {
    await change(id, (chat) => chat.messages.push({ from: 'error', text: error.message }));
  }
}

export async function forget(id) {
  await inTurn(() => chrome.storage.local.remove(PREFIX + id));
  await saveDraft(id, '');
  await ask({ type: 'forget', chat: id }).catch((error) => console.warn('[site-mods] the page snapshot stays', error));
}

export const markSeen = (id) => change(id, (chat) => (chat.unread = false));

async function collect({ id, threadId, since }) {
  const isSame = (chat) => chat.phase === 'working' && chat.threadId === threadId && chat.since === since;
  try {
    const { state, output, mod } = await ask({ type: 'status', threadId });
    await change(id, async (chat) => {
      if (!isSame(chat)) return;
      chat.misses = 0;
      if (state === 'working') chat.live = output;
      else if (state === 'done') finish(chat, 'agent', output);
      else finish(chat, 'error', 'Агент остановился с ошибкой. Подробности в bb.');
      if (state !== 'done' || !mod) return;
      // A mod has one conversation; a second one that touched it keeps a row of its own.
      const isTaken = (await allChats()).some((other) => other.id !== id && other.mod === mod);
      if (!isTaken) chat.mod = mod;
    });
  } catch (error) {
    // bb may be restarting while the agent keeps working.
    await change(id, (chat) => {
      if (!isSame(chat)) return;
      chat.misses += 1;
      if (chat.misses >= MISSES_LIMIT) finish(chat, 'error', error.message);
    });
  }
}

async function giveUpSending({ id, since }) {
  await change(id, (chat) => {
    if (chat.phase === 'sending' && chat.since === since) finish(chat, 'error', 'Запрос не дошёл до bb. Отправьте его ещё раз.');
  });
}

async function pollAll() {
  const chats = await allChats();
  await Promise.all([
    ...chats.filter((chat) => chat.phase === 'working').map(collect),
    ...chats.filter((chat) => chat.phase === 'sending' && !isSending(chat)).map(giveUpSending),
  ]);
}

let polledAt = 0;
let polling = null;
export function poll() {
  if (polling || Date.now() - polledAt < POLL_EVERY) return;
  polling = pollAll().finally(() => {
    polling = null;
    polledAt = Date.now();
  });
  return polling;
}
