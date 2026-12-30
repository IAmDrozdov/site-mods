// Prepares the invoices of a month for the regular clients from their previous ones. It only fills the form: saving and sending stay with the user.
defineMod('infakt.pl/monthly-invoices', ({ signal, onStop, css, part }) => {
  const { isoDay, dotted, monthsBefore, periodOf, nameOf, monthsToOffer, regularClients, planInvoice } = part('plan');
  const FRONT = 'https://front.infakt.pl';
  const API = 'https://bff.infakt.pl/api/v3';
  // front.infakt.pl/faktury#site-mods-invoice-1 prepares the invoice of the first regular client for the past month, …-1-2026-12 for December.
  const MARK = 'site-mods-invoice-';
  const ROW = 'productsFormValues.products.0';
  const PATIENCE = 30_000; // ms for the form to open
  const SETTLE = 1000; // ms in which inFakt may still put a value of its own back

  const markOf = ({ n, month }) => `${MARK}${n}${month ? `-${month}` : ''}`;
  const addressOf = (asked, path = '/faktury') => `${FRONT}${path}#${markOf(asked)}`;
  const askedIn = (text) => {
    const [, n, month] = text.match(/^#?site-mods-invoice-([1-9])(?:-(20\d\d-(?:0[1-9]|1[0-2])))?$/) ?? [];
    return n ? { n: Number(n), month } : null;
  };
  const find = (testId, root = document) => root.querySelector(`[data-testid="${testId}"]`);
  const el = (tag, className, ...children) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.append(...children);
    return node;
  };

  // ── The start page ────────────────────────────────────────────────────────

  function startPage() {
    const button = el('button', '', el('span', 'text-sm', 'Выставить инвойсы'));
    button.type = 'button';
    const choice = el('select');
    choice.ariaLabel = 'За какой месяц';
    const block = el('div', '', button, el('label', '', choice));
    block.id = 'monthly-invoices';
    button.title = 'Откроет два новых инвойса, заполненных по прошлым. Сохраняешь и отправляешь ты';
    // One click may open only one new tab, so this tab takes the other invoice.
    button.addEventListener('click', () => {
      const month = choice.value;
      window.open(addressOf({ n: 2, month }));
      location.assign(addressOf({ n: 1, month }));
    }, { signal });

    let offeredOn, chosen;
    choice.addEventListener('change', () => (chosen = choice.value), { signal });
    function offerMonths() {
      const today = isoDay(new Date());
      if (today === offeredOn) return;
      offeredOn = today;
      const { months, suggested } = monthsToOffer(today);
      const selected = months.includes(chosen) ? chosen : suggested;
      choice.replaceChildren(...months.map((month) => new Option(`за ${nameOf(month, today)}`, month, false, month === selected)));
    }

    const place = () => {
      offerMonths();
      if (block.isConnected || !location.pathname.startsWith('/start')) return;
      const own = [...document.querySelectorAll('button')].find((one) => one.textContent.trim() === 'Wystaw fakturę');
      // Until React has taken the page over, a foreign node would break it.
      if (!own || !Object.keys(own).some((key) => key.startsWith('__reactProps$'))) return;
      const group = own.parentElement;
      button.className = group.parentElement.querySelector('button[data-variant="secondary"]')?.className ?? own.className;
      choice.className = button.className;
      group.before(block);
    };
    const timer = setInterval(place, 500); // not an observer: React marks its nodes without changing the page
    onStop(() => {
      clearInterval(timer);
      block.remove();
    });
  }

  // ── The note ──────────────────────────────────────────────────────────────

  css(`
    /* The font of the site has no Cyrillic. */
    .invoice-note, #monthly-invoices * { font-family: system-ui, sans-serif; }
    #monthly-invoices { display: inline-flex; }
    #monthly-invoices button { border-radius: 8px 0 0 8px; white-space: nowrap; }
    #monthly-invoices label { position: relative; display: flex; margin-left: -1px; }
    #monthly-invoices select { appearance: none; padding-right: 28px; border-radius: 0 8px 8px 0; cursor: pointer; }
    #monthly-invoices label::after { content: ''; position: absolute; top: 50%; right: 13px; width: 6px; height: 6px; margin-top: -5px;
      border: solid #1e88e5; border-width: 0 1.5px 1.5px 0; rotate: 45deg; pointer-events: none; }
    .invoice-note { overflow: hidden; margin-bottom: 16px; border-radius: 16px; background: #fff; color: #1d1d1f;
      box-shadow: 0 0 0 .5px rgb(0 0 0 / .1), 0 4px 16px rgb(0 0 0 / .06); font-size: 15px; line-height: 1.45;
      transition: height .35s cubic-bezier(.32, .72, 0, 1); }
    .invoice-note.floating { position: fixed; z-index: 1200; bottom: 24px; left: 50%; width: min(560px, calc(100vw - 48px));
      margin: 0; translate: -50%; box-shadow: 0 0 0 .5px rgb(0 0 0 / .12), 0 12px 40px rgb(0 0 0 / .18); }
    .invoice-note > div { padding: 16px 24px; }
    .invoice-note strong { display: block; font-size: 17px; font-weight: 600; }
    .invoice-note p { margin: 4px 0 0; color: #515154; }
    .invoice-note p.problem { color: #c4281c; }
    .invoice-note a { color: #2a6fd1; font-weight: 500; }
    .invoice-hours-missing [data-testid="quantity"] { border-radius: 8px; background: #fff4d1; box-shadow: inset 0 0 0 2px #f0a500; }
    .invoice-hours-missing [data-testid="quantity"]::placeholder { color: transparent; } /* a grey 1 that looks like an answer */
    @media (prefers-reduced-motion: reduce) { .invoice-note { transition: none; } }
  `);

  const body = el('div');
  const note = el('div', 'invoice-note', body);
  note.id = 'monthly-invoices-note';
  note.style.height = '0px';
  note.setAttribute('role', 'status');
  let width = 0;
  const measure = new ResizeObserver(() => {
    if (!note.isConnected) return;
    // The text grows and shrinks smoothly; a new width means another layout of the page, there is nothing to animate.
    note.style.transition = width && width !== body.offsetWidth ? 'none' : '';
    width = body.offsetWidth;
    note.style.height = `${body.offsetHeight}px`;
  });
  measure.observe(body);
  onStop(() => {
    measure.disconnect();
    note.remove();
    document.body?.classList.remove('invoice-hours-missing');
  });

  function say(title, lines = [], problems = []) {
    if (signal.aborted) return;
    body.replaceChildren(
      el('strong', '', title),
      ...problems.map((text) => el('p', 'problem', text)),
      ...lines.map((content) => el('p', '', ...[content].flat())),
    );
    place();
  }

  // Above the form when there is one, over the page otherwise.
  function place(mayFloat = true) {
    const heading = find('form-title');
    let card = heading && find('invoice-number');
    while (card && !card.parentElement?.contains(heading)) card = card.parentElement;
    if (!card && !mayFloat) return;
    note.classList.toggle('floating', !card);
    if (card && card.previousElementSibling !== note) card.before(note);
    else if (!card) document.body.append(note);
  }

  const link = (text, href) => {
    const node = el('a', '', text);
    node.href = href;
    return node;
  };
  const money = (cents, currency) => `${(cents / 100).toLocaleString('ru-RU', { minimumFractionDigits: 2 })} ${currency}`;

  // ── The form ──────────────────────────────────────────────────────────────

  // inFakt keeps the form in react-hook-form; its methods hang on the React node above every field.
  function formState() {
    const field = find('invoice-form')?.querySelector('#invoice_date');
    let fiber = field?.[Object.keys(field).find((key) => key.startsWith('__reactFiber$'))];
    while (fiber && !(fiber.memoizedProps?.getValues && fiber.memoizedProps.setValue)) fiber = fiber.return;
    return fiber?.memoizedProps;
  }

  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function until(check, page, patience) {
    for (const end = Date.now() + patience; Date.now() < end; await pause(150)) {
      page.throwIfAborted();
      const found = check();
      if (found) return found;
    }
    return null;
  }

  const noon = (day) => new Date(`${day}T12:00:00`);
  const type = (field, text) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };

  // For inFakt an emptied quantity means 1. A truly empty one makes it refuse to save: "Proszę podać ilość".
  const forgetQuantity = (form) => form.setValue(ROW, { ...form.getValues(ROW), quantity: '', net_price: 0, gross_price: 0, tax_price: 0 });

  function fill(form, { number, names, item, invoiceDate, period, paymentDate }) {
    const set = (name, value) => form.setValue(name, value, { shouldDirty: true, shouldValidate: true });
    set('invoice_date', noon(invoiceDate));
    set('sale_date', {
      ...form.getValues('sale_date'),
      sale_date: noon(period.last),
      continuous_service_start_on: noon(period.first),
      continuous_service_end_on: noon(period.last),
    });
    if (paymentDate) set('payment_date', noon(paymentDate));
    names.forEach((name, i) => name && set(`productsFormValues.products.${i}.name`, name));
    if (item?.quantity === null) {
      type(find('quantity'), '');
      forgetQuantity(form);
    } else if (item) {
      if (form.getValues(ROW).quantity !== item.quantity) type(find('quantity'), String(item.quantity));
      if (form.getValues(ROW).unit_net_price_before_discount !== item.price) type(find('unit_net_price'), (item.price / 100).toFixed(2).replace('.', ','));
    }
    // In this mode inFakt does not put its own next number back. The number goes last: it also marks the form as filled.
    if (number) set('invoice_number', { ...form.getValues('invoice_number'), number, mode: 'edit' });
  }

  // Compares what the page shows and what it would save with the plan; returns the names of the fields that differ.
  function differences(form, { number, names, item, invoiceDate, period, paymentDate }) {
    const shown = (id) => document.getElementById(id)?.value;
    const row = form.getValues(ROW);
    const cents = (testId) => find(testId)?.value.replace(/\D/g, '');
    // A narrow window has the number and the description in plain inputs, and an input drops line breaks.
    const bare = (text) => text.replace(/\s/g, '');
    const texts = [...find('invoice-form').querySelectorAll('input, textarea')].map((one) => bare(one.value));
    const shownNumber = find('invoice-number');
    const checks = {
      'номер': !number || [shownNumber?.textContent, shownNumber?.querySelector('input')?.value].some((text) => text?.includes(number)),
      'дата выставления': shown('invoice_date') === dotted(invoiceDate),
      'дата продажи': shown('sale_date') === dotted(period.last),
      'срок оплаты': !paymentDate || shown('payment_date') === dotted(paymentDate),
      'описание услуги': names.every((name, i) => !name || (texts.includes(bare(name)) && form.getValues(`productsFormValues.products.${i}.name`) === name)),
      'количество': !item || (row.quantity === (item.quantity ?? '') && find('quantity')?.value === String(item.quantity ?? '')),
      'сумма': !item || (row.net_price === item.total && Number(cents('net_price')) === item.total),
    };
    return Object.keys(checks).filter((name) => !checks[name]);
  }

  // ── One invoice ───────────────────────────────────────────────────────────

  class SignedOut extends Error {}
  async function get(path, page) {
    const response = await fetch(`${API}/${path}`, { credentials: 'include', signal: AbortSignal.any([page, AbortSignal.timeout(PATIENCE)]) }).catch(() => {
      throw new Error('Нет связи с inFakt');
    });
    if (response.status === 401) throw new SignedOut();
    if (!response.ok) throw new Error(`inFakt ответил ${response.status}`);
    return response.json();
  }

  const onForm = () => location.pathname.startsWith('/podobna-faktura/');

  async function prepare({ n, month }, page) {
    const today = isoDay(new Date());
    const asked = { n, month: month ?? monthsBefore(today, 1) };
    const period = periodOf(asked.month);
    const name = nameOf(asked.month, today);
    if (onForm() && !find('invoice-form')?.dataset.filledFor?.endsWith(asked.month)) {
      await until(() => document.body, page, PATIENCE);
      say(`Заполняю инвойс за ${name}`, [], ['Пока не сохраняй: в форме данные прошлого инвойса.']);
    }
    window.name = markOf(asked); // the sign-in page drops the address but not the name of the tab
    const { entities } = await get('documents/incomes.json?offset=0&limit=51&order=invoice_date%20desc', page);
    window.name = '';

    const clients = regularClients(entities, today, period);
    const client = clients[n - 1];
    if (!client) return say('Инвойс готовить не для кого', [`Постоянных клиентов, которым ты выставлял инвойсы в последние месяцы: ${clients.length}.`]);
    if (client.issued) {
      const { number, uuid } = client.issued;
      return say(
        `Инвойс за ${name} уже есть`,
        [[link(number || 'Открыть черновик', `${FRONT}/faktura/vat/${uuid}`), '. Второй не готовлю.']],
        onForm() ? ['Не сохраняй эту форму: в ней данные прошлого инвойса.'] : [],
      );
    }

    const path = `/podobna-faktura/vat/${client.recent[0].uuid}`;
    if (location.pathname !== path) return location.replace(addressOf(asked, path));

    const details = await Promise.all(client.recent.map(({ uuid }) => get(`incomes/invoices/vat/${uuid}.json`, page)));
    const plan = planInvoice(details, entities.map(({ number }) => number), period);
    const form = await until(() => {
      const state = formState();
      return state?.getValues('client')?.id === client.id && find('quantity') && state;
    }, page, PATIENCE);
    if (!form) throw new Error('Форма не открылась или inFakt её переделал');

    // A form filled once belongs to the user, even when a new version of the mod comes to it.
    const { dataset } = find('invoice-form');
    const filledFor = `${client.id} ${asked.month}`;
    let wrong = [];
    for (let round = 0; round < 2 && dataset.filledFor !== filledFor; round++) {
      fill(form, plan);
      const isGood = await until(() => !differences(form, plan).length, page, 5000);
      await pause(SETTLE);
      page.throwIfAborted();
      wrong = differences(form, plan);
      if (!wrong.length) dataset.filledFor = filledFor;
      if (!isGood) break;
    }
    follow(form, plan, wrong, page);
  }

  // Keeps the note true while the user works on the form.
  function follow(form, plan, wrong, page) {
    const { number, invoiceDate, term, period, item, lastItem, hours, currency } = plan;
    const root = find('invoice-form');
    const quantity = () => Number(form.getValues(ROW)?.quantity) || 0;
    const problems = [...plan.problems];
    if (wrong.length) problems.unshift(`Не заполнилось: ${wrong.join(', ')}. Поправь сам, в форме данные прошлого инвойса.`);

    const report = () => {
      const missing = Boolean(hours) && !quantity();
      document.body.classList.toggle('invoice-hours-missing', missing);
      const today = isoDay(new Date());
      const lines = [];
      if (hours) {
        const usualPrice = lastItem.price === item.price ? '' : ` В форме обычная цена ${money(item.price, currency)}.`;
        lines.push(`${missing ? 'Впиши количество в жёлтое поле. ' : ''}В прошлый раз было ${lastItem.quantity} × ${money(lastItem.price, currency)}.${usualPrice}`);
      }
      if (!hours && item) {
        const unusual = lastItem.total === item.total ? '' : ` В прошлый раз было ${money(lastItem.total, currency)}.`;
        lines.push(`Обычная сумма ${money(item.total, currency)}.${unusual} Если сейчас другая, впиши её в «Wartość netto».`);
      }
      lines.push(`Дата инвойса ${dotted(invoiceDate)}, продажа ${dotted(period.last)}, период с ${dotted(period.first)}${term === null ? '' : `, оплата через ${term} дн.`} Ничего не сохранено и не отправлено.`);
      if (today < invoiceDate) lines.push(`В KSeF его можно отправить не раньше ${dotted(invoiceDate)}.`);
      const title = wrong.length ? 'Инвойс заполнен не полностью' : missing ? 'осталось вписать часы' : 'проверь и сохрани';
      say(wrong.length || !number ? title[0].toUpperCase() + title.slice(1) : `${number}: ${title}`, lines, [
        ...problems,
        ...(today > invoiceDate ? [`Дата инвойса уже прошла. Срок отправки в KSeF – следующий рабочий день после ${dotted(invoiceDate)}.`] : []),
      ]);
    };

    report();
    if (hours && !quantity()) find('quantity').focus();
    document.addEventListener('input', ({ target }) => {
      if (target.dataset?.testid !== 'quantity') return;
      // After inFakt's own handler.
      setTimeout(() => {
        if (page.aborted) return;
        if (target.value === '') forgetQuantity(form);
        report();
      });
    }, { signal: page });
    document.addEventListener('visibilitychange', report, { signal: page });

    // A resized window makes inFakt lay the form out again and lose the note. It may also build the form anew, from the old invoice.
    const watcher = new MutationObserver(() => {
      if (root.isConnected) place(false);
      else open();
    });
    watcher.observe(document.body, { childList: true, subtree: true });
    page.addEventListener('abort', () => watcher.disconnect(), { once: true });
  }

  // ── Addresses ─────────────────────────────────────────────────────────────

  let visit;
  let address;
  function open() {
    visit?.abort();
    note.remove();
    document.body?.classList.remove('invoice-hours-missing');
    address = location.href;
    const asked = askedIn(location.hash);
    if (!asked) return;
    visit = new AbortController();
    const page = AbortSignal.any([signal, visit.signal]);
    prepare(asked, page).catch((error) => {
      if (page.aborted) return;
      if (error instanceof SignedOut) return say('Войди в inFakt', ['После входа инвойс заполнится сам.']);
      window.name = '';
      say('Инвойс не заполнен', [], [`${error.message}.${onForm() ? ' В форме данные прошлого инвойса: не сохраняй её как есть.' : ''}`]);
    });
  }

  const signedIn = askedIn(window.name);
  if (location.host === 'app.infakt.pl') {
    if (!signedIn) return startPage();
    window.name = '';
    location.replace(addressOf(signedIn));
  } else if (location.host === 'front.infakt.pl') {
    if (signedIn && !askedIn(location.hash)) location.replace(addressOf(signedIn));
    open();
    navigation.addEventListener('currententrychange', () => location.href !== address && open(), { signal });
  }
});
