// Keeps Chrome in step with the files in sites/ and private/: registers mods, swaps edited ones in open tabs, notices broken ones.
import { covers, listMods, read } from './registry.js';

const RUNTIME = 'core/runtime.js';
const LOOKS = [300, 5000]; // ms: most mods fail at once, one that waits for something on the page fails later
const PATIENCE = 1000; // ms to wait for an answer from a tab; the script still runs there when the tab wakes up

export const hash = async (text) => {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
};

async function unregister(id) {
  const known = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
  if (known.length) await chrome.scripting.unregisterContentScripts({ ids: [id] });
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// What the function returned in each tab; undefined for a tab that closed, shows an error page or is frozen by alert().
const inTabs = (tabs, injection) =>
  Promise.all(
    tabs.map((tab) => {
      const result = chrome.scripting.executeScript({ target: { tabId: tab.id }, world: 'MAIN', ...injection });
      return Promise.race([result.then(([frame]) => frame?.result, () => undefined), pause(PATIENCE)]);
    }),
  );
const openTabs = (matches) => chrome.tabs.query({ url: matches, discarded: false });

const stopIn = (tabs, id) =>
  inTabs(tabs, { func: (modId) => void document.dispatchEvent(new CustomEvent(`site-mods:stop:${modId}`)), args: [id] });

// Returns the tabs where the mod has just started.
async function start({ id, matches, runAt = 'document_idle', files }) {
  const js = [RUNTIME, ...files];
  await unregister(id);
  // Registering again is what makes Chrome read the files anew.
  await chrome.scripting.registerContentScripts([{ id, matches, js, world: 'MAIN', runAt, persistAcrossSessions: false }]);
  const tabs = await openTabs(matches);
  // A file with a syntax error injects without a complaint, so nothing of the previous copy may answer for it.
  const cleared = inTabs(tabs, {
    func: (modId) => {
      delete globalThis.siteModsState?.[modId];
      for (const part of Object.keys(globalThis.siteModsParts ?? {})) {
        if (part.startsWith(`${modId}/`)) delete globalThis.siteModsParts[part];
      }
    },
    args: [id],
  });
  // A tab runs them in this order, so a frozen one does not delay the others.
  await Promise.all([cleared, inTabs(tabs, { files: js })]);
  return tabs;
}

async function stampOf(mod, runtime) {
  const codes = [];
  for (const file of mod.files) {
    const code = await read(file).catch(() => {
      throw new Error(`Нет файла ${file}`);
    });
    const name = file.split('/').at(-1).replace('.js', '');
    const [call, id] = name === 'main' ? ['defineMod', mod.id] : ['definePart', `${mod.id}/${name}`];
    if (!code.includes(`${call}('${id}'`)) throw new Error(`В файле ${file} нет ${call}('${id}', …)`);
    codes.push(code);
  }
  return hash(JSON.stringify([mod, runtime, codes]));
}

async function applyChanges() {
  const { disabled = [] } = await chrome.storage.local.get('disabled');
  const { applied = {} } = await chrome.storage.session.get('applied');
  const { mods, problems } = await listMods();
  const errors = { ...problems };
  const runtime = await read(RUNTIME);
  const wanted = mods.filter((mod) => !disabled.includes(mod.id));
  const touched = new Map();

  for (const id of Object.keys(applied)) {
    if (wanted.some((mod) => mod.id === id)) continue;
    await unregister(id);
    await stopIn(await openTabs(applied[id].matches), id);
    delete applied[id];
  }
  for (const mod of wanted) {
    const { id, site, matches, files } = mod;
    try {
      const stamp = await stampOf(mod, runtime);
      if (applied[id]?.stamp !== stamp) {
        // Without a stamp the next round tries again.
        applied[id] = { stamp: null, site, matches, files };
        for (const tab of await start(mod)) touched.set(tab.id, tab);
        applied[id] = { stamp, site, matches, files, failure: null };
      }
      if (applied[id].failure) errors[id] = applied[id].failure;
    } catch (error) {
      errors[id] = error.message;
    }
  }
  await chrome.storage.session.set({ applied, errors });
  return [...touched.values()];
}

// Compares the mods that run in a tab with those that should, and writes down which of them failed.
async function look(tabId) {
  const { applied = {}, errors = {} } = await chrome.storage.session.get(['applied', 'errors']);
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!/^https?:/.test(tab?.url ?? '')) return;
  const { hostname } = new URL(tab.url);
  const here = Object.keys(applied).filter((id) => applied[id].stamp && covers(applied[id].site, hostname));
  const statesHere = async () => (await inTabs([tab], { func: () => globalThis.siteModsState ?? {} }))[0];

  let states = await statesHere();
  if (!states) return;
  // The Back button brings a page as it was left: a mod removed since then still runs there, a new one is missing.
  for (const id of Object.keys(states)) if (!applied[id]) await stopIn([tab], id);
  const missing = here.filter((id) => !states[id] && !applied[id].failure);
  for (const id of missing) await inTabs([tab], { files: [RUNTIME, ...applied[id].files] });
  if (missing.length) states = await statesHere();
  if (!states) return;

  for (const id of here) {
    const state = states[id] ?? 'Ошибка в коде, мод не запустился';
    applied[id].failure = state === 'started' ? null : state;
    if (applied[id].failure) errors[id] = applied[id].failure;
    else delete errors[id];
  }
  await chrome.storage.session.set({ applied, errors });
}

// Both jobs rewrite the same records, so they take turns.
let queue = Promise.resolve();
function inTurn(job) {
  const done = queue.then(job);
  queue = done.catch(() => {});
  return done;
}

export async function checkTab(tabId) {
  for (const delay of LOOKS) {
    await pause(delay);
    await inTurn(() => look(tabId));
  }
}

let running = null;
async function syncOnce() {
  for (const tab of await inTurn(applyChanges)) checkTab(tab.id);
}
export const sync = () => (running ??= syncOnce().finally(() => (running = null)));
