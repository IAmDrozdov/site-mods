// A made-up inFakt, on 1 January 2027 unless told otherwise, that behaves like the real one where it matters to the mod.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stand } from '#tests/stand.mjs';
import { EXTENSION } from '#tools/browser.mjs';
import { documents } from './fixtures.mjs';

const NEW_YEAR = '2027-01-01T10:00:00';
export const MAIN = 'sites/infakt.pl/monthly-invoices/main.js';

const clock = (now) => `const Real = Date, shift = new Real('${now}').getTime() - Real.now();
  window.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + shift); } static now() { return Real.now() + shift; } };`;
const html = (content) => `<!doctype html><meta charset="utf-8"><body style="font-family: sans-serif">${content}`;

const listPage = ({ signedIn }) => html(`<h1>Lista</h1>${signedIn ? '' : `<script>fetch('https://bff.infakt.pl/api/v3/session.json', { credentials: 'include' })
  .then((answer) => answer.status === 401 && location.assign('https://konto.infakt.pl/zaloguj'))</script>`}`);
const signInPage = () => html('<a href="https://app.infakt.pl/start/faktury">Zaloguj</a>');

const startPage = () => html(`<header><button data-variant="secondary" class="secondary"><span>Dodaj koszt</span></button>
  <div class="issue"><button class="primary"><span>Wystaw fakturę</span></button><button aria-label="Rodzaje dokumentów">…</button></div></header>
  <script>setTimeout(() => (document.querySelector('.issue button').__reactProps$fake = {}), 300)</script>`);

// The form of a copied invoice. An emptied quantity counts as 1, the next number is asked for again after every new layout.
const formPage = (invoice, { without, relapse, narrow }) => html(`<div id="root"></div><script>
  const invoice = ${JSON.stringify(invoice)}, without = '${without}';
  const root = document.querySelector('#root');
  const show = (date) => [date.getDate(), date.getMonth() + 1, date.getFullYear()].map((n) => String(n).padStart(2, '0')).join('.');
  const money = (cents) => (cents / 100).toFixed(2).replace('.', ',').replace(/\\B(?=(\\d{3})+,)/g, ' ');
  function mount() {
    const values = {
      client: { id: invoice.client_id },
      invoice_number: { number: '', format: 'n/m/r', mode: 'similar' },
      invoice_date: new Date(), payment_date: new Date(Date.now() + 14 * 864e5), sale_date: { sale_date: new Date(), invoice_date_kind: 'sale_date' },
      productsFormValues: { products: invoice.services.map((one) => ({ ...one, gross_price: one.net_price, tax_price: 0 })) },
    };
    const form = document.createElement('div');
    form.dataset.testid = 'invoice-form';
    root.replaceChildren(form);
    const $ = (selector) => form.querySelector(selector);
    const put = (selector, text) => { const field = $(selector); if (field) field.value = text; };
    const getValues = (path) => path.split('.').reduce((at, key) => at?.[key], values);
    const askNumber = () => setTimeout(() => values.invoice_number.mode === 'edit' || setValue('invoice_number', { ...values.invoice_number, number: '7/07/2027' }), 400);
    const setValue = (path, value) => {
      const keys = path.split('.');
      keys.slice(0, -1).reduce((at, key) => at[key], values)[keys.at(-1)] = value;
      render();
      if (path === 'invoice_date') askNumber(); // the other dates follow it only when the user picks it in the calendar
      if (path === 'invoice_number' && value.mode === 'edit' && ${relapse} && !window.relapsed) {
        window.relapsed = 1;
        setTimeout(() => setValue('payment_date', new Date(Date.now() + 14 * 864e5)), 400);
      }
    };
    const row = () => values.productsFormValues.products[0];
    function render() {
      const number = $('[data-testid="invoice-number"]');
      if (number.firstElementChild) number.firstElementChild.value = values.invoice_number.number;
      else number.textContent = 'Numer: ' + values.invoice_number.number;
      put('#invoice_date', show(values.invoice_date));
      put('#sale_date', show(values.sale_date.sale_date));
      put('#payment_date', show(values.payment_date));
      put('textarea[name="name"], .name', row().name);
      if (document.activeElement !== $('[data-testid="quantity"]')) put('[data-testid="quantity"]', row().quantity);
      put('[data-testid="unit_net_price"]', money(row().unit_net_price_before_discount));
      put('[data-testid="net_price"]', money(row().net_price));
    }
    function layout() {
      const old = $('.layout');
      const next = document.createElement('div');
      next.className = 'layout';
      next.innerHTML = '<div><h2 data-testid="form-title">Nowa faktura</h2></div><div class="card"><p data-testid="invoice-number">${narrow ? '<input>' : ''}</p>'
        + ['invoice_date', 'sale_date', 'payment_date'].filter((id) => id !== without).map((id) => '<input readonly id="' + id + '">').join('')
        + '${narrow ? '<input class="name">' : '<textarea name="name"></textarea>'}' + ['quantity', 'unit_net_price', 'net_price'].map((id) => '<input data-testid="' + id + '">').join('')
        + '<button id="send">Wyślij do KSeF</button><button id="save">Zapisz</button></div>';
      form.append(next);
      setTimeout(() => {
        old?.remove();
        $('#invoice_date').__reactFiber$fake = { memoizedProps: {}, return: { memoizedProps: { getValues, setValue }, return: null } };
        render();
        for (const button of form.querySelectorAll('button')) button.onclick = save;
      });
      askNumber();
    }
    const save = () => row().quantity > 0 ? fetch('https://bff.infakt.pl/api/v3/invoices.json', { method: 'POST' }) : (window.refused = (window.refused ?? 0) + 1);
    form.addEventListener('input', ({ target }) => {
      const number = Number(target.value.replace(/[^\\d,]/g, '').replace(',', '.'));
      if (target.dataset.testid === 'quantity') row().quantity = target.value === '' ? 1 : number;
      if (target.dataset.testid === 'unit_net_price') row().unit_net_price_before_discount = Math.round(number * 100);
      if (target.dataset.testid === 'net_price') row().unit_net_price_before_discount = Math.round(number * 100 / row().quantity);
      row().net_price = row().quantity * row().unit_net_price_before_discount;
      row().gross_price = row().net_price;
      render();
    });
    window.relayout = layout;
    window.values = values;
    window.setValue = setValue;
    layout();
  }
  window.remount = mount;
  setTimeout(mount, 200);
</script>`);

async function withExtension() {
  const mods = JSON.parse(await readFile(`${EXTENSION}/sites/mods.json`, 'utf8'));
  return stand({ files: { 'sites/mods.json': JSON.stringify(mods.filter((one) => one.mod === 'monthly-invoices')) } });
}

// Change a field of site before opening a page. close() fails when anything but GET has left the pages.
export async function fakeInfakt({ now = NEW_YEAR, launch = withExtension } = {}) {
  const s = await launch();
  const site = { signedIn: true, documents, without: '', relapse: false, narrow: false, failing: false, delay: 0 };
  const sent = [];
  await s.context.addInitScript(clock(now)); // not in the page itself: the mod starts before it
  s.context.on('request', (request) => request.method() === 'GET' || sent.push(`${request.method()} ${request.url()}`));
  await s.context.route(/infakt\.pl/, async (route) => {
    const { host, pathname } = new URL(route.request().url());
    const page = (body) => route.fulfill({ contentType: 'text/html; charset=utf-8', body });
    if (host === 'konto.infakt.pl') return page(signInPage());
    if (host === 'app.infakt.pl') {
      site.signedIn = true;
      return page(startPage());
    }
    const uuid = pathname.match(/uuid-[\w-]+/)?.[0];
    const found = site.documents.find((one) => one.uuid === uuid);
    if (host === 'front.infakt.pl') return page(uuid ? formPage(found, site) : listPage(site));
    const headers = { 'access-control-allow-origin': 'https://front.infakt.pl', 'access-control-allow-credentials': 'true' };
    if (!site.signedIn) return route.fulfill({ status: 401, headers, json: {} });
    if (site.failing) return route.fulfill({ status: 500, headers, json: {} });
    if (uuid && site.delay) await new Promise((resolve) => setTimeout(resolve, site.delay));
    return route.fulfill({ headers, json: uuid ? found : { entities: site.documents } });
  });

  const open = async (url) => {
    const tab = await s.context.newPage();
    await tab.goto(url);
    return tab;
  };
  const close = async () => {
    await s.close();
    assert.deepEqual(sent, [], 'nothing was saved or sent');
  };
  return { site, open, close, context: s.context, write: s.write };
}

export const addressOf = (n, month) => `https://front.infakt.pl/faktury#site-mods-invoice-${n}${month ? `-${month}` : ''}`;
export const note = (tab) => tab.locator('#monthly-invoices-note');
export const said = (tab, text) => note(tab).getByText(text).waitFor({ timeout: 9000 });
export const field = (tab, name) => tab.locator(`[data-testid="${name}"]`).inputValue();
export const dates = (tab) => tab.evaluate(() => ['invoice_date', 'sale_date', 'payment_date'].map((id) => document.getElementById(id)?.value));
