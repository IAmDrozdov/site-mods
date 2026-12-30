// The popup: the mods of the current site, the conversations about new ones, and a row that starts one more.
import { allChats, mayBeWriting, newChatId, watchChats } from './chats.js';
import { listMods, rowsOn } from './registry.js';
import { rescueWorker } from './reload.js';
import { animateHeight, makeRow } from './row.js';

rescueWorker(); // not awaited: the field must take text at once

const $ = (id) => document.getElementById(id);
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const url = URL.canParse(tab?.url ?? '') ? new URL(tab.url) : null;
const isWeb = url?.protocol === 'https:' || url?.protocol === 'http:';
const host = isWeb ? url.hostname : '';
const site = host.replace(/^www\./, '');
const send = (type, more) => chrome.runtime.sendMessage({ type, site, ...more });

const settings = { model: 'opus', withPage: true, ...(await chrome.storage.local.get(['model', 'withPage'])) };
const sending = new Map(); // conversations with a request the worker has not written down yet
let rows = [];
let open = null; // the row that is unfolded, one at a time

const { opened = {} } = await chrome.storage.session.get('opened'); // site → the row left open
function rememberOpen() {
  const key = open?.item.key ?? null;
  if (opened[site] === key) return;
  opened[site] = key;
  chrome.storage.session.set({ opened });
}

async function readChats() {
  const chats = new Map((await allChats()).map((chat) => [chat.id, chat]));
  for (const [id, next] of sending) {
    if (chats.get(id)?.messages.length >= next.messages.length) sending.delete(id);
    else chats.set(id, next);
  }
  return [...chats.values()];
}

// Drafts are kept with the mod, or with the conversation until it has one. The first place is the one to write to.
const itemOf = (mod, chat) => ({ key: chat?.id ?? mod.id, chat, mod, drafts: [mod?.id, chat?.id].filter(Boolean) });

async function readItems() {
  const { disabled = [] } = await chrome.storage.local.get('disabled');
  const { errors = {} } = await chrome.storage.session.get('errors');
  const { mods, problems } = await listMods();
  const chats = await readChats();
  const known = rowsOn(host, site, mods, chats).map(({ mod, chat }) => ({
    ...itemOf(mod, chat),
    isOn: mod && !disabled.includes(mod.id),
    error: mod && errors[mod.id],
    isBeingWritten: !chat && chats.some((one) => one.site === site && mayBeWriting(one, mod)),
  }));
  // The first version kept a request not sent yet under the site alone.
  const old = chats.some((chat) => chat.id === site && chat.messages.length) ? [] : [site];
  const fresh = { key: `${site}_new`, drafts: [`${site}_new`, ...old] };
  return { items: [...known, fresh], problems };
}

// The same row goes on when a conversation gets its mod, and when a mod gets a conversation or loses it.
const isSame = [
  (was, item) => item.chat && was.chat?.id === item.chat.id,
  (was, item) => item.mod && was.mod?.id === item.mod.id,
  (was, item) => was.key === item.key,
];
function matchRows(items) {
  const free = new Set(rows);
  const found = new Map();
  for (const check of isSame) {
    for (const item of items) {
      const row = !found.has(item) && [...free].find((one) => check(one.item, item));
      if (!row) continue;
      free.delete(row);
      found.set(item, row);
    }
  }
  return { found, gone: [...free] };
}

function toggle(row, isOpen) {
  const before = open;
  open = isOpen ? row : null;
  if (before && before !== row) before.show(before.item, false);
  row.show(row.item, isOpen);
  markSeen(row);
  rememberOpen();
  if (isOpen) row.focus();
}

function markSeen({ item, isOpen }) {
  if (isOpen && item.chat?.unread) send('seen', { id: item.chat.id });
}

function startRow(isSmooth) {
  const row = makeRow({
    isSmooth,
    settings,
    onToggle: () => toggle(row, !row.isOpen),
    onSwitch: turn,
    onSend(request) {
      const { chat, mod } = row.item;
      const id = chat?.id ?? newChatId(site);
      const messages = [...(chat?.messages ?? []), { from: 'me', text: request.text }];
      const next = { ...chat, id, site, mod: mod?.id, messages, phase: 'sending', since: Date.now(), live: '' };
      sending.set(id, next);
      row.show({ ...row.item, ...itemOf(mod, next) }, true);
      rememberOpen();
      send('improve', { id, mod: mod?.id, tabId: tab.id, ...request });
      render();
    },
    onOpenInBb: () => send('open', { id: row.item.chat.id }),
    onForget: () => send('forget', { id: row.item.chat.id }),
  });
  return row;
}

async function turn(id, isOn) {
  const { disabled = [] } = await chrome.storage.local.get('disabled');
  const rest = disabled.filter((other) => other !== id);
  await chrome.storage.local.set({ disabled: isOn ? rest : [...rest, id] });
}

function note(text, className) {
  const node = document.createElement('div');
  node.className = `note ${className}`;
  node.textContent = text;
  return node;
}

// Puts the rows in order around those that are still folding away. A moved node loses its scroll, so it is given back.
function place(nodes) {
  const chat = open?.node.querySelector('.chat');
  const top = chat?.scrollTop;
  let next = $('rows').firstElementChild;
  for (const node of nodes) {
    while (next && !nodes.includes(next)) next = next.nextElementSibling;
    if (node === next) next = next.nextElementSibling;
    else $('rows').insertBefore(node, next);
  }
  if (chat) chat.scrollTop = top;
}

async function draw(isFirst) {
  const { items, problems } = await readItems();
  const { found, gone } = matchRows(items);
  const focused = document.activeElement;
  const wasTyping = open?.node.contains(focused);
  // The open row of a mod gives way to the conversation that wrote it.
  if (gone.includes(open)) open = found.get(items.find(({ mod }) => mod && mod.id === open.item.mod?.id)) ?? null;
  rows = items.map((item) => {
    const row = found.get(item) ?? startRow(!isFirst);
    row.show(item, row === open);
    return row;
  });
  for (const row of gone) row.remove();
  place(rows.map((row) => row.node));
  if (wasTyping && open && !open.node.contains(focused)) open.focus();
  if (focused?.isConnected && focused !== document.activeElement) focused.focus({ preventScroll: true });
  rows.forEach(markSeen);
  if (!isFirst) rememberOpen();
  // A broken entry has no row of its own on any site, so every popup shows it.
  $('notes').replaceChildren(...Object.entries(problems).map(([name, text]) => note(`${name}. ${text}`, 'error')));
}

let drawing = Promise.resolve();
function render(isFirst = false) {
  drawing = drawing.catch(() => {}).then(() => draw(isFirst));
  return drawing;
}

// An answer nobody has read comes first, then the row that was open last time.
function rowToOpen() {
  const last = rows.find(({ item }) => item.key === opened[site]);
  const unread = rows.filter(({ item }) => item.chat?.unread);
  if (unread.length) return unread.includes(last) ? last : unread[0];
  return last ?? (rows.length === 1 ? rows[0] : null);
}

if (isWeb) {
  $('site').textContent = site;
  animateHeight($('notes').parentElement);
  const isDrawn = render(true);
  watchChats(() => render());
  chrome.storage.onChanged.addListener((changes) => {
    if (changes.errors || changes.applied || changes.disabled) render();
  });
  await isDrawn;
  const first = rowToOpen();
  if (first) toggle(first, true);
  setInterval(() => rows.forEach((row) => row.tick()), 1000);
} else {
  $('site').textContent = 'Служебная страница';
  $('rows').append(note('Такие страницы Chrome менять не разрешает. Откройте обычный сайт.', ''));
}
