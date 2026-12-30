// The service worker: runs the two loops (mods and chats) and takes commands from the popup.
import { allChats, forget, improve, isBusy, markSeen, openInBb, poll } from './chats.js';
import { modsOn } from './registry.js';
import { reloadIfChanged, rememberLoaded } from './reload.js';
import { checkTab, sync } from './sync.js';

async function showBadge() {
  const { errors = {} } = await chrome.storage.session.get('errors');
  const chats = await allChats();
  let badge = { text: '', color: '#8e8e93' };
  if (chats.some(isBusy)) badge = { text: '…', color: '#0a84ff' };
  if (chats.some((chat) => chat.unread)) badge = { text: '✓', color: '#34c759' };
  if (Object.keys(errors).length) badge = { text: '!', color: '#ff3b30' };
  await chrome.action.setBadgeText({ text: badge.text });
  await chrome.action.setBadgeBackgroundColor({ color: badge.color });
}

async function tick() {
  if (await reloadIfChanged()) return;
  await Promise.all([sync(), poll()]);
  await showBadge();
}

const commands = {
  improve: async (message) => improve({ ...message, mods: await modsOn(message.site) }),
  open: ({ id }) => openInBb(id),
  forget: ({ id }) => forget(id),
  seen: ({ id }) => markSeen(id),
};

chrome.runtime.onMessage.addListener((message, sender) => {
  // Only the popup may start an agent, never a script inside a web page.
  if (!sender.url?.startsWith(chrome.runtime.getURL('core/popup.html'))) return;
  commands[message.type]?.(message).then(showBadge);
});
chrome.tabs.onUpdated.addListener((tabId, { status }) => {
  if (status === 'complete') checkTab(tabId);
});
chrome.storage.session.onChanged.addListener((changes) => {
  if (changes.errors) showBadge();
});
chrome.storage.local.onChanged.addListener((changes) => {
  if (changes.disabled) tick();
});
chrome.runtime.onInstalled.addListener(rememberLoaded);
// Without this listener nothing wakes the worker when Chrome starts.
chrome.runtime.onStartup.addListener(tick);
chrome.alarms.onAlarm.addListener(tick);
// Two seconds is allowed only for unpacked extensions; packed ones get 30.
chrome.alarms.create('tick', { periodInMinutes: 1 / 30 });
tick();
