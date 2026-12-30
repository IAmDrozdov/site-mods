// Translates with the models built into Chrome: the texts never leave the computer.
definePart('web.whatsapp.com/translate/engine', () => {
  const SURE = 0.8; // a word like "Tak" or "Vale" fits many languages and scores less; then the chat decides
  const CHAT = 3000; // letters of the chat are enough to name its language
  const ALPHABETS = { Jpan: ['Hira', 'Kana', 'Hani'], Kore: ['Hang'], Hans: ['Hani'], Hant: ['Hani'] };
  // On the way through English the model turns "Добрый день!" into a farewell.
  const HELLO = /^\s*(?:добрый день|здравствуйте)(?!\p{L}|\s*,)([^\p{L}]*)/iu;
  const names = new Intl.DisplayNames('ru', { type: 'language' });
  const translators = new Map();
  let detector;

  const nameOf = (language) => names.of(language);
  function isWrittenIn(text, language) {
    const { script } = new Intl.Locale(language).maximize();
    return (ALPHABETS[script] ?? [script]).some((alphabet) => new RegExp(`\\p{Script=${alphabet}}`, 'u').test(text));
  }

  // Chrome downloads a model only right after a click, and a slow first download can outlive that click.
  const explain = (error) =>
    error.name === 'NotAllowedError' ? new Error('Chrome скачает язык после ещё одного клика. Нажми ещё раз') : error;
  const watch = (onProgress) => (model) =>
    model.addEventListener('downloadprogress', ({ loaded }) => loaded > 0 && loaded < 1 && onProgress?.(loaded));

  function getDetector() {
    detector ??= LanguageDetector.create().catch((error) => {
      detector = undefined;
      throw explain(error);
    });
    return detector;
  }

  const canTranslate = async (from, to) =>
    from === to || (await Translator.availability({ sourceLanguage: from, targetLanguage: to })) !== 'unavailable';

  function getTranslator(from, to, onProgress) {
    const pair = `${from}>${to}`;
    if (!translators.has(pair)) {
      const made = (async () => {
        if (!(await canTranslate(from, to))) throw new Error(`Chrome не умеет переводить этот язык: ${nameOf(from)}`);
        return Translator.create({ sourceLanguage: from, targetLanguage: to, monitor: watch(onProgress) });
      })();
      translators.set(pair, made);
      made.catch(() => translators.delete(pair));
    }
    return translators.get(pair).catch((error) => {
      throw explain(error);
    });
  }

  // chat: the other messages, they settle the language of a short one.
  async function languageOf(text, to, chat = []) {
    const model = await getDetector();
    const guess = async (sample) =>
      (await model.detect(sample)).filter(({ detectedLanguage: one }) => one !== 'und' && isWrittenIn(text, one));
    const own = await guess(text);
    if (!own.length) throw new Error('Не понимаю, какой это язык');
    if (own[0].confidence >= SURE) return own[0].detectedLanguage;
    const alike = chat.filter((message) => isWrittenIn(message, own[0].detectedLanguage)).join('\n').slice(-CHAT);
    const around = alike ? (await guess(alike)).filter(({ confidence }) => confidence >= SURE) : [];
    for (const { detectedLanguage: one } of [...around, ...own]) if (await canTranslate(one, to)) return one;
    throw new Error('Не понимаю, какой это язык');
  }

  // Line by line: the model glues lines together. A line without a word in the source language stays as it is.
  async function translate(text, from, to, onProgress) {
    const model = await getTranslator(from, to, onProgress);
    const lines = [];
    for (const line of text.split('\n')) {
      const hello = from === 'ru' && to === 'pl' && line.match(HELLO);
      const start = hello ? `Dzień dobry${hello[1]}` : '';
      const rest = hello ? line.slice(hello[0].length) : line;
      lines.push(start + (isWrittenIn(rest, from) ? (await model.translate(rest)).trim() : rest));
    }
    return lines.join('\n');
  }

  function close() {
    for (const model of [detector, ...translators.values()]) model?.then((one) => one.destroy(), () => {});
    detector = undefined;
    translators.clear();
  }

  return { nameOf, languageOf, translate, close };
});
