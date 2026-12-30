// Translates messages into Russian under their text, and what the user selects in the draft into a chosen language.
defineMod('web.whatsapp.com/translate', ({ signal, onStop, css, store, part }) => {
  if (!('Translator' in window && 'LanguageDetector' in window)) throw new Error('В этом Chrome нет встроенного переводчика, обнови браузер');
  const engine = part('engine');
  onStop(engine.close);

  const HOME = 'ru';
  const TARGETS = ['pl', 'es']; // the languages offered for the user's own text
  const PATIENCE = 250; // ms before "Перевожу…" is worth showing
  const GROW = { duration: 350, easing: 'cubic-bezier(.32, .72, 0, 1)' };
  const CYRILLIC = /\p{Script=Cyrl}/u;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');

  const el = (tag, className, ...children) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.append(...children);
    return node;
  };
  function icon(size) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M3.5 6h11M9 3.5V6M12.2 6c-.7 3.7-3.4 6.7-7.7 8.5M6 9.2c1.2 2.3 2.9 4 5 5.1M12.5 20.5l4.25-9.5L21 20.5M14 17.5h5.5');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', size);
    svg.setAttribute('height', size);
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('tr-icon');
    svg.append(path);
    return svg;
  }
  const capital = (text) => text[0].toUpperCase() + text.slice(1);
  const percent = (part) => `Скачиваю язык: ${Math.round(part * 100)} %`;

  // Emoji are pictures with the character in alt.
  const textOf = (node) =>
    [...node.childNodes]
      .map((child) => {
        if (child.nodeType === Node.TEXT_NODE) return child.data;
        if (child.nodeName === 'BR') return 'lexicalManagedLinebreak' in child.dataset ? '' : '\n';
        return child.alt ?? textOf(child);
      })
      .join('');

  // Plays the change of size from `before` to `after`; the text inside keeps its final line breaks meanwhile.
  async function resize(box, before, after = box.getBoundingClientRect()) {
    if (before.width === after.width && before.height === after.height) return;
    const px = ({ width, height }) => ({ width: `${width}px`, height: `${height}px` });
    const [content] = box.children;
    content.style.width = `${Math.max(before.width, after.width)}px`;
    const animation = box.animate([px(before), px(after)], { ...GROW, duration: calm.matches ? 0 : GROW.duration });
    await animation.finished.catch(() => {});
    content.style.removeProperty('width');
  }

  css(`
    .tr-icon { display: block; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }

    .tr-ask { flex: none; display: grid; place-items: center; width: 28px; height: 28px; margin: 0 4px; padding: 0; border: 0; border-radius: 50%;
      background: #fff; color: rgb(0 0 0 / .6); box-shadow: 0 1px 2px rgb(0 0 0 / .16); cursor: pointer; opacity: 0; transition: opacity .15s, color .15s; }
    [data-id]:hover .tr-ask, .tr-ask:focus-visible { opacity: 1; }
    .tr-ask:hover { color: #0a0a0a; }

    .tr-view { overflow: hidden; }
    .tr-view > div { box-sizing: border-box; padding-top: 6px; }
    .tr-view small { display: block; padding-top: 5px; border-top: 1px solid rgb(0 0 0 / .1); font-size: 12px; line-height: 16px; color: rgb(0 0 0 / .6); }
    .tr-view small:last-child { padding-bottom: 14px; } /* the time goes under a note */

    .tr-tip { position: fixed; inset: auto; margin: 0; padding: 0; border: 0; overflow: hidden; border-radius: 20px; background: #fff; color: #0a0a0a;
      box-shadow: 0 0 0 .5px rgb(0 0 0 / .1), 0 8px 28px rgb(0 0 0 / .18); font-size: 15px; line-height: 20px; transform-origin: 24px 100%;
      transition: opacity .2s, scale .2s cubic-bezier(.32, .72, 0, 1), display .2s allow-discrete, overlay .2s allow-discrete; }
    .tr-tip:not(:popover-open) { opacity: 0; scale: .94; }
    @starting-style { .tr-tip:popover-open { opacity: 0; scale: .94; } }
    .tr-tip > div { box-sizing: border-box; display: grid; gap: 10px; padding: 10px; }
    .tr-tip button { border: 0; font: inherit; color: inherit; cursor: pointer; }
    .tr-languages { position: relative; display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; padding: 2px; border-radius: 10px; background: rgb(0 0 0 / .06); }
    .tr-languages::before { content: ''; position: absolute; inset: 2px auto 2px 2px; width: calc((100% - 4px) / var(--count)); border-radius: 8px; background: #fff;
      box-shadow: 0 1px 3px rgb(0 0 0 / .16); translate: calc(100% * var(--chosen, 0)); transition: translate .35s cubic-bezier(.32, .72, 0, 1); }
    .tr-languages button { position: relative; padding: 5px 8px; background: none; font-size: 13px; line-height: 18px; }
    .tr-languages button[aria-checked="true"] { font-weight: 600; }
    .tr-result { max-height: 40vh; padding: 0 6px; overflow-y: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
    .tr-result.tr-note { color: rgb(0 0 0 / .6); }
    .tr-tip .tr-accept { padding: 8px 16px; border-radius: 12px; background: #1b8755; color: #fff; font-weight: 600; transition: opacity .2s; }
    .tr-tip .tr-accept:hover { background: #17774b; }
    .tr-tip .tr-accept:disabled { opacity: .35; cursor: default; }
    @media (prefers-reduced-motion: reduce) { .tr-tip, .tr-ask, .tr-languages::before { transition: none; } }
  `);

  // ── Messages ──────────────────────────────────────────────────────────────

  const entries = new Map(); // message id → its translation; WhatsApp redraws messages, so the page cannot keep it
  const getMain = () => document.querySelector('#main');

  function readMessage(row) {
    const box = row.querySelector('[data-pre-plain-text]');
    // A quoted message is a button inside the message.
    const isOwn = (node) => !box.contains(node.closest('[role="button"]'));
    const node = box && [...box.querySelectorAll('.selectable-text')].findLast(isOwn);
    return node && { id: row.dataset.id, row, box, node, source: textOf(node).trim() };
  }
  const readMessages = () => [...(getMain()?.querySelectorAll('[data-id]') ?? [])].map(readMessage).filter(Boolean);
  const findMessage = (id) => readMessages().find((one) => one.id === id);

  function fill(view, { note, text }, { node }) {
    const body = el('div', '', el('small', '', note));
    if (text) {
      const line = node.cloneNode(false); // it looks like the message itself
      line.textContent = text;
      line.dir = 'auto';
      // The time of a message lies over the end of its last line; WhatsApp keeps a gap for it there.
      const gap = node.nextElementSibling?.cloneNode(true) ?? '';
      const paragraph = node.parentElement.cloneNode(false);
      paragraph.append(line, gap);
      body.append(paragraph);
    }
    view.replaceChildren(body);
  }

  // The last messages stay in sight while one of them grows.
  function keepAtBottom(row) {
    let panel = row.parentElement;
    while (panel && !/auto|scroll/.test(getComputedStyle(panel).overflowY)) panel = panel.parentElement;
    if (!panel || panel.scrollHeight - panel.scrollTop - panel.clientHeight > 80) return () => {};
    return (done) => {
      let playing = true;
      done.then(() => (playing = false));
      (function follow() {
        panel.scrollTop = panel.scrollHeight;
        if (playing && !signal.aborted) requestAnimationFrame(follow);
      })();
    };
  }

  function show(id) {
    const message = findMessage(id);
    if (!message) return;
    const follow = keepAtBottom(message.row);
    let view = message.row.querySelector('.tr-view');
    const before = view?.getBoundingClientRect() ?? { width: message.box.offsetWidth, height: 0 };
    if (!view) message.box.after((view = el('div', 'tr-view')));
    fill(view, entries.get(id), message);
    follow(resize(view, before));
  }

  async function hide(id) {
    const view = findMessage(id)?.row.querySelector('.tr-view');
    if (!view) return;
    const before = view.getBoundingClientRect();
    view.style.display = 'none';
    const after = { width: view.previousElementSibling.offsetWidth, height: 0 };
    view.style.display = '';
    await resize(view, before, after);
    if (!entries.get(id)?.open) view.remove();
  }

  async function toggle(id) {
    let entry = entries.get(id);
    if (entry?.busy) return;
    if (entry?.open && !entry.failed) {
      entry.open = false;
      return hide(id);
    }
    if (entry?.text) {
      entry.open = true;
      return show(id);
    }
    const all = readMessages();
    const { source } = all.find((one) => one.id === id);
    entry = { source, open: true, busy: true, note: 'Перевожу…' };
    entries.set(id, entry);
    const isCurrent = () => !signal.aborted && entries.get(id) === entry;
    const slow = setTimeout(() => isCurrent() && show(id), PATIENCE);
    const onProgress = (part) => {
      entry.note = percent(part);
      const line = findMessage(id)?.row.querySelector('.tr-view small');
      if (line && isCurrent()) line.textContent = entry.note;
    };
    try {
      const chat = all.filter((one) => one.id !== id).map((one) => one.source);
      const from = await engine.languageOf(source, HOME, chat);
      if (from === HOME) entry.note = 'Это уже русский';
      else {
        entry.text = await engine.translate(source, from, HOME, onProgress);
        entry.note = `${capital(engine.nameOf(from))} → ${engine.nameOf(HOME)}`;
      }
    } catch (error) {
      entry.failed = true;
      entry.note = error.message;
    }
    clearTimeout(slow);
    entry.busy = false;
    if (isCurrent()) show(id);
  }

  function placeByMessage(message) {
    const { id, row, box, source } = message;
    if (entries.has(id) && entries.get(id).source !== source) {
      entries.delete(id); // the message was edited or unfolded
      row.querySelector('.tr-view')?.remove();
    }
    if (entries.get(id)?.open && !entries.get(id).busy && !row.querySelector('.tr-view')) {
      const view = el('div', 'tr-view');
      fill(view, entries.get(id), message);
      box.after(view);
    }
    if (row.querySelector('.tr-ask') || !/\p{L}/u.test(source)) return;
    // Beside the bubble WhatsApp keeps a place for its own buttons that show on hover.
    const container = box.closest('[data-testid="msg-container"]');
    const place = [...(container?.children ?? [])].find((one) => one.nodeName === 'DIV' && getComputedStyle(one).position === 'absolute');
    if (!place) return;
    const button = el('button', 'tr-ask', icon(18));
    button.type = 'button';
    button.tabIndex = -1;
    button.title = button.ariaLabel = 'Перевести на русский';
    if (getComputedStyle(place).justifyContent === 'flex-end') button.style.order = -1;
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      toggle(id);
    }, { signal });
    place.append(button);
  }

  // ── The selected part of the draft ────────────────────────────────────────

  let open; // { field, source, translation } while the tip with a translation is over the text

  const result = el('div', 'tr-result');
  result.setAttribute('role', 'status');
  const accept = el('button', 'tr-accept', 'Заменить');
  accept.type = 'button';
  accept.title = 'Enter';
  accept.addEventListener('click', putTranslation, { signal });
  const languages = el('div', 'tr-languages', ...TARGETS.map((language) => {
    const choice = el('button', '', capital(engine.nameOf(language)));
    choice.type = 'button';
    choice.setAttribute('role', 'radio');
    choice.addEventListener('click', () => {
      store.set('language', language);
      translateTo(language);
    }, { signal });
    return choice;
  }));
  languages.setAttribute('role', 'radiogroup');
  languages.style.setProperty('--count', TARGETS.length);
  const tip = el('div', 'tr-tip', el('div', '', languages, result, accept));
  tip.popover = 'auto';
  tip.addEventListener('toggle', ({ newState }) => newState === 'closed' && (open = undefined), { signal });
  // The text stays selected while the tip is used.
  tip.addEventListener('mousedown', (event) => event.preventDefault(), { signal });
  onStop(() => tip.remove());

  function closeTip() {
    open = undefined;
    tip.hidePopover();
  }

  function say(text, isTranslation = false) {
    const before = tip.getBoundingClientRect();
    result.textContent = text;
    result.classList.toggle('tr-note', !isTranslation);
    accept.disabled = !isTranslation;
    if (open) resize(tip, before);
  }

  // Every line of the draft is a paragraph.
  function selectedText() {
    const selection = getSelection();
    if (!selection.rangeCount) return '';
    const part = selection.getRangeAt(0).cloneContents();
    const lines = [...part.children].filter((one) => one.nodeName === 'P');
    return lines.length ? lines.map(textOf).join('\n') : textOf(part);
  }

  // People answer in the language of the chat, so it is offered first.
  async function languageOfChat() {
    const foreign = readMessages().map((one) => one.source).filter((text) => !CYRILLIC.test(text)).join('\n').slice(-3000);
    const language = foreign && (await engine.languageOf(foreign, HOME).catch(() => ''));
    return TARGETS.find((one) => one === language) ?? TARGETS.find((one) => one === store.get('language')) ?? TARGETS[0];
  }

  async function openTip(toolbar) {
    const { anchorNode } = getSelection();
    const field = (anchorNode instanceof Element ? anchorNode : anchorNode?.parentElement)?.closest('[contenteditable="true"]');
    const source = selectedText();
    if (!field || !/\p{L}/u.test(source)) return;
    // Over the toolbar, so that the translation stands right above the text it is for.
    const { left, bottom, width } = toolbar.getBoundingClientRect();
    const wide = Math.max(width, 320);
    tip.style.width = `${wide}px`;
    tip.style.left = `${Math.max(8, Math.min(left, innerWidth - wide - 8))}px`;
    tip.style.bottom = `${innerHeight - bottom}px`;
    say('Перевожу…');
    tip.showPopover();
    const asked = (open = { field, source });
    const language = await languageOfChat();
    if (open === asked) translateTo(language);
  }

  async function translateTo(language) {
    if (!open) return;
    const { field, source } = open;
    const asked = (open = { field, source });
    const isCurrent = () => open === asked && !signal.aborted;
    languages.style.setProperty('--chosen', TARGETS.indexOf(language));
    [...languages.children].forEach((choice, n) => (choice.ariaChecked = String(TARGETS[n] === language)));
    accept.disabled = true;
    const slow = setTimeout(() => isCurrent() && say('Перевожу…'), PATIENCE);
    try {
      const [, before, text, after] = source.match(/^(\s*)([^]*?)(\s*)$/);
      const chat = readMessages().map((one) => one.source);
      const from = CYRILLIC.test(text) ? HOME : await engine.languageOf(text, language, chat);
      if (from === language) throw new Error(`Это уже ${engine.nameOf(language)}`);
      const translation = await engine.translate(text, from, language, (part) => isCurrent() && say(percent(part)));
      if (!isCurrent()) return;
      asked.translation = before + translation + after;
      say(translation, true);
    } catch (error) {
      if (isCurrent()) say(error.message);
    } finally {
      clearTimeout(slow);
    }
  }

  // The editor of WhatsApp keeps its own copy of the text, so the translation comes in as a paste over the selection.
  function putTranslation() {
    const { field, translation } = open ?? {};
    if (!translation) return;
    closeTip();
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', translation);
    field.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }

  // In WhatsApp Escape closes the chat and Enter sends the text that is not translated yet.
  addEventListener('keydown', (event) => {
    const isEnter = event.key === 'Enter' && !(event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.isComposing);
    if (!open || !(isEnter || event.key === 'Escape')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (isEnter) putTranslation();
    else closeTip();
  }, { capture: true, signal });
  document.addEventListener('selectionchange', () => open && selectedText() !== open.source && closeTip(), { signal });
  addEventListener('resize', () => open && closeTip(), { signal });

  const getToolbar = () =>
    [...document.querySelectorAll('#wa-popovers-bucket [role="menu"] svg > title')]
      .find((title) => title.textContent === 'ic-format-bold')
      ?.closest('[role="menu"]');

  // WhatsApp shows its toolbar over selected text; the button there is a copy of its neighbours.
  function placeInToolbar() {
    const toolbar = getToolbar();
    if (!toolbar && open) closeTip();
    if (!toolbar || toolbar.querySelector('.tr-draft')) return;
    const buttons = [...toolbar.querySelectorAll('button')];
    const alike = ({ className }) => buttons.filter((one) => one.className === className).length;
    // A pressed or a disabled button looks different, and those are the few.
    let item = buttons.reduce((best, one) => (alike(one) > alike(best) ? one : best));
    while (item.parentElement.querySelectorAll('button').length === 1) item = item.parentElement;
    const own = item.cloneNode(true);
    const button = own.matches('button') ? own : own.querySelector('button');
    own.classList.add('tr-draft');
    button.disabled = false;
    button.title = button.ariaLabel = 'Перевести';
    const picture = button.querySelector('svg');
    picture.replaceWith(icon(picture.getAttribute('width')));
    button.addEventListener('mousedown', (event) => event.preventDefault(), { signal });
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      openTip(toolbar);
    }, { signal });
    item.parentElement.append(own);
  }

  // ── Following the page ────────────────────────────────────────────────────

  function place() {
    if (!tip.isConnected) document.body.append(tip);
    placeInToolbar();
    readMessages().forEach(placeByMessage);
  }
  let frame;
  const observer = new MutationObserver(() => {
    frame ??= requestAnimationFrame(() => {
      frame = undefined;
      place();
    });
  });
  observer.observe(document.body, { childList: true, subtree: true });
  onStop(() => {
    observer.disconnect();
    cancelAnimationFrame(frame);
    for (const node of document.querySelectorAll('.tr-ask, .tr-view, .tr-draft')) node.remove();
  });
  place();
});
