// The popup: mods of the current site with switches, and a small chat with the agent that writes them.
import { isBusy, loadChat, loadDraft, saveDraft, watch } from './chats.js';
import { covers, listMods } from './registry.js';

const $ = (id) => document.getElementById(id);
const el = (tag, className, ...children) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
};

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const url = URL.canParse(tab?.url ?? '') ? new URL(tab.url) : null;
const isWeb = url?.protocol === 'https:' || url?.protocol === 'http:';
const host = isWeb ? url.hostname : '';
const site = host.replace(/^www\./, '');
const send = (type, more = {}) => chrome.runtime.sendMessage({ type, site, ...more });

// Blocks change their height smoothly, whatever the reason.
for (const fold of document.querySelectorAll('.fold')) {
  new ResizeObserver(([entry]) => {
    fold.style.height = `${entry.borderBoxSize[0].blockSize}px`;
  }).observe(fold.firstElementChild);
}

async function toggle(id, on) {
  const { disabled = [] } = await chrome.storage.local.get('disabled');
  const rest = disabled.filter((other) => other !== id);
  await chrome.storage.local.set({ disabled: on ? rest : [...rest, id] });
}

function modRow(mod, disabled, error) {
  const words = el('span', 'words', el('div', 'title', mod.title), el('div', 'about', mod.about ?? ''));
  if (error) words.append(el('div', 'error', error));
  const knob = el('input', 'switch');
  knob.type = 'checkbox';
  knob.checked = !disabled.includes(mod.id);
  knob.addEventListener('change', () => toggle(mod.id, knob.checked));
  return el('label', 'row', words, knob);
}

async function showMods() {
  const { disabled = [] } = await chrome.storage.local.get('disabled');
  const { errors = {} } = await chrome.storage.session.get('errors');
  const { mods, problems } = await listMods();
  const rows = mods.filter((mod) => covers(mod.site, host)).map((mod) => modRow(mod, disabled, errors[mod.id]));
  if (!rows.length) rows.push(el('div', 'empty', 'Здесь пока нет улучшений.'));
  // A broken entry has no row of its own on any site, so every popup shows it.
  for (const [name, text] of Object.entries(problems)) rows.push(el('div', 'empty error', `${name}. ${text}`));
  $('mods').replaceChildren(...rows);
}

function busyText({ since }) {
  const seconds = Math.floor((Date.now() - since) / 1000);
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  return `Агент работает, ${clock}. Окошко можно закрыть.`;
}

async function showChat() {
  const chat = await loadChat(site);
  const bubbles = chat.messages.map(({ from, text }) => el('div', `bubble ${from}`, text));
  if (isBusy(chat)) {
    if (chat.live) bubbles.push(el('div', 'bubble live', chat.live));
    bubbles.push(el('div', 'busy', busyText(chat)));
  }
  $('chat').replaceChildren(...bubbles);
  $('chat').scrollTop = $('chat').scrollHeight;
  $('send').textContent = chat.threadId ? 'Отправить' : 'Улучшить';
  $('send').disabled = isBusy(chat);
  $('open').hidden = !chat.threadId;
  $('fresh').hidden = !chat.messages.length || isBusy(chat);
  if (chat.unread) send('seen');
}

async function tickClock() {
  const busy = document.querySelector('.busy');
  if (busy) busy.textContent = busyText(await loadChat(site));
}

if (isWeb) {
  $('site').textContent = site;
  const saved = await chrome.storage.local.get(['model', 'withPage']);
  $('text').value = await loadDraft(site);
  $('model').value = saved.model ?? 'opus';
  $('with-page').checked = saved.withPage ?? true;

  // The popup closes on any click outside, so a half-written request must survive.
  $('text').addEventListener('input', () => saveDraft(site, $('text').value));
  $('model').addEventListener('change', () => chrome.storage.local.set({ model: $('model').value }));
  $('with-page').addEventListener('change', () => chrome.storage.local.set({ withPage: $('with-page').checked }));
  $('text').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.metaKey) $('form').requestSubmit();
  });
  $('form').addEventListener('submit', (event) => {
    event.preventDefault();
    const text = $('text').value.trim();
    if (!text || $('send').disabled) return;
    $('send').disabled = true;
    $('text').value = '';
    saveDraft(site, '');
    send('improve', { tabId: tab.id, text, model: $('model').value, withPage: $('with-page').checked });
  });
  $('open').addEventListener('click', () => send('open'));
  $('fresh').addEventListener('click', () => send('forget'));

  watch(site, {
    onChat: showChat,
    // A request that failed comes back to the field.
    onDraft: (draft) => ($('text').value ||= draft),
  });
  chrome.storage.onChanged.addListener((changes) => {
    if (changes.errors || changes.applied || changes.disabled) showMods();
  });
  setInterval(tickClock, 1000);
  await Promise.all([showMods(), showChat()]);
  $('text').focus();
} else {
  $('site').textContent = 'Служебная страница';
  $('mods').replaceChildren(el('div', 'empty', 'Такие страницы Chrome менять не разрешает. Откройте обычный сайт.'));
  $('form').hidden = true;
  $('links').hidden = true;
}
