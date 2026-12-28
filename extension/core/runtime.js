// Gives every mod defineMod() and definePart(). Starting a mod stops its previous copy, so an edited file replaces the old one in place.
globalThis.siteModsState ??= {}; // mod id → 'started' or the reason it did not start
globalThis.siteModsParts ??= {};

globalThis.definePart = (id, make) => {
  siteModsParts[id] = make;
};

globalThis.defineMod = (id, start) => {
  const STOP = `site-mods:stop:${id}`;
  document.dispatchEvent(new CustomEvent(STOP));
  siteModsState[id] = 'started';

  const stopper = new AbortController();
  const { signal } = stopper;
  const stop = () => {
    delete siteModsState[id];
    stopper.abort();
  };
  document.addEventListener(STOP, stop, { once: true });
  // A mod may still be waiting for something when it is stopped; what it adds after that is undone at once.
  const onStop = (fn) => (signal.aborted ? fn() : signal.addEventListener('abort', fn, { once: true }));

  const css = (text) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(text);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    onStop(() => {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((other) => other !== sheet);
    });
  };

  const store = {
    get: (key) => JSON.parse(localStorage.getItem(`site-mods:${id}:${key}`)),
    set: (key, value) => localStorage.setItem(`site-mods:${id}:${key}`, JSON.stringify(value)),
  };

  const part = (name) => siteModsParts[`${id}/${name}`]();

  (async () => start({ signal, onStop, css, store, part }))().catch((error) => {
    if (signal.aborted) return;
    siteModsState[id] = `Мод упал: ${error.message}`;
    console.error(`[site-mods] ${id}`, error);
    stopper.abort();
  });
};
