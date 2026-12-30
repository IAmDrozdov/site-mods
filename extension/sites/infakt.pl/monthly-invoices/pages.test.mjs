// The way to the form of a made-up inFakt: the button, signing in, and what stops the mod.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { addressOf, dates, fakeInfakt, note, said } from './fake-site.mjs';
import { documents, FIXED, invoice, uuidOf, wording } from './fixtures.mjs';

let fake;
before(async () => (fake = await fakeInfakt()));
after(() => fake?.close());

test('an invoice of this month is shown instead of making a second one', async () => {
  fake.site.documents = [invoice({ client: FIXED, month: 1, year: 2027, quantity: 10, price: 50000 }), ...documents];
  const tab = await fake.open(addressOf(1));
  await said(tab, 'Инвойс за декабрь 2026 уже есть');
  assert.equal(new URL(tab.url()).pathname, '/faktury');
  assert.equal(await note(tab).locator('a').getAttribute('href'), `https://front.infakt.pl/faktura/vat/${uuidOf('1/01/2027')}`);
  fake.site.documents = documents;
  await tab.close();
});

test('a missing field and a missing client are reported', async () => {
  fake.site.without = 'sale_date';
  const broken = await fake.open(addressOf(1));
  await said(broken, 'Инвойс заполнен не полностью');
  await said(broken, /Не заполнилось: дата продажи\./);
  fake.site.without = '';
  await broken.close();

  const third = await fake.open(addressOf(3));
  await said(third, 'Инвойс готовить не для кого');
  await third.close();
});

test('after signing in the tab returns to its invoice', async () => {
  fake.site.signedIn = false;
  const tab = await fake.open(addressOf(2));
  await tab.getByText('Zaloguj').click({ timeout: 9000 });
  await said(tab, 'x-1/01/2027');
  assert.equal(await tab.evaluate(() => window.name), '');
  await tab.close();
});

test('the button on the start page opens both invoices for the past month', async () => {
  const tab = await fake.open('https://app.infakt.pl/start/faktury');
  const button = tab.locator('#monthly-invoices button');
  await button.waitFor({ timeout: 9000 });
  assert.deepEqual(await tab.locator('#monthly-invoices').evaluate((one) => [one.firstChild.className, one.nextElementSibling.className]), ['secondary', 'issue']);
  assert.equal(await tab.locator('#monthly-invoices select').inputValue(), '2026-12');
  const [second] = await Promise.all([fake.context.waitForEvent('page'), button.click()]);
  await Promise.all([said(tab, '1/01/2027'), said(second, 'x-1/01/2027')]);
  await Promise.all([tab.close(), second.close()]);
});

test('at the end of December the button offers December and makes its invoices', async () => {
  const december = await fakeInfakt({ now: '2026-12-29T18:00:00' });
  const tab = await december.open('https://app.infakt.pl/start/faktury');
  const month = tab.locator('#monthly-invoices select');
  await month.waitFor({ timeout: 9000 });
  assert.deepEqual(await month.locator('option').allTextContents(), ['за декабрь', 'за ноябрь', 'за октябрь']);
  assert.equal(await month.inputValue(), '2026-12');
  const [second] = await Promise.all([december.context.waitForEvent('page'), tab.locator('#monthly-invoices button').click()]);
  await Promise.all([said(tab, '1/01/2027: проверь и сохрани'), said(second, 'x-1/01/2027: осталось вписать часы')]);
  assert.deepEqual(await dates(tab), ['01.01.2027', '31.12.2026', '15.01.2027']);
  assert.equal(await tab.locator('textarea').inputValue(), wording('2026-12-01', '2026-12-31'));
  await said(tab, /В KSeF его можно отправить не раньше 01\.01\.2027/);
  await second.close();

  await tab.goto('https://app.infakt.pl/start/faktury');
  await month.selectOption('2026-11');
  await tab.evaluate(() => {
    const Today = Date;
    window.Date = class extends Today { constructor(...a) { if (a.length) super(...a); else super(Today.now() + 864e5); } };
  });
  await tab.waitForTimeout(700);
  assert.equal(await month.inputValue(), '2026-11', 'midnight keeps the choice');
  const [other] = await Promise.all([december.context.waitForEvent('page'), tab.locator('#monthly-invoices button').click()]);
  await Promise.all([said(tab, 'Инвойс за ноябрь уже есть'), said(other, 'Инвойс за ноябрь уже есть')]);
  await december.close();
});

test('opened on 4 January, the December invoice is still dated 1 January', async () => {
  const monday = await fakeInfakt({ now: '2027-01-04T09:00:00' });
  const tab = await monday.open(addressOf(1));
  await said(tab, '1/01/2027: проверь и сохрани');
  assert.deepEqual(await dates(tab), ['01.01.2027', '31.12.2026', '15.01.2027']);
  await said(tab, /Дата инвойса уже прошла/);
  await monday.close();
});
