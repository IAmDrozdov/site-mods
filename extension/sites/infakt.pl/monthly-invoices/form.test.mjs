// How the mod fills the form of a made-up inFakt and looks after it.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { EXTENSION } from '#tools/browser.mjs';
import { addressOf, dates, fakeInfakt, field, MAIN, note, said } from './fake-site.mjs';
import { documents, FIXED, fixedInvoices, invoice, uuidOf, wording } from './fixtures.mjs';

let fake;
before(async () => (fake = await fakeInfakt()));
after(() => fake?.close());

test('the address of the first client leads to a filled form with the usual sum', async () => {
  const tab = await fake.open(addressOf(1));
  await said(tab, '1/01/2027: проверь и сохрани');
  assert.equal(new URL(tab.url()).pathname, `/podobna-faktura/vat/${uuidOf('1/12/2026')}`);
  assert.deepEqual(await dates(tab), ['01.01.2027', '31.12.2026', '15.01.2027']);
  assert.equal(await tab.locator('textarea').inputValue(), wording('2026-12-01', '2026-12-31'));
  assert.deepEqual([await field(tab, 'quantity'), await field(tab, 'net_price')], ['10', '5 000,00']);
  await tab.close();
});

test('an unusual last sum is not repeated, and the user is told about it', async () => {
  fake.site.documents = [invoice({ client: FIXED, month: 12, quantity: 10, price: 90000, currency: 'EUR' }), ...documents.filter((one) => one !== fixedInvoices[0])];
  const tab = await fake.open(addressOf(1));
  await said(tab, /В прошлый раз было 9.000,00 EUR/);
  assert.equal(await field(tab, 'net_price'), '5 000,00');
  fake.site.documents = documents;
  await tab.close();
});

test('until the form is filled the note asks not to save it', async () => {
  fake.site.delay = 1500;
  const tab = await fake.open(addressOf(1));
  await said(tab, /Пока не сохраняй/);
  assert.equal(await field(tab, 'net_price'), '5 000,00');
  await said(tab, '1/01/2027: проверь и сохрани');
  assert.equal(await tab.getByText('Пока не сохраняй').count(), 0);
  fake.site.delay = 0;
  await tab.close();
});

test('a value that inFakt puts back after the filling is filled again', async () => {
  fake.site.relapse = true;
  const tab = await fake.open(addressOf(2));
  await said(tab, 'x-1/01/2027: осталось вписать часы');
  assert.equal(await tab.evaluate(() => window.relapsed), 1);
  assert.deepEqual(await dates(tab), ['01.01.2027', '31.12.2026', '14.01.2027']);
  fake.site.relapse = false;
  await tab.close();
});

test('hours stay empty, marked and focused, and inFakt refuses to save without them', async () => {
  const tab = await fake.open(addressOf(2));
  await said(tab, 'x-1/01/2027: осталось вписать часы');
  assert.deepEqual(await dates(tab), ['01.01.2027', '31.12.2026', '14.01.2027']);
  const quantity = tab.locator('[data-testid="quantity"]');
  const marked = () => quantity.evaluate((one) => getComputedStyle(one).boxShadow !== 'none');
  assert.equal(await quantity.inputValue(), '');
  assert.equal(await quantity.evaluate((one) => one === document.activeElement), true);
  assert.equal(await marked(), true);
  await tab.click('#save');
  assert.equal(await tab.evaluate(() => window.refused), 1);

  await quantity.fill('150');
  await said(tab, 'x-1/01/2027: проверь и сохрани');
  assert.equal(await marked(), false);
  assert.equal(await field(tab, 'net_price'), '15 000,00');

  await quantity.fill('');
  await said(tab, 'x-1/01/2027: осталось вписать часы');
  await tab.click('#send');
  assert.equal(await tab.evaluate(() => window.refused), 2);
  await tab.close();
});

test('the layout for a narrow window is filled and checked, too', async () => {
  fake.site.narrow = true;
  const tab = await fake.open(addressOf(1));
  await said(tab, '1/01/2027: проверь и сохрани');
  assert.equal(await tab.locator('.name').inputValue(), wording('2026-12-01', '2026-12-31').replaceAll('\n', ''));
  fake.site.narrow = false;
  await tab.close();
});

test('a new layout keeps the note and the number, a new form is filled again', async () => {
  const tab = await fake.open(addressOf(2));
  await said(tab, 'x-1/01/2027');
  await tab.evaluate(() => relayout());
  await tab.waitForTimeout(800);
  assert.match(await tab.locator('[data-testid="invoice-number"]').textContent(), /x-1\/01\/2027/);
  assert.equal(await tab.evaluate(() => document.querySelector('.card').previousElementSibling.id), 'monthly-invoices-note');

  await tab.evaluate(() => remount());
  await tab.waitForFunction(() => values.invoice_number.number === 'x-1/01/2027', null, { timeout: 5000 });
  assert.deepEqual(await dates(tab), ['01.01.2027', '31.12.2026', '14.01.2027']);

  await tab.evaluate(() => {
    const Today = Date;
    window.Date = class extends Today { constructor(...a) { if (a.length) super(...a); else super(Today.now() + 864e5); } };
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await said(tab, /Дата инвойса уже прошла.*после 01\.01\.2027/);
  await tab.close();
});

test('an edited file of the mod does not touch what the user typed; leaving the form removes the note', async () => {
  const tab = await fake.open(addressOf(1));
  await said(tab, '1/01/2027');
  await tab.fill('[data-testid="net_price"]', '8000');
  await tab.evaluate(() => setValue('invoice_number', { number: '2/01/2027', mode: 'edit' }));
  await note(tab).evaluate((one) => (one.dataset.old = 'yes'));
  await fake.write(MAIN, `${await readFile(`${EXTENSION}/${MAIN}`, 'utf8')}\n// edited`);
  await tab.locator('#monthly-invoices-note:not([data-old])').waitFor({ timeout: 9000 });
  await said(tab, '1/01/2027');
  assert.equal(await field(tab, 'net_price'), '8 000,00');
  assert.equal(await tab.evaluate(() => values.invoice_number.number), '2/01/2027');

  await tab.evaluate(() => history.pushState(null, '', '/faktury'));
  await note(tab).waitFor({ state: 'detached' });
  await tab.close();
});
