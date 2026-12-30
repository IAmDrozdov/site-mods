import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadPart } from '#tests/part.mjs';

// The fake detector knows these texts; the fake translator wraps what it was given.
const GUESSES = {
  'Buenos días a todos': [['es', 1]],
  Vale: [['it', 0.24], ['en', 0.24], ['es', 0.07]],
  Привет: [['ru', 0.56], ['bg', 0.29]],
  'Дзякуй вялікі': [['be', 0.95], ['ru', 0.04]],
  Tak: [['ar-Latn', 0.31], ['en', 0.13]],
  '👍': [['km', 0.4]],
};

function engine({ fail } = {}) {
  const made = [];
  const model = (more) => ({ destroy: () => made.push('destroyed'), ...more });
  const LanguageDetector = {
    create: async () =>
      model({ detect: async (text) => (GUESSES[text] ?? []).map(([detectedLanguage, confidence]) => ({ detectedLanguage, confidence })) }),
  };
  const Translator = {
    availability: async ({ sourceLanguage }) => (['be', 'ar-Latn'].includes(sourceLanguage) ? 'unavailable' : 'available'),
    create: async ({ sourceLanguage, targetLanguage }) => {
      made.push(`${sourceLanguage}>${targetLanguage}`);
      if (fail?.()) throw Object.assign(new Error('gesture'), { name: 'NotAllowedError' });
      return model({ translate: async (text) => `<${text}>` });
    },
  };
  return { made, ...loadPart(new URL('./engine.js', import.meta.url), { Translator, LanguageDetector }) };
}

test('a clear text names its own language, a short one takes that of the chat', async () => {
  const { languageOf } = engine();
  assert.equal(await languageOf('Buenos días a todos', 'ru'), 'es');
  assert.equal(await languageOf('Vale', 'ru'), 'it');
  assert.equal(await languageOf('Vale', 'ru', ['Buenos días a todos', 'Привет']), 'es');
});

test('the chat never lends a language with another alphabet', async () => {
  assert.equal(await engine().languageOf('Привет', 'ru', ['Buenos días a todos']), 'ru');
});

test('a guess Chrome cannot translate gives way to the next one', async () => {
  assert.equal(await engine().languageOf('Tak', 'ru'), 'en');
});

test('a language without a model and a text without words are named as the reason', async () => {
  const { languageOf, translate } = engine();
  await assert.rejects(async () => translate('Дзякуй вялікі', await languageOf('Дзякуй вялікі', 'ru'), 'ru'), /белорусский/);
  await assert.rejects(languageOf('👍', 'ru'), /Не понимаю/);
});

test('lines stay apart, and a line without the source language is left alone', async () => {
  const text = await engine().translate('Квартира свободна?\n\nhttps://example.com 1500 zł\nСпасибо', 'ru', 'pl');
  assert.equal(text, '<Квартира свободна?>\n\nhttps://example.com 1500 zł\n<Спасибо>');
});

test('a greeting on its own does not become a farewell in Polish', async () => {
  const { translate } = engine();
  assert.equal(await translate('Добрый день! Есть места?', 'ru', 'pl'), 'Dzień dobry! <Есть места?>');
  assert.equal(await translate('здравствуйте', 'ru', 'pl'), 'Dzień dobry');
  assert.equal(await translate('Добрый день, есть места?', 'ru', 'pl'), '<Добрый день, есть места?>');
  assert.equal(await translate('Добрый день!', 'ru', 'en'), '<Добрый день!>');
});

test('a model is made once, and a refusal is not remembered', async () => {
  let refuse = true;
  const { translate, made, close } = engine({ fail: () => refuse });
  await assert.rejects(translate('Hola', 'es', 'ru'), /Нажми ещё раз/);
  refuse = false;
  assert.equal(await translate('Hola', 'es', 'ru'), '<Hola>');
  await translate('Hola', 'es', 'ru');
  assert.deepEqual(made, ['es>ru', 'es>ru']);
  close();
  await new Promise(setImmediate);
  assert.equal(made.at(-1), 'destroyed');
});
