// Chrome keeps running the worker it once loaded, whatever happens to its files. This reloads the extension when they change.
import { allChats, isSending } from './chats.js';
import { read } from './registry.js';
import { hash } from './sync.js';

// Covers the manifest, background.js and everything it imports; null while some of them cannot be read.
async function stampOnDisk() {
  try {
    const codes = [await read('manifest.json')];
    const names = ['background.js'];
    for (const name of names) {
      const code = await read(`core/${name}`);
      codes.push(code);
      for (const [, next] of code.matchAll(/ from '\.\/([a-z-]+\.js)'/g)) if (!names.includes(next)) names.push(next);
    }
    return await hash(JSON.stringify(codes));
  } catch {
    return null;
  }
}

const loadedStamp = async () => (await chrome.storage.local.get('workerStamp')).workerStamp;
const remember = (stamp) => chrome.storage.local.set({ workerStamp: stamp });

async function reload(stamp) {
  // A request on its way to bb would be lost.
  if ((await allChats()).some(isSending)) return false;
  // Written first, so that a worker that cannot start is not reloaded forever.
  await remember(stamp);
  chrome.runtime.reload();
  return true;
}

// For the moment Chrome has loaded the extension anew, by itself or by the reload button.
export async function rememberLoaded() {
  const stamp = await stampOnDisk();
  if (stamp) await remember(stamp);
}

let previous = null;

// For the worker, every round. Several files may be saved one after another, so two rounds must see the same.
export async function reloadIfChanged() {
  const [loaded, stamp] = [await loadedStamp(), await stampOnDisk()];
  const isSettled = stamp && stamp === previous;
  previous = stamp;
  if (!loaded && stamp) await remember(stamp);
  return Boolean(loaded && isSettled && stamp !== loaded) && reload(stamp);
}

// For the popup, which Chrome reads from disk on every opening: helps a worker that is broken or older than this file.
export async function rescueWorker() {
  const stamp = await stampOnDisk();
  return Boolean(stamp && stamp !== (await loadedStamp())) && reload(stamp);
}
