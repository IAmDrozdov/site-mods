// Prepares the invoices in a browser without the extension, over its debugging port, and prints what the mod says about each:
// node open.mjs --port 9222 [--month 2026-12]. Without a month it takes the past one. Saving and sending stay with the user.
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

const HOME = 'https://front.infakt.pl/faktury#site-mods-invoice-';
const FILES = ['../../../core/runtime.js', './plan.js', './main.js'];
const PATIENCE = 60_000; // ms for one invoice
const ANSWER = 5000; // ms for a page to answer; one with an open dialog never does
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function pastMonth(today = new Date()) {
  const date = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

// A bare connection: a testing library would attach itself to every tab, also to those of others.
async function connect(port) {
  const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const socket = new WebSocket(webSocketDebuggerUrl);
  const waiting = new Map();
  let last = 0;
  socket.addEventListener('message', ({ data }) => {
    const { id, result, error } = JSON.parse(data);
    const { resolve, reject } = waiting.get(id) ?? {};
    waiting.delete(id);
    if (error) reject?.(new Error(error.message));
    else resolve?.(result);
  });
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve);
    socket.addEventListener('error', () => reject(new Error(`No answer from port ${port}`)));
  });
  const lost = new Error('The browser has closed the connection');
  socket.addEventListener('close', () => {
    for (const { reject } of waiting.values()) reject(lost);
  });
  const call = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      if (socket.readyState !== WebSocket.OPEN) return reject(lost);
      waiting.set(++last, { resolve, reject });
      socket.send(JSON.stringify({ id: last, method, params, sessionId }));
    });
  return { call, close: () => socket.close() };
}

async function attach(call, targetId) {
  const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true });
  const page = (method, params) => call(method, params, sessionId);
  // Null when the page does not answer: it is on its way to another address, or a dialog is open.
  async function look() {
    const expression = `({
      host: location.host,
      name: window.name,
      note: document.querySelector('#monthly-invoices-note')?.innerText ?? '',
      isFilled: Boolean(document.querySelector('[data-testid="invoice-form"]')?.dataset.filledFor),
    })`;
    const answer = page('Runtime.evaluate', { expression, returnByValue: true }).then(({ result }) => result.value ?? null, () => null);
    return Promise.race([answer, new Promise((resolve) => setTimeout(resolve, ANSWER, null).unref())]);
  }
  return { page, look, detach: () => call('Target.detachFromTarget', { sessionId }).catch(() => {}) };
}

const linesOf = (note) => note.split('\n').map((line) => line.trim()).filter(Boolean);
const isReady = (note) => note && !/^(Заполняю|Войди)/.test(note);
const isUsers = ({ isFilled, note }) => isFilled || note.startsWith('Инвойс заполнен не полностью'); // may hold what the user typed

export async function openInvoices({ port, month = pastMonth(), count = 2 }) {
  const mod = (await Promise.all(FILES.map((file) => readFile(new URL(file, import.meta.url), 'utf8')))).join('\n');
  const source = `if (window === top && /(^|\\.)infakt\\.pl$/.test(location.hostname)) {\n${mod}\n}`;
  const { call, close } = await connect(port);

  // What an earlier run left. A form the user may have typed in stays; one that failed or lost the mod shows the old invoice.
  async function findPrepared() {
    const prepared = new Map();
    const { targetInfos } = await call('Target.getTargets');
    for (const { targetId, type, url } of targetInfos) {
      const [, n, of] = url.match(/^https:\/\/front\.infakt\.pl\/.*#site-mods-invoice-(\d)-(.+)$/) ?? [];
      const isOurs = of === month;
      const mayBeSignIn = /^https:\/\/(konto\.infakt\.pl\/|app\.infakt\.pl\/start)/.test(url);
      if (type !== 'page' || !(isOurs || mayBeSignIn)) continue;
      const tab = await attach(call, targetId);
      const seen = await tab.look();
      await tab.detach();
      if (isOurs && !seen) prepared.set(Number(n), { url, error: 'The tab does not answer, a dialog may be open in it' });
      else if (isOurs && isUsers(seen)) prepared.set(Number(n), { url, note: linesOf(seen.note) });
      else if (isOurs || seen?.name.startsWith('site-mods-invoice-')) await call('Target.closeTarget', { targetId });
    }
    return prepared;
  }

  async function prepare(n) {
    const { targetId } = await call('Target.createTarget', { url: 'about:blank', background: true });
    const tab = await attach(call, targetId);
    await tab.page('Page.enable');
    await tab.page('Page.addScriptToEvaluateOnNewDocument', { source });
    await tab.page('Page.navigate', { url: `${HOME}${n}-${month}` });
    let seen;
    for (const end = Date.now() + PATIENCE; Date.now() < end; await pause(250)) {
      seen = (await tab.look()) ?? seen;
      if (seen?.host === 'konto.infakt.pl' || isReady(seen?.note)) break;
    }
    await tab.detach(); // the mod stays in the page until the page is loaded again
    const { targetInfos } = await call('Target.getTargets');
    const { url } = targetInfos.find((one) => one.targetId === targetId) ?? { url: '' };
    if (seen?.host === 'konto.infakt.pl') return { n, signedOut: true, url };
    return isReady(seen?.note) ? { n, url, note: linesOf(seen.note) } : { n, url, error: 'The mod has not answered' };
  }

  try {
    const prepared = await findPrepared();
    const invoices = [];
    for (let n = 1; n <= count; n++) {
      invoices.push(prepared.has(n) ? { n, ...prepared.get(n), earlier: true } : await prepare(n));
      if (invoices.at(-1).signedOut) break; // one sign-in page is enough
    }
    return { month, invoices };
  } finally {
    close();
  }
}

if (import.meta.main) {
  const { port, month } = parseArgs({ options: { port: { type: 'string' }, month: { type: 'string' } } }).values;
  if (!port || (month && !/^20\d\d-(0[1-9]|1[0-2])$/.test(month))) throw new Error('Usage: node open.mjs --port 9222 [--month 2026-12]');
  console.log(JSON.stringify(await openInvoices({ port, month }), null, 2));
}
