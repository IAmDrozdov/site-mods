// A copy of the extension in a temporary folder, so tests can edit its files, and a browser with fake sites.
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { EXTENSION, launch, untilSynced } from '../tools/browser.mjs';

export async function stand({ files = {}, prepare = async () => {} } = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'site-mods-test-'));
  const extension = join(folder, 'extension');
  const profile = join(folder, 'profile');
  await cp(EXTENSION, extension, { recursive: true });
  const write = async (path, text) => {
    await mkdir(dirname(join(extension, path)), { recursive: true });
    await writeFile(join(extension, path), text);
  };
  for (const folder of ['sites', 'private']) await write(`${folder}/mods.json`, '[]');
  for (const [path, text] of Object.entries(files)) await write(path, text);
  await mkdir(profile);
  await prepare({ folder, profile });

  const { context, worker } = await launch({ profile, extension });
  await context.route(/^https?:/, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>Fake</title><h1>Fake site</h1><input value="secret-value"><textarea>secret-text</textarea><script>/* secret-script */</script>' }),
  );
  await untilSynced(worker);
  const close = async () => {
    await context.close();
    await rm(folder, { recursive: true, force: true });
  };
  return { folder, context, worker, write, close };
}

export const mainFile = (id) => `sites/${id}/main.js`;

export const mod = (id, text) =>
  `defineMod('${id}', ({ css, onStop }) => {
  css('h1 { color: rgb(1, 2, 3); }');
  const mark = document.createElement('p');
  mark.className = 'mark';
  mark.textContent = '${text}';
  document.body.append(mark);
  onStop(() => mark.remove());
});
`;

export async function openPopup(context, worker, page) {
  const tabId = await worker.evaluate(async (url) => (await chrome.tabs.query({ url }))[0].id, `${new URL(page.url()).origin}/*`);
  const popup = await context.newPage();
  await popup.addInitScript((id) => {
    chrome.tabs.query = async () => [await chrome.tabs.get(id)];
  }, tabId);
  await popup.goto(new URL('popup.html', worker.url()).href);
  return popup;
}

export const list = (...ids) =>
  JSON.stringify(ids.map((id) => ({ site: id.split('/')[0], mod: id.split('/')[1], title: `Мод ${id}` })));

export const marks = (page) => page.locator('.mark').allTextContents();
export const untilMarks = (page, ...texts) =>
  page.waitForFunction(
    (wanted) => JSON.stringify([...document.querySelectorAll('.mark')].map((node) => node.textContent).sort()) === wanted,
    JSON.stringify(texts.sort()),
    { timeout: 8000 },
  );

export const errorsOf = ({ worker }) => worker.evaluate(async () => (await chrome.storage.session.get('errors')).errors ?? {});
export async function untilErrors(s, ...ids) {
  const wanted = ids.sort().join();
  let seen;
  for (let i = 0; i < 80; i++) {
    seen = Object.keys(await errorsOf(s)).sort().join();
    if (seen === wanted) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(seen, wanted);
}
