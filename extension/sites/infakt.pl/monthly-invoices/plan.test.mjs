import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadPart } from '#tests/part.mjs';
import { documents, FIXED, fixedInvoices, HOURLY, hourlyInvoices, invoice, wording } from './fixtures.mjs';

const { isoDay, monthsBefore, periodOf, nameOf, monthsToOffer, usual, regularClients, withPeriod, planInvoice } = loadPart(new URL('./plan.js', import.meta.url));
const NEW_YEAR = '2027-01-01';
const numbers = documents.map((one) => one.number);
const DECEMBER = { month: '2026-12', first: '2026-12-01', last: '2026-12-31' };
const plan = (invoices, { taken = numbers, period = DECEMBER } = {}) => planInvoice(invoices.slice(0, 6), taken, period);

test('months are counted across a year and in February', () => {
  assert.equal(monthsBefore('2027-01-01', 1), '2026-12');
  assert.equal(monthsBefore('2027-01-31', 0), '2027-01');
  assert.equal(monthsBefore('2026-12-05', -1), '2027-01');
  assert.deepEqual(periodOf('2026-12'), DECEMBER);
  assert.equal(periodOf('2027-02').last, '2027-02-28');
  assert.equal(periodOf('2028-02').last, '2028-02-29');
  assert.equal(isoDay(new Date(2027, 0, 1, 0, 5)), NEW_YEAR);
});

test('late in a month it is offered itself, early the past one', () => {
  assert.deepEqual(monthsToOffer('2026-12-29'), { months: ['2026-12', '2026-11', '2026-10'], suggested: '2026-12' });
  assert.deepEqual(monthsToOffer(NEW_YEAR), { months: ['2027-01', '2026-12', '2026-11'], suggested: '2026-12' });
  assert.equal(nameOf('2026-12', '2026-12-29'), 'декабрь');
  assert.equal(nameOf('2026-12', NEW_YEAR), 'декабрь 2026');
});

test('regular clients come in a fixed order; one-off clients and other papers are left out', () => {
  assert.deepEqual(regularClients(documents, NEW_YEAR, DECEMBER).map(({ id }) => id), [FIXED, HOURLY]);
  assert.deepEqual(regularClients([...documents].reverse(), NEW_YEAR, DECEMBER).map(({ id }) => id), [FIXED, HOURLY]);
  const [fixed] = regularClients(documents, NEW_YEAR, DECEMBER);
  assert.equal(fixed.issued, undefined);
  assert.deepEqual(fixed.recent.map(({ number }) => number), fixedInvoices.slice(0, 6).map(({ number }) => number));
});

test('a client stays regular over one missed month, not over a long break', () => {
  assert.equal(regularClients(fixedInvoices, '2027-02-01', periodOf('2027-01')).length, 1);
  assert.equal(regularClients(fixedInvoices, '2027-03-01', periodOf('2027-02')).length, 0);
});

test('December can be invoiced in December, and is not offered again on 1 January', () => {
  const late = '2026-12-29';
  const [fixed, hourly] = regularClients(documents, late, DECEMBER);
  assert.equal(fixed.issued, undefined);
  assert.equal(fixed.recent[0].number, '1/12/2026');
  const planned = plan(fixed.recent);
  assert.equal(planned.number, '1/01/2027');
  assert.equal(plan(hourly.recent).number, 'x-1/01/2027');
  assert.deepEqual(planned.names, [wording(DECEMBER.first, DECEMBER.last)]);
  assert.deepEqual([planned.invoiceDate, planned.paymentDate], [NEW_YEAR, '2027-01-15']);
  assert.deepEqual(planned.problems, []);

  const early = { ...fixedInvoices[0], number: '1/01/2027', invoice_date: NEW_YEAR, sale_date: DECEMBER.last };
  assert.equal(regularClients([early, ...documents], NEW_YEAR, DECEMBER)[0].issued, early);
  assert.equal(regularClients([early, ...documents], '2027-02-01', periodOf('2027-01'))[0].issued, undefined);
});

test('a month that has its invoice is noticed', () => {
  const [fixed] = regularClients(documents, '2026-12-29', periodOf('2026-11'));
  assert.equal(fixed.issued.number, '1/12/2026');
});

test('an invoice made by hand whose text names the month brings a warning', () => {
  const byHand = invoice({ client: FIXED, month: 1, year: 2027, date: 2, quantity: 10, price: 50000, sale_date: '2027-01-02' });
  const [fixed] = regularClients([byHand, ...documents], '2027-01-03', DECEMBER);
  assert.equal(fixed.issued, undefined);
  assert.match(plan(fixed.recent).problems.join(), /Этот период уже есть в инвойсе 1\/01\/2027/);
});

test('an invoice is dated the first day after its month, weekends and holidays included', () => {
  const dated = (month) => plan(fixedInvoices, { period: periodOf(month) });
  assert.equal(dated('2026-12').invoiceDate, '2027-01-01');
  assert.equal(dated('2027-02').invoiceDate, '2027-03-01');
  assert.deepEqual([dated('2027-04').invoiceDate, dated('2027-04').number], ['2027-05-01', '1/05/2027']);
});

test('the number keeps the prefix of the client and starts from one', () => {
  assert.equal(plan(fixedInvoices).number, '1/01/2027');
  assert.equal(plan(hourlyInvoices).number, 'x-1/01/2027');
  assert.equal(plan(hourlyInvoices, { taken: ['x-1/01/2027'] }).number, 'x-2/01/2027');
  const odd = plan([{ ...fixedInvoices[0], number: 'FV 2027' }]);
  assert.equal(odd.number, null);
  assert.equal(odd.problems.length, 1);
});

test('both periods of the description become the past month, whatever was mistyped before', () => {
  const right = wording(DECEMBER.first, DECEMBER.last);
  assert.deepEqual(plan(fixedInvoices).names, [right]);
  assert.equal(withPeriod('Prace ogrodowe 01.05.2026-\n31.05.2026/ Garden works\n01.062026-30.06.2026', DECEMBER), right);
  assert.equal(withPeriod('Garden works', DECEMBER), null);
  assert.equal(withPeriod('Garden works 01.05.2026', DECEMBER), null);
  assert.equal(withPeriod('Garden works 2026, 01.05.2026-31.05.2026', DECEMBER), null);
  assert.equal(plan([invoice({ client: 1, month: 12, quantity: 1, price: 1, services: [{ name: 'Garden works', quantity: 1 }] })]).problems.length, 1);
});

test('the payment term is the usual one, not the last one', () => {
  assert.equal(plan(fixedInvoices).paymentDate, '2027-01-15');
  assert.equal(plan(hourlyInvoices).paymentDate, '2027-01-14');
  assert.equal(plan([invoice({ client: FIXED, month: 12, term: 5, quantity: 10, price: 50000 }), ...fixedInvoices.slice(1)]).term, 14);
});

test('hours are left to the user, a steady quantity is not', () => {
  const hourly = plan(hourlyInvoices);
  assert.equal(hourly.hours, true);
  assert.deepEqual(hourly.item, { quantity: null, price: 10000, total: 0 });
  assert.equal(hourly.lastItem.quantity, 150);
  assert.equal(plan(fixedInvoices).hours, false);
  assert.equal(plan(fixedInvoices.slice(0, 2)).hours, true, 'two invoices are too few to call a quantity steady');
});

test('one unusual month does not become the next price, a second one does', () => {
  const at = (month, price) => invoice({ client: FIXED, month, quantity: 10, price });
  const old = [10, 9, 8, 7].map((month) => at(month, 50000));
  assert.deepEqual(plan([at(12, 90000), at(11, 50000), ...old]).item, { quantity: 10, price: 50000, total: 500000 });
  assert.equal(plan([at(12, 90000), at(11, 50000), ...old]).lastItem.total, 900000);
  assert.equal(plan([at(12, 60000), at(11, 60000), ...old]).item.price, 60000);
  assert.equal(usual([3, 2, 1]), 3);
});

test('an unusual last price is not taken for the hours either', () => {
  const special = { ...hourlyInvoices[0], services: [{ ...hourlyInvoices[0].services[0], unit_net_price_before_discount: 90000 }] };
  const planned = plan([special, ...hourlyInvoices.slice(1)]);
  assert.equal(planned.item.price, 10000);
  assert.equal(planned.lastItem.price, 90000);
});

test('an invoice with several items is copied with a warning', () => {
  const two = { ...fixedInvoices[0], services: [fixedInvoices[0].services[0], fixedInvoices[0].services[0]] };
  const planned = plan([two]);
  assert.equal(planned.names.length, 2);
  assert.equal(planned.item, undefined);
  assert.equal(planned.problems.length, 1);
});
