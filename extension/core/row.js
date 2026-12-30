// One row of the popup: a mod with its switch or a conversation without a mod yet. An open row shows the chat and the field.
import { isBusy, loadDraft, saveDraft } from './chats.js';

const copyOf = (template) => document.getElementById(template).content.firstElementChild.cloneNode(true);
const SIGNS = { row: 'M6 3.5 10.5 8 6 12.5', add: 'M8 3v10M3 8h10' };

const frame = () => new Promise(requestAnimationFrame);
const settled = (node) => Promise.allSettled(node.getAnimations().map((one) => one.finished));

// The block follows the height of its content smoothly, whatever changes it.
export function animateHeight(fold) {
  const observer = new ResizeObserver(([entry]) => {
    fold.style.height = `${entry.borderBoxSize[0].blockSize}px`;
  });
  observer.observe(fold.firstElementChild);
  return observer;
}

function clock({ since }) {
  const seconds = Math.floor((Date.now() - since) / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function statusOf({ chat, mod }, isOpen) {
  if (isBusy(chat)) return ['busy', `Агент работает, ${clock(chat)}`];
  if (chat?.unread && !isOpen) return chat.messages.at(-1).from === 'error' ? ['failed', 'Не получилось'] : ['ready', 'Агент ответил'];
  return ['', chat && !mod ? 'Улучшения пока нет' : ''];
}

function hintFor({ chat, mod, isBeingWritten }) {
  if (isBeingWritten) return 'Этот мод ещё пишет агент. Подождите, пока он закончит';
  if (isBusy(chat)) return 'Окошко можно закрыть, агент продолжит без него';
  if (chat) return 'Ответить агенту';
  return mod ? 'Что в нём поправить?' : 'Что здесь улучшить?';
}

// The chat and the field under an open row.
function makePanel({ settings, onSend, onOpenInBb, onForget }) {
  const node = copyOf('panel');
  const [chatBox, form, open, fresh] = ['.chat', 'form', '.open', '.fresh'].map((one) => node.querySelector(one));
  const { text, withPage, model, send } = form.elements;
  let item;
  let seen;

  withPage.checked = settings.withPage;
  model.value = settings.model;
  const remember = (values) => {
    Object.assign(settings, values);
    chrome.storage.local.set(values);
  };
  withPage.addEventListener('change', () => remember({ withPage: withPage.checked }));
  model.addEventListener('change', () => remember({ model: model.value }));
  // The popup closes on any click outside, so a half-written request must survive.
  text.addEventListener('input', () => keepDraft(text.value));
  text.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.metaKey) form.requestSubmit();
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const request = text.value.trim();
    if (!request || send.disabled) return;
    send.disabled = true;
    text.value = '';
    keepDraft('');
    onSend({ text: request, model: model.value, withPage: withPage.checked });
  });
  open.addEventListener('click', () => onOpenInBb());
  fresh.addEventListener('click', () => onForget());

  function showChat(chat) {
    // Another conversation may change every second; this one must not jump to its end each time.
    const now = JSON.stringify(chat?.messages ?? []) + (isBusy(chat) ? chat.live : '');
    if (now === seen) return;
    seen = now;
    const bubbles = (chat?.messages ?? []).map(({ from, text: words }) => [from, words]);
    if (isBusy(chat) && chat.live) bubbles.push(['live', chat.live]);
    chatBox.replaceChildren(
      ...bubbles.map(([from, words]) => {
        const bubble = document.createElement('div');
        bubble.className = `bubble ${from}`;
        bubble.textContent = words;
        return bubble;
      }),
    );
    chatBox.scrollTop = chatBox.scrollHeight;
  }

  function keepDraft(words) {
    const [main, ...others] = item.drafts;
    saveDraft(main, words);
    for (const id of others) saveDraft(id, '');
  }
  async function takeDraft() {
    for (const id of item.drafts) {
      const draft = await loadDraft(id);
      text.value ||= draft;
    }
  }

  return {
    node,
    focus: () => text.focus({ preventScroll: true }),
    show(next) {
      const was = item;
      item = next;
      const { chat, mod } = item;
      const isMoved = was && was.drafts[0] !== item.drafts[0];
      if (isMoved && text.value) {
        for (const id of was.drafts) if (!item.drafts.includes(id)) saveDraft(id, '');
        keepDraft(text.value);
      }
      // A request that failed comes back to the field.
      const hasFailed = isBusy(was?.chat) && !isBusy(chat) && chat?.messages.at(-1)?.from === 'error';
      if (!was || isMoved || hasFailed) takeDraft();
      showChat(chat);
      text.placeholder = hintFor(item);
      text.ariaLabel = text.placeholder;
      send.textContent = chat?.threadId ? 'Отправить' : 'Улучшить';
      send.disabled = isBusy(chat) || Boolean(item.isBeingWritten);
      open.hidden = !chat?.threadId;
      fresh.hidden = !chat || isBusy(chat);
      fresh.textContent = mod ? 'Новый разговор' : 'Убрать';
    },
  };
}

// An item is { key, chat, mod, drafts, isOn, error, isBeingWritten }; without a chat and a mod it is the row that starts a new one.
export function makeRow({ isSmooth, settings, onToggle, onSwitch, onSend, onOpenInBb, onForget }) {
  const node = copyOf('row');
  const body = node.querySelector('.item');
  const [head, sign, title, about, status, error, knob] = ['.head', '.sign path', '.title', '.about', '.status', '.error', '.switch'].map(
    (one) => node.querySelector(one),
  );
  let item;
  let panel = null;

  if (isSmooth) node.style.height = '0px';
  const observer = animateHeight(node);

  head.addEventListener('click', () => onToggle());
  knob.addEventListener('change', () => onSwitch(item.mod.id, knob.checked));

  async function closePanel() {
    const leaving = panel;
    leaving.node.classList.add('leaving'); // out of the flow: the row shrinks over it
    leaving.node.inert = true;
    await frame();
    await frame();
    await settled(node);
    if (!leaving.node.classList.contains('leaving')) return;
    leaving.node.remove();
    if (panel === leaving) panel = null;
  }

  function openPanel() {
    if (!panel) {
      panel = makePanel({ settings, onSend, onOpenInBb, onForget });
      body.append(panel.node);
    }
    panel.node.classList.remove('leaving');
    panel.node.inert = false;
  }

  const row = {
    node,
    get item() {
      return item;
    },
    isOpen: false,
    focus: () => panel?.focus(),
    tick() {
      const [kind, words] = statusOf(item, row.isOpen);
      status.className = `status ${kind}`;
      status.textContent = words;
    },
    show(next, isOpen) {
      item = next;
      const { chat, mod } = item;
      const isNew = !chat && !mod;
      node.classList.toggle('add', isNew);
      sign.setAttribute('d', isNew ? SIGNS.add : SIGNS.row);
      title.textContent = mod?.title ?? chat?.messages[0].text ?? 'Новое улучшение';
      about.textContent = mod?.about ?? '';
      error.textContent = item.error ?? '';
      knob.hidden = !mod;
      knob.checked = Boolean(item.isOn);
      knob.ariaLabel = `Включить «${title.textContent}»`;
      head.ariaExpanded = String(isOpen);
      const wasOpen = row.isOpen;
      row.isOpen = isOpen;
      row.tick();
      if (isOpen) openPanel();
      if (isOpen) panel.show(item);
      else if (wasOpen) closePanel();
    },
    async remove() {
      observer.disconnect();
      node.inert = true;
      node.style.height = '0px';
      await settled(node);
      node.remove();
    },
  };
  return row;
}
