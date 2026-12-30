// The invoices in a browser that has no extension, only a debugging port.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { dates, fakeInfakt, field, said } from './fake-site.mjs';
import { openInvoices } from './open.mjs';

let fake, port;
async function launch() {
  const profile = await mkdtemp(join(tmpdir(), 'site-mods-test-'));
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    args: ['--use-mock-keychain', '--password-store=basic', '--remote-debugging-port=0'],
  });
  [port] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n');
  const close = async () => {
    await context.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 5 });
  };
  return { context, close };
}
before(async () => (fake = await fakeInfakt({ launch })));
after(() => fake?.close());

const open = () => openInvoices({ port, month: '2026-12' });
const tabs = () => fake.context.pages().filter((one) => one.url().includes('infakt.pl'));
const tabOf = (n) => tabs().find((one) => one.url().endsWith(`#site-mods-invoice-${n}-2026-12`));

test('signed out it leaves one page to sign in on, and takes it away the next time', async () => {
  fake.site.signedIn = false;
  const { invoices } = await open();
  assert.deepEqual(invoices.map(({ n, signedOut }) => [n, signedOut]), [[1, true]]);
  assert.equal(tabs().length, 1);
  fake.site.signedIn = true;
});

test('an invoice that failed is prepared anew the next time', async () => {
  fake.site.failing = true;
  const { invoices } = await open();
  assert.deepEqual(invoices.map(({ note }) => note[0]), ['Инвойс не заполнен', 'Инвойс не заполнен']);
  fake.site.failing = false;
});

test('both forms are filled, and the mod lives on after the script has left', async () => {
  const { invoices } = await open();
  assert.deepEqual(invoices.map(({ note }) => note[0]), ['1/01/2027: проверь и сохрани', 'x-1/01/2027: осталось вписать часы']);
  assert.equal(tabs().length, 2);
  assert.deepEqual(await dates(tabOf(1)), ['01.01.2027', '31.12.2026', '15.01.2027']);
  await tabOf(2).locator('[data-testid="quantity"]').fill('168');
  await said(tabOf(2), 'x-1/01/2027: проверь и сохрани');
});

test('a second run keeps what the user typed and opens again only the form that lost the mod', async () => {
  await tabOf(1).reload();
  const { invoices } = await open();
  assert.deepEqual(invoices.map(({ earlier = false }) => earlier), [false, true]);
  assert.equal(tabs().length, 2);
  await said(tabOf(1), '1/01/2027: проверь и сохрани');
  assert.equal(await field(tabOf(2), 'quantity'), '168');
});

test('the tabs of others are left alone, and a dialog in one does not stop the run', async () => {
  const other = await fake.open('https://front.infakt.pl/faktury');
  const start = await fake.open('https://app.infakt.pl/start/faktury');
  const dialog = start.waitForEvent('dialog'); // nobody answers it
  start.evaluate(() => confirm('Wait')).catch(() => {});
  await dialog;
  const { invoices } = await open();
  assert.deepEqual(invoices.map(({ earlier }) => earlier), [true, true]);
  assert.equal(await field(tabOf(2), 'quantity'), '168');
  assert.deepEqual([other.isClosed(), start.isClosed()], [false, false]);
});

test('a browser that goes away is an error and not a silence', async () => {
  await tabOf(1).close();
  fake.site.delay = 3000;
  const failure = assert.rejects(open(), /closed the connection/);
  await fake.context.waitForEvent('page');
  await fake.close();
  fake = null;
  await failure;
});
