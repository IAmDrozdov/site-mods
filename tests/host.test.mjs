import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmod, cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

// The real host.mjs in a temporary folder with a fake bb that writes down its arguments and input.
const fakeBb = (log) => `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
const input = args.includes('-') ? fs.readFileSync(0, 'utf8') : '';
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, input }) + '\\n');
const status = { thr_busy: 'active', thr_idle: 'idle', thr_named: 'idle', thr_bad: 'error' }[args[2]];
const answers = {
  spawn: { id: 'thr_new', status: 'starting' },
  tell: { threadId: args[2], ok: true },
  show: { thread: { id: args[2], status } },
  output: { output: args[2] === 'thr_named' ? 'Меню ждёт.\\nПроверь.\\n\\nmod: shop.com/menu\\n' : 'текст' },
};
if (args[2] === 'thr_gone') {
  console.log(JSON.stringify({ ok: false, error: { code: 'x', message: 'Thread not found' } }));
  process.exit(1);
}
console.log(JSON.stringify(answers[args[1]]));
`;

let root;
let log;
const calls = async () => (await readFile(log, 'utf8')).trim().split('\n').map(JSON.parse);
const ask = (message) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [join(root, 'host/host.mjs')]);
    const chunks = [];
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.on('close', () => resolve(JSON.parse(Buffer.concat(chunks).subarray(4))));
    const body = Buffer.from(JSON.stringify(message));
    const head = Buffer.alloc(4);
    head.writeUInt32LE(body.length);
    child.stdin.write(Buffer.concat([head, body]));
  });
const request = { type: 'improve', chat: 'shop.com_a1', site: 'shop.com', url: 'https://shop.com/', title: 'Shop', text: '--help и $(whoami)', model: 'opus', mods: [{ id: 'shop.com/menu', title: 'Меню' }] };

before(async () => {
  root = await mkdtemp(join(tmpdir(), 'site-mods-host-'));
  log = join(root, 'log.jsonl');
  await cp(fileURLToPath(new URL('../host', import.meta.url)), join(root, 'host'), { recursive: true });
  await writeFile(join(root, 'bb'), fakeBb(log));
  await chmod(join(root, 'bb'), 0o755);
  await writeFile(join(root, 'host/config.json'), JSON.stringify({ bb: join(root, 'bb'), project: 'proj_1' }));
});
after(() => rm(root, { recursive: true, force: true }));

test('a new request starts a thread; the words of the user travel as input, not as options', async () => {
  const page = { html: '<html>cart</html>', screen: Buffer.from('jpeg').toString('base64') };
  assert.deepEqual(await ask({ ...request, page }), { threadId: 'thr_new' });
  const { args, input } = (await calls()).at(-1);
  const option = (name) => args[args.indexOf(name) + 1];
  assert.deepEqual(args.slice(0, 2), ['thread', 'spawn']);
  assert.equal(option('--project'), 'proj_1');
  assert.equal(option('--model'), 'opus');
  assert.equal(option('--reasoning-level'), 'xhigh');
  assert.equal(option('--title'), 'shop.com: --help и $(whoami)');
  assert.match(input, /--help и \$\(whoami\)/);
  assert.match(input, /extension\/sites\/shop\.com\/menu\/ \(Меню\)/);
  assert.match(input, /\.snapshots\/shop\.com_a1\/page\.html/);
  assert.equal(await readFile(join(root, '.snapshots/shop.com_a1/page.html'), 'utf8'), '<html>cart</html>');
  assert.equal((await stat(join(root, '.snapshots/shop.com_a1/page.html'))).mode & 0o777, 0o600);
});

test('the next request goes to the same thread', async () => {
  assert.deepEqual(await ask({ ...request, threadId: 'thr_idle', page: null }), { threadId: 'thr_idle' });
  const { args, input } = (await calls()).at(-1);
  assert.deepEqual(args.slice(0, 3), ['thread', 'tell', 'thr_idle']);
  assert.match(input, /did not attach the page/);
});

test('bb statuses become working, done and failed', async () => {
  assert.deepEqual(await ask({ type: 'status', threadId: 'thr_busy' }), { state: 'working', output: 'текст' });
  assert.deepEqual(await ask({ type: 'status', threadId: 'thr_idle' }), { state: 'done', output: 'текст' });
  assert.equal((await ask({ type: 'status', threadId: 'thr_bad' })).state, 'failed');
  assert.match((await ask({ type: 'status', threadId: 'thr_gone' })).error, /Thread not found/);
});

test('the line that names the mod is read and not shown', async () => {
  assert.deepEqual(await ask({ type: 'status', threadId: 'thr_named' }), { state: 'done', output: 'Меню ждёт.\nПроверь.', mod: 'shop.com/menu' });
});

test('the agent is told which mod the conversation is about and what the others do', async () => {
  await ask({ ...request, page: null });
  const alone = (await calls()).at(-1).input;
  assert.match(alone, /This conversation has no mod yet/);
  assert.doesNotMatch(alone, /Other agents/);
  await ask({ ...request, page: null, mod: 'shop.com/menu', others: [{ text: 'спрячь\nбаннер' }, { mod: 'shop.com/cart', text: 'корзина' }] });
  const { input } = (await calls()).at(-1);
  assert.match(input, /This conversation is about extension\/sites\/shop\.com\/menu\//);
  assert.match(input, /- "спрячь баннер"\n- extension\/sites\/shop\.com\/cart\/: "корзина"/);
});

test('the agent is sent to private/ for a mod that lives there', async () => {
  await mkdir(join(root, 'extension/private/shop.com/menu'), { recursive: true });
  await ask({ ...request, page: null, mod: 'shop.com/menu', others: [{ mod: 'shop.com/cart', text: 'корзина' }] });
  await rm(join(root, 'extension'), { recursive: true });
  const { input } = (await calls()).at(-1);
  assert.match(input, /- extension\/private\/shop\.com\/menu\/ \(Меню\)/);
  assert.match(input, /This conversation is about extension\/private\/shop\.com\/menu\/:/);
  assert.match(input, /- extension\/sites\/shop\.com\/cart\/: "корзина"/);
});

test('a new conversation deletes the saved page', async () => {
  assert.deepEqual(await ask({ type: 'forget', chat: 'shop.com_a1' }), {});
  await assert.rejects(stat(join(root, '.snapshots/shop.com_a1')));
});

test('bad messages never reach bb', async () => {
  const before = (await calls()).length;
  for (const bad of [
    { ...request, site: '../../etc' },
    { ...request, model: '--permission-mode' },
    { ...request, mods: [{ id: '../host/x', title: 'x' }] },
    { ...request, threadId: '--help' },
    { ...request, chat: 'shop.com_../..' },
    { ...request, mod: '../../host' },
    { type: 'forget', chat: '..' },
    { type: 'forget', chat: '' },
    { type: 'constructor' },
  ]) {
    assert.ok((await ask(bad)).error, JSON.stringify(bad));
  }
  assert.equal((await calls()).length, before);
});
