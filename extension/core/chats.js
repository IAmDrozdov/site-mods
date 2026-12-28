// One conversation per site. The agent works in a bb thread; this file sends requests to it and collects replies.
// Only this file knows how a conversation and a draft are stored.

const HOST = 'com.site_mods.host';
const POLL_EVERY = 5000; // ms
const SENDING_LIMIT = 120000; // ms
const MISSES_LIMIT = 6; // polls in a row
const PREFIX = 'chat:';
const DRAFT_PREFIX = 'draft:';

export async function loadChat(site) {
  return (await chrome.storage.local.get(PREFIX + site))[PREFIX + site] ?? { messages: [], phase: null };
}

export const isBusy = (chat) => Boolean(chat.phase);

export const loadDraft = async (site) => (await chrome.storage.local.get(DRAFT_PREFIX + site))[DRAFT_PREFIX + site] ?? '';
export const saveDraft = (site, text) =>
  text ? chrome.storage.local.set({ [DRAFT_PREFIX + site]: text }) : chrome.storage.local.remove(DRAFT_PREFIX + site);

export function watch(site, { onChat, onDraft }) {
  chrome.storage.local.onChanged.addListener((changes) => {
    if (changes[PREFIX + site]) onChat();
    if (changes[DRAFT_PREFIX + site]) onDraft(changes[DRAFT_PREFIX + site].newValue ?? '');
  });
}

// Edits run one after another, so a reply never overwrites a request that is being sent.
let queue = Promise.resolve();
function change(site, edit) {
  const job = queue.then(async () => {
    const chat = await loadChat(site);
    edit(chat);
    await chrome.storage.local.set({ [PREFIX + site]: chat });
  });
  queue = job.catch(() => {});
  return job;
}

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

export async function improve({ site, tabId, text, model, withPage, mods }) {
  const since = Date.now();
  // An answer that comes after "new conversation" or a timeout belongs to nobody.
  const isCurrent = (chat) => chat.phase === 'sending' && chat.since === since;
  await change(site, (chat) => {
    chat.messages.push({ from: 'me', text });
    Object.assign(chat, { phase: 'sending', since, live: '', misses: 0, unread: false });
  });
  try {
    const tab = await chrome.tabs.get(tabId);
    const page = withPage ? await takeSnapshot(tab) : null;
    const { threadId } = await loadChat(site);
    const known = mods.map(({ id, title }) => ({ id, title }));
    const answer = await ask({ type: 'improve', site, url: tab.url, title: tab.title, text, model, threadId, page, mods: known });
    await change(site, (chat) => isCurrent(chat) && Object.assign(chat, { threadId: answer.threadId, phase: 'working' }));
  } catch (error) {
    await change(site, (chat) => isCurrent(chat) && finish(chat, 'error', error.message));
    await saveDraft(site, text);
  }
}

export async function openInBb(site) {
  const { threadId } = await loadChat(site);
  try {
    await ask({ type: 'open', threadId });
  } catch (error) {
    await change(site, (chat) => chat.messages.push({ from: 'error', text: error.message }));
  }
}

export async function forget(site) {
  await change(site, (chat) => {
    for (const key of Object.keys(chat)) delete chat[key];
    Object.assign(chat, { messages: [], phase: null });
  });
  await ask({ type: 'forget', site }).catch((error) => console.warn('[site-mods] the page snapshot stays', error));
}

export const markSeen = (site) => change(site, (chat) => (chat.unread = false));

export async function allChats() {
  const stored = await chrome.storage.local.get(null);
  return Object.entries(stored)
    .filter(([key]) => key.startsWith(PREFIX))
    .map(([key, chat]) => ({ site: key.slice(PREFIX.length), ...chat }));
}

async function collect({ site, threadId, since }) {
  const isSame = (chat) => chat.phase === 'working' && chat.threadId === threadId && chat.since === since;
  try {
    const { state, output } = await ask({ type: 'status', threadId });
    await change(site, (chat) => {
      if (!isSame(chat)) return;
      chat.misses = 0;
      if (state === 'working') chat.live = output;
      else if (state === 'done') finish(chat, 'agent', output);
      else finish(chat, 'error', 'Агент остановился с ошибкой. Подробности в bb.');
    });
  } catch (error) {
    // bb may be restarting while the agent keeps working.
    await change(site, (chat) => {
      if (!isSame(chat)) return;
      chat.misses += 1;
      if (chat.misses >= MISSES_LIMIT) finish(chat, 'error', error.message);
    });
  }
}

async function pollAll() {
  for (const chat of await allChats()) {
    if (chat.phase === 'working') await collect(chat);
    if (chat.phase === 'sending' && Date.now() - chat.since > SENDING_LIMIT) {
      await change(chat.site, (current) => {
        if (current.phase === 'sending' && current.since === chat.since) finish(current, 'error', 'Запрос не дошёл до bb. Отправьте его ещё раз.');
      });
    }
  }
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
