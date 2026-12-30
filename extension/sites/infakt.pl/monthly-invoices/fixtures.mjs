// Made-up clients and invoices in the format of inFakt's own API.

export const uuidOf = (number) => `uuid-${number.replaceAll('/', '-')}`;

const day = (year, month, date) => new Date(Date.UTC(year, month - 1, date)).toISOString().slice(0, 10);
const dotted = (iso) => iso.split('-').reverse().join('.');

export const wording = (first, last) => `Prace ogrodowe ${dotted(first)}-\n${dotted(last)}/ Garden works\n${dotted(first)}-${dotted(last)}`;

// An invoice issued in the given month for the month before it.
export function invoice({ client, prefix = '', month, year = 2026, date = 1, term = 14, quantity, price, currency = 'PLN', ...more }) {
  const first = day(year, month - 1, 1);
  const last = day(year, month, 0);
  const number = `${prefix}1/${String(month).padStart(2, '0')}/${year}`;
  return {
    uuid: uuidOf(number),
    kind: 'vat',
    number,
    client_id: client,
    currency,
    invoice_date: day(year, month, date),
    sale_date: last,
    payment_date: day(year, month, date + term),
    net_price: quantity * price,
    services: [{ name: wording(first, last), quantity, unit: 'szt.', unit_net_price: price, unit_net_price_before_discount: price, net_price: quantity * price }],
    ...more,
  };
}

export const FIXED = 11; // the same sum every month
export const HOURLY = 12; // hours change every month

const MONTHS = [12, 11, 10, 9, 8, 7, 6];
export const fixedInvoices = MONTHS.map((month) => invoice({ client: FIXED, month, quantity: 10, price: 50000, currency: 'EUR' }));
export const hourlyInvoices = MONTHS.map((month, i) => invoice({ client: HOURLY, prefix: 'x-', month, term: 13, quantity: [150, 170, 170, 160, 180, 160, 150][i], price: 10000 }));
const other = [
  { uuid: 'uuid-own', kind: 'internal_evidence', number: 'IN/1/11/2026', client_id: null, invoice_date: '2026-11-20', payment_date: null },
  invoice({ client: 5, prefix: 'once-', month: 11, quantity: 1, price: 100 }),
];
export const documents = [...fixedInvoices, ...hourlyInvoices, ...other];
