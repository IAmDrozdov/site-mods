// The mod on a page built like WhatsApp Web, with models that answer from a small dictionary.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { stand } from '#tests/stand.mjs';
import { EXTENSION } from '#tools/browser.mjs';

const message = (id, side, text, quote = '') => `<div role="row"><div data-id="${id}"><div data-testid="msg-container" style="position: relative; width: fit-content; ${side === 'out' ? 'margin-left: auto' : ''}">
  <div class="bubble"><div class="copyable-text" data-pre-plain-text="[12:15] Somebody: "><div>${quote}<span class="selectable-text copyable-text">${text}</span><span class="gap">12:15</span></div></div><div class="time">12:15</div></div>
  <div style="position: absolute; top: 50%; ${side === 'in' ? 'left: 100%' : 'right: 100%; justify-content: flex-end'}; display: flex; width: 109px"></div>
</div></div></div>`;

const PAGE = `<!doctype html><meta charset="utf-8"><body><div id="main">
<div id="panel" style="height: 260px; overflow-y: auto">
${message('A', 'in', 'Hola <img alt="🙂">')}
${message('B', 'out', 'Gracias', '<div role="button"><span class="selectable-text">Hola</span></div>')}
${message('C', 'in', 'Спасибо')}
${message('D', 'in', '<img alt="👍">')}
</div>
<footer><div class="row"><button aria-haspopup="menu">+</button><button>stickers</button>
<div contenteditable="true" role="textbox" style="width: 400px"><p><br data-lexical-managed-linebreak="true"></p></div></div></footer></div>
<div id="wa-popovers-bucket"></div>
<script>
  const model = (make) => ({ create: async (options) => ({ destroy() {}, ...make(options) }), availability: async () => 'available' });
  const WORDS = {
    ru: { 'Hola 🙂': 'Привет 🙂', Gracias: 'Спасибо' },
    pl: { 'Как дела?': 'Jak się masz?', 'Всё хорошо': 'Wszystko dobrze' },
    es: { 'Как дела?': '¿Cómo estás?' },
  };
  window.Translator = model(({ targetLanguage }) => ({ translate: async (text) => WORDS[targetLanguage][text] ?? 'unknown: ' + text }));
  window.LanguageDetector = model(() => ({ detect: async (text) => [{ detectedLanguage: /[а-я]/i.test(text) ? 'ru' : /się|dobrze/.test(text) ? 'pl' : 'es', confidence: 1 }] }));
  const field = document.querySelector('[role="textbox"]');
  window.type = (...lines) => field.replaceChildren(...lines.map((line) => Object.assign(document.createElement('p'), { textContent: line })));
  // Like the real editor: a paste replaces what is selected, and a toolbar stands over a selection.
  field.addEventListener('paste', (event) => {
    event.preventDefault();
    const lines = event.clipboardData.getData('text/plain').split('\\n');
    if (lines.length > 1) type(...lines);
    else document.execCommand('insertText', false, lines[0]);
  });
  const button = (name, look = 'plain') => '<div title="' + name + '"><div><button class="' + look + '"><svg width="20" height="20"><title>ic-format-' + name + '</title></svg></button></div></div>';
  const bucket = document.querySelector('#wa-popovers-bucket');
  document.addEventListener('selectionchange', () => {
    const selected = !getSelection().isCollapsed && field.contains(getSelection().anchorNode);
    if (!selected) bucket.replaceChildren();
    else if (!bucket.firstChild) bucket.innerHTML = '<div style="position: fixed; top: 200px; left: 20px"><div role="menu"><div style="display: flex">' + button('bold', 'pressed') + button('italic') + button('quote') + '</div></div></div>';
  });
  window.keys = [];
  addEventListener('keydown', ({ key }) => keys.push(key));
</script>`;

let s, tab;
before(async () => {
  const mods = JSON.parse(await readFile(`${EXTENSION}/sites/mods.json`, 'utf8'));
  s = await stand({ files: { 'sites/mods.json': JSON.stringify(mods.filter((one) => one.site === 'web.whatsapp.com')) } });
  await s.context.route(/web\.whatsapp\.com/, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: PAGE }));
  tab = await s.context.newPage();
  tab.setDefaultTimeout(4000);
  await tab.goto('https://web.whatsapp.com/');
  await tab.waitForSelector('.tr-ask', { state: 'attached', timeout: 8000 });
});
after(() => s?.close());

const row = (id) => tab.locator(`[data-id="${id}"]`);
const ask = (id) => row(id).locator('.tr-ask').click();
const translation = (id) => row(id).locator('.tr-view .selectable-text');
const drafted = () => tab.evaluate(() => [...document.querySelectorAll('[role="textbox"] p')].map((line) => line.textContent));
const tip = () => tab.locator('.tr-tip');
const says = (text) => tab.locator('.tr-result', { hasText: text }).waitFor();
const tipCloses = () => tip().waitFor({ state: 'hidden' });
// Selects the draft, or `count` letters at its end, and presses the button in the toolbar.
async function askFor(lines, count) {
  await tab.evaluate(([lines, count]) => {
    type(...lines);
    const field = document.querySelector('[role="textbox"]');
    field.focus();
    if (!count) return getSelection().selectAllChildren(field);
    const text = field.lastChild.firstChild;
    getSelection().setBaseAndExtent(text, text.length - count, text, text.length);
  }, [lines, count]);
  await tab.locator('.tr-draft button').click();
}

test('a message from either side is translated under its text and folds back', async () => {
  await ask('A');
  assert.equal(await translation('A').textContent(), 'Привет 🙂');
  assert.equal(await row('A').locator('.tr-view small').textContent(), 'Испанский → русский');
  await ask('B');
  assert.equal(await translation('B').textContent(), 'Спасибо', 'the message and not the quote in it');
  await ask('A');
  await row('A').locator('.tr-view').waitFor({ state: 'detached', timeout: 3000 });
});

test('a Russian message says so, and one without words has no button', async () => {
  await ask('C');
  await row('C').locator('.tr-view', { hasText: 'Это уже русский' }).waitFor({ timeout: 3000 });
  assert.equal(await row('D').locator('.tr-ask').count(), 0);
});

test('a translation outlives a redraw of the chat but not an edit of the message', async () => {
  await tab.evaluate(() => {
    const panel = document.querySelector('#panel');
    document.querySelectorAll('.tr-ask, .tr-view').forEach((node) => node.remove());
    panel.replaceWith(panel.cloneNode(true));
  });
  await translation('B').waitFor({ timeout: 3000 });
  await tab.evaluate(() => (document.querySelector('[data-id="B"] [data-pre-plain-text] > div > .selectable-text').textContent = 'Hasta luego'));
  await row('B').locator('.tr-view').waitFor({ state: 'detached', timeout: 3000 });
});

test('the toolbar over a selection gets one more button that looks like its neighbours', async () => {
  await askFor(['Как дела?']);
  const buttons = await tab.evaluate(() => [...document.querySelectorAll('#wa-popovers-bucket button')].map((one) => [one.className, one.title]));
  assert.deepEqual(buttons, [['pressed', ''], ['plain', ''], ['plain', ''], ['plain', 'Перевести']]);
  await tab.keyboard.press('Escape');
  await tipCloses();
});

test('the tip starts with the language of the chat and leaves the draft alone until it is accepted', async () => {
  await askFor(['Как дела?']);
  await says('¿Cómo estás?');
  await tip().getByRole('radio', { name: 'Польский' }).click();
  await says('Jak się masz?');
  assert.deepEqual(await drafted(), ['Как дела?']);
  await tip().getByText('Заменить').click();
  await tipCloses();
  assert.deepEqual(await drafted(), ['Jak się masz?']);
});

test('Enter takes the translation and does not reach WhatsApp, and lines stay lines', async () => {
  await askFor(['Как дела?', 'Всё хорошо']);
  await tip().getByRole('radio', { name: 'Польский' }).click();
  await says('Wszystko dobrze');
  await tab.evaluate(() => (keys.length = 0));
  await tab.keyboard.press('Enter');
  await tipCloses();
  assert.deepEqual(await drafted(), ['Jak się masz?', 'Wszystko dobrze']);
  assert.deepEqual(await tab.evaluate(() => keys), []);
});

test('only the selected part is replaced, with its spaces', async () => {
  await askFor(['Hola, Как дела?'], ' Как дела?'.length);
  await says('¿Cómo estás?');
  await tab.keyboard.press('Enter');
  await tipCloses();
  assert.equal((await drafted())[0].replace(/\u00a0/g, ' '), 'Hola, ¿Cómo estás?');
});

test('a text already in that language has nothing to accept', async () => {
  await askFor(['Buenos días']);
  await says('Это уже испанский');
  assert.ok(await tip().getByText('Заменить').isDisabled());
  await tab.keyboard.press('Enter');
  assert.deepEqual(await drafted(), ['Buenos días']);
});

test('Escape closes the tip and not the chat, and so does another selection', async () => {
  await tab.evaluate(() => (keys.length = 0));
  await tab.keyboard.press('Escape');
  await tipCloses();
  assert.deepEqual(await tab.evaluate(() => keys), []);
  await askFor(['Как дела?']);
  await says('¿Cómo estás?');
  await tab.evaluate(() => getSelection().collapseToEnd());
  await tipCloses();
});

test('nothing is left after a stop', async () => {
  await tab.evaluate(() => document.dispatchEvent(new CustomEvent('site-mods:stop:web.whatsapp.com/translate')));
  assert.equal(await tab.evaluate(() => document.querySelectorAll('[class*="tr-"]').length), 0);
});
