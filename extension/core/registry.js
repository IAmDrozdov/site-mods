// The list of mods from sites/mods.json, read from disk on every call.

const LIST = 'mods.json';

export async function read(path) {
  const response = await fetch(chrome.runtime.getURL(path));
  return response.text();
}

// A name like "com" would cover half of the internet.
const isSite = (site) => site === 'localhost' || /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(site);

function toMod({ site, mod, title, about, runAt, files = ['main.js'] }) {
  if (!isSite(site)) throw new Error(`Странный домен: ${site}`);
  if (!/^[a-z0-9-]+$/.test(mod)) throw new Error(`Странное имя мода: ${mod}`);
  if (files.at(-1) !== 'main.js' || !files.every((name) => /^[a-z0-9-]+\.js$/.test(name))) {
    throw new Error('В files нужны имена файлов мода, последним main.js');
  }
  const id = `${site}/${mod}`;
  return { id, site, title, about, runAt, files: files.map((name) => `sites/${id}/${name}`), matches: [`*://*.${site}/*`] };
}

// A typo in the file must not switch every mod off, so the last list that could be read stands in for it.
async function readEntries(problems) {
  const { goodList = [] } = await chrome.storage.local.get('goodList');
  try {
    const entries = JSON.parse(await read(`sites/${LIST}`));
    if (!Array.isArray(entries)) throw new Error('в файле должен быть список [ … ]');
    if (JSON.stringify(entries) !== JSON.stringify(goodList)) await chrome.storage.local.set({ goodList: entries });
    return entries;
  } catch (error) {
    problems[LIST] = `Список модов не читается: ${error.message}`;
    return goodList;
  }
}

// Problems are keyed by the entry they belong to; the other mods work on.
export async function listMods() {
  const problems = {};
  const mods = new Map();
  for (const entry of await readEntries(problems)) {
    const name = `${entry?.site}/${entry?.mod}`;
    try {
      if (mods.has(name)) throw new Error('Этот мод записан в списке дважды');
      mods.set(name, toMod(entry));
    } catch (error) {
      problems[`${LIST}: ${name}`] = error.message;
    }
  }
  return { mods: [...mods.values()], problems };
}

export const covers = (site, host) => host === site || host.endsWith(`.${site}`);
export const modsOn = async (host) => (await listMods()).mods.filter((mod) => covers(mod.site, host));

// What the popup lists: every mod of the host with its conversation, then the conversations that have no mod yet.
export function rowsOn(host, site, mods, chats) {
  const taken = new Set();
  const take = (isOwn) => {
    const chat = chats.find((one) => !taken.has(one) && isOwn(one));
    taken.add(chat);
    return chat;
  };
  const rows = mods
    .filter((mod) => covers(mod.site, host))
    .map((mod) => ({
      mod,
      // The first version kept one conversation under the site itself and did not note which mod came out of it.
      chat: take((chat) => chat.mod === mod.id) ?? take((chat) => !chat.mod && chat.id === mod.site && chat.messages.length),
    }));
  const loose = chats.filter((chat) => chat.site === site && chat.messages.length && !taken.has(chat));
  return [...rows, ...loose.map((chat) => ({ chat }))];
}
