// A stand with conversations: a fake host.mjs that a test can answer for, and the usual moves in the popup.
import { chmod, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { register } from '../host/register.mjs';
import { mainFile, mod, openPopup, stand } from './stand.mjs';

// Stands in for host.mjs: writes down each message, starts threads thr_1, thr_2… and reports what the test says about them.
const program = (folder) => `#!${process.execPath}
const fs = require('node:fs');
const chunks = [];
process.stdin.on('data', (chunk) => {
  chunks.push(chunk);
  const all = Buffer.concat(chunks);
  if (all.length < 4 || all.length < 4 + all.readUInt32LE(0)) return;
  const message = JSON.parse(all.subarray(4).toString());
  const log = ${JSON.stringify(join(folder, 'log.jsonl'))};
  fs.appendFileSync(log, JSON.stringify(message) + '\\n');
  const started = fs.readFileSync(log, 'utf8').split('\\n').filter((line) => line.startsWith('{"type":"improve"') && !line.includes('"threadId"')).length;
  const threads = JSON.parse(fs.readFileSync(${JSON.stringify(join(folder, 'threads.json'))}, 'utf8'));
  const answers = {
    improve: message.text === 'сломайся' ? { error: 'bb: нет связи' } : { threadId: message.threadId ?? 'thr_' + started },
    status: threads[message.threadId] ?? { state: 'working', output: 'Смотрю меню' },
    open: {},
    forget: {},
  };
  const body = Buffer.from(JSON.stringify(answers[message.type]));
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length);
  process.stdout.write(Buffer.concat([head, body]), () => process.exit(0));
});
`;

const until = async (look, what) => {
  for (let i = 0; i < 100; i++) {
    const found = await look();
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Never happened: ${what}`);
};

// entries are lines of mods.json; every mod gets a working file.
export async function chatStand(url, entries) {
  const writeMods = async (write, list) => {
    for (const one of list) await write(mainFile(`${one.site}/${one.mod}`), mod(`${one.site}/${one.mod}`, one.mod));
    await write('sites/mods.json', JSON.stringify(list));
  };
  const files = {};
  await writeMods((path, text) => (files[path] = text), entries);
  const s = await stand({
    files,
    prepare: async ({ folder, profile }) => {
      const file = join(folder, 'fake-host.cjs');
      await writeFile(join(folder, 'threads.json'), '{}');
      await writeFile(join(folder, 'log.jsonl'), '');
      await writeFile(file, program(folder));
      await chmod(file, 0o755);
      await register(profile, file);
    },
  });
  const page = await s.context.newPage();
  await page.goto(url);

  const threads = {};
  const sent = async (type) =>
    (await readFile(join(s.folder, 'log.jsonl'), 'utf8')).split('\n').filter(Boolean).map(JSON.parse).filter((one) => one.type === type);
  const it = {
    s,
    page,
    popup: await openPopup(s.context, s.worker, page),
    sent,
    async report(id, state, output, modId) {
      threads[id] = { state, output, mod: modId };
      await writeFile(join(s.folder, 'threads.json'), JSON.stringify(threads));
    },
    arrived: (wanted) =>
      until(
        async () => (await sent(wanted.type ?? 'improve')).find((one) => Object.keys(wanted).every((key) => one[key] === wanted[key])),
        `${JSON.stringify(wanted)} reaches the host`,
      ),
    badge: (text) => until(async () => (await s.worker.evaluate(() => chrome.action.getBadgeText({}))) === text, `badge ${text}`),
    setMods: (list) => writeMods(s.write, list),
    row: (title) => it.popup.locator('.fold', { has: it.popup.locator('.title', { hasText: title }) }),
    opened: () => it.popup.locator('.fold:has([aria-expanded="true"])'),
    titles: () => it.popup.locator('.title').allTextContents(),
    async ask(text) {
      await page.bringToFront();
      await it.opened().locator('textarea').fill(text);
      await it.opened().locator('.main').click();
    },
    async reopen() {
      await it.popup.close();
      it.popup = await openPopup(s.context, s.worker, page);
      await it.popup.locator('.fold.add').waitFor();
    },
  };
  return it;
}
