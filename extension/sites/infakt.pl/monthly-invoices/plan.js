// Works out the invoice for a month from the client's previous ones. Days are 'YYYY-MM-DD', months 'YYYY-MM', money is in cents, lists are newest first.
definePart('infakt.pl/monthly-invoices/plan', () => {
  const RECENT = 6; // invoices that show what is usual for a client
  const REGULAR = { months: 3, atLeast: 2 }; // invoiced in two months, counting back three from now
  const OFFERED = 3; // months to choose from
  const NAMES = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
  const NUMBER = /^(.*?)(\d+)\/(\d{2})\/(\d{4})$/; // prefix, counter, month, year
  const DATE = /\d{2}\.\d{2}\.?\d{4}/g; // the second dot gets lost when typed by hand

  const pad = (n) => String(n).padStart(2, '0');
  const isoDay = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const utc = (day) => new Date(`${day}T00:00:00Z`);
  const shift = (day, days) => new Date(utc(day).getTime() + days * 864e5).toISOString().slice(0, 10);
  const daysBetween = (from, to) => Math.round((utc(to) - utc(from)) / 864e5);
  const dotted = (day) => day.split('-').reverse().join('.');
  const monthIndex = (day) => Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7));

  const monthsBefore = (day, n) => {
    const index = monthIndex(day) - 1 - n;
    return `${Math.floor(index / 12)}-${pad((index % 12) + 1)}`;
  };
  const periodOf = (month) => ({ month, first: `${month}-01`, last: shift(`${monthsBefore(month, -1)}-01`, -1) });
  const nameOf = (month, today) => NAMES[Number(month.slice(5)) - 1] + (month.slice(0, 4) === today.slice(0, 4) ? '' : ` ${month.slice(0, 4)}`);

  // In the second half of a month it is this month that waits for its invoice, before that the past one.
  function monthsToOffer(today) {
    const months = Array.from({ length: OFFERED }, (_, i) => monthsBefore(today, i));
    return { months, suggested: months[Number(today.slice(8)) > 15 ? 0 : 1] };
  }

  // The newest value that repeats: one unusual month does not win, a lasting change does from its second month on.
  const usual = (values) => values.find((value, i) => values.indexOf(value, i + 1) > 0) ?? values[0];

  // Clients in the order inFakt got them, so a client keeps its place from month to month. The sale date tells which month an invoice is for.
  function regularClients(documents, today, { first, last }) {
    const now = monthIndex(today);
    const byClient = new Map();
    for (const one of documents) {
      if (one.kind !== 'vat' || !one.client_id || !one.invoice_date) continue;
      if (!byClient.has(one.client_id)) byClient.set(one.client_id, []);
      byClient.get(one.client_id).push(one);
    }
    return [...byClient]
      .map(([id, invoices]) => {
        const sorted = invoices.sort((a, b) => b.invoice_date.localeCompare(a.invoice_date));
        const months = new Set(sorted.map((one) => now - monthIndex(one.invoice_date)).filter((ago) => ago <= REGULAR.months));
        return { id, months, issued: sorted.find((one) => one.sale_date >= first && one.sale_date <= last), recent: sorted.slice(0, RECENT) };
      })
      .filter(({ months }) => months.size >= REGULAR.atLeast)
      .sort((a, b) => a.id - b.id);
  }

  function nextNumber(recent, taken, invoiceDate) {
    const parsed = recent.map(({ number }) => NUMBER.exec(number ?? '')).filter(Boolean);
    if (!parsed.length) return null;
    const prefix = usual(parsed.map(([, one]) => one));
    const [year, month] = invoiceDate.split('-');
    let counter = 1;
    while (taken.includes(`${prefix}${counter}/${month}/${year}`)) counter++;
    return `${prefix}${counter}/${month}/${year}`;
  }

  // Every pair of dates becomes the first and the last day of the month; null when the text has no clear pairs.
  function withPeriod(text, { first, last }) {
    const dates = text.match(DATE) ?? [];
    if (!dates.length || dates.length % 2 || /\d{4}/.test(text.replace(DATE, ''))) return null;
    let i = 0;
    return text.replace(DATE, () => dotted(i++ % 2 ? last : first));
  }

  // The sale date of an invoice made by hand may lie outside the month it is for; its text still names the month.
  const naming = (recent, { last }) => recent.find(({ services }) => services.some(({ name }) => (name.match(DATE) ?? []).some((date) => date.replaceAll('.', '') === dotted(last).replaceAll('.', ''))));

  // Dated the first day after the month it is for, whatever day it is made on. The number and the payment term follow this date.
  function planInvoice(recent, taken, period) {
    const [last] = recent;
    const invoiceDate = `${monthsBefore(period.month, -1)}-01`;
    const number = nextNumber(recent, taken, invoiceDate);
    const names = last.services.map(({ name }) => withPeriod(name, period));
    const problems = [];
    const same = naming(recent, period);
    if (same) problems.push(`Этот период уже есть в инвойсе ${same.number}: проверь, нужен ли второй.`);
    if (!number) problems.push('Номер прошлого инвойса непривычный: поставь номер сам.');
    if (names.includes(null)) problems.push('В описании услуги не нашёл даты периода: исправь текст сам.');

    const terms = recent.filter((one) => one.payment_date).map((one) => daysBetween(one.invoice_date, one.payment_date));
    const term = usual(terms) ?? null;
    if (term === null) problems.push('В прошлом инвойсе нет срока оплаты: проверь его.');

    const plan = { number, names, problems, invoiceDate, period, term, currency: last.currency, paymentDate: term === null ? null : shift(invoiceDate, term) };
    if (last.services.length !== 1) {
      problems.push(`В инвойсе ${last.services.length} позиций: проверь количество и цены.`);
      return plan;
    }

    const items = recent.filter(({ services }) => services.length === 1).map(({ services: [item] }) => ({
      quantity: Number(item.quantity),
      price: item.unit_net_price_before_discount ?? item.unit_net_price,
      total: item.net_price,
    }));
    // A quantity that changes is hours, and only the user knows them. With little history the user is asked, too.
    const hours = items.length < 3 || items.some(({ quantity }) => quantity !== items[0].quantity);
    const total = usual(items.map((item) => item.total));
    const item = hours ? { quantity: null, price: usual(items.map(({ price }) => price)), total: 0 } : items.find((one) => one.total === total);
    return { ...plan, hours, item, lastItem: items[0] };
  }

  return { isoDay, dotted, monthsBefore, periodOf, nameOf, monthsToOffer, usual, regularClients, withPeriod, planInvoice };
});
