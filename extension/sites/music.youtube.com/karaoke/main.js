// Karaoke for the Lyrics tab: the line being sung grows like an icon in the Dock and stays in view. Timing: lrclib.net.
defineMod('music.youtube.com/karaoke', ({ signal, onStop, css, store, part }) => {
  const { findLyrics, verseStarts } = part('lyrics');
  const LYRICS_TAB = 'ytmusic-tab-renderer[page-type="MUSIC_PAGE_TYPE_TRACK_LYRICS"]';
  const LEAD = 0.15; // s: the line lights up a little early, to hide its fade-in
  const GAP = 5; // s without singing after which no line stays lit
  const SHIFT_STEP = 0.25; // s
  const FOLLOW_PAUSE = 4000; // ms the text stays put after the user scrolls it
  const GROW = 0.45; // how much larger the sung line gets
  const REACH = 44; // px above and below it that grow too
  const CALM = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const GLIDE = CALM ? 1 : 600; // ms

  css(`
    ${LYRICS_TAB}[data-karaoke] > ytmusic-section-list-renderer { display: none; }
    ytmusic-tab-renderer:not([page-type="MUSIC_PAGE_TYPE_TRACK_LYRICS"]) > .karaoke { display: none; }
    /* The size, the font and the margins of the site's own lyrics. */
    .karaoke { --sung: #ffd60a; color: #fff; font-size: 14px; line-height: 1.4; overflow-x: clip; }
    .karaoke-note { padding-top: 16px; color: #aaa; }
    .karaoke-lines { position: relative; padding: 16px 0; }
    .karaoke-line {
      width: fit-content;
      color: rgb(255 255 255 / .6);
      cursor: pointer;
      transform-origin: left center;
      transition: color .25s, font-weight .25s;
    }
    .measuring .karaoke-line { transition: none; font-weight: 700; white-space: nowrap; }
    .karaoke-line.verse { margin-top: 1.4em; }
    .karaoke-line:hover { color: rgb(255 255 255 / .8); }
    .karaoke-line.on { color: var(--sung); font-weight: 700; }
    .karaoke-line.on .karaoke-word {
      --edge: calc(var(--p, 0) * 115%);
      background: linear-gradient(90deg, var(--sung) calc(var(--edge) - 15%), #fff var(--edge));
      background-clip: text;
      color: transparent;
    }
    .karaoke-source { padding-top: 16px; color: #aaa; }
    .karaoke-shift {
      position: sticky;
      bottom: 12px;
      display: flex;
      align-items: center;
      width: fit-content;
      margin: 0 12px 0 auto;
      padding: 3px;
      border-radius: 17px;
      background: rgb(44 44 46 / .92);
      box-shadow: 0 0 0 .5px rgb(255 255 255 / .16), 0 6px 20px rgb(0 0 0 / .45);
      font-size: 12px;
      opacity: 0;
      transition: opacity .25s;
    }
    .karaoke:hover .karaoke-shift, .karaoke-shift:focus-within, .karaoke-shift.keep { opacity: 1; }
    .karaoke button {
      padding: 6px 12px;
      border: 0;
      border-radius: 14px;
      background: none;
      color: #fff;
      font: inherit;
      cursor: pointer;
    }
    .karaoke button:hover { background: rgb(255 255 255 / .14); }
    .karaoke-shift output { min-width: 56px; text-align: center; color: #aaa; font-variant-numeric: tabular-nums; }
    @media (prefers-reduced-motion: reduce) {
      .karaoke-line, .karaoke-shift { transition: none; }
    }
  `);

  // ── Panel ─────────────────────────────────────────────────────────────────

  const el = (tag, className, ...children) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    node.append(...children);
    return node;
  };
  const clamp = (x) => Math.min(1, Math.max(0, x));
  const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;

  const panel = el('div', 'karaoke');
  const found = new Map(); // track key → lyrics, so that a repeated song asks LRCLIB nothing
  let host = null; // the tab renderer; it is also the scroller
  let video = null;
  let adPlaying = false;
  let track = null; // { key, lines, shift }
  let lastSeen = '';
  let siteText = ''; // the site's own lyrics that the verses were taken from
  let lit = -1;
  let scrolledTo = null; // index of the line; -1 is the top
  let holdUntil = 0;
  let glide = null;
  let list = null;
  let measured = false;
  const lens = { y: 0, grow: 0 }; // where the text is enlarged, and how much

  function resetView() {
    track?.lines?.[lit]?.node.classList.remove('on');
    lit = -1;
    scrolledTo = null;
    holdUntil = 0;
    glide = null;
    siteText = '';
    lens.grow = 0;
  }

  function lineNode(line) {
    const node = el('div', 'karaoke-line');
    if (line.words.length) {
      let end = 0;
      line.wordNodes = line.words.map((word) => {
        const at = line.text.indexOf(word.text, end);
        node.append(at < 0 ? ' ' : line.text.slice(end, at));
        if (at >= 0) end = at + word.text.length;
        const span = el('span', 'karaoke-word', word.text);
        node.append(span);
        return span;
      });
    } else {
      node.textContent = line.text;
    }
    node.addEventListener('click', () => {
      if (!getSelection().isCollapsed) return;
      // Setting video.currentTime instead hangs the site's player.
      document.querySelector('#movie_player').seekTo(Math.max(0, line.start + track.shift), true);
      holdUntil = 0;
    });
    line.node = node;
    line.transform = '';
    return node;
  }

  function splitIntoVerses() {
    const text = host.querySelector('ytmusic-description-shelf-renderer .description')?.textContent ?? '';
    if (text === siteText) return;
    siteText = text;
    verseStarts(track.lines, text).forEach((opens, i) => track.lines[i].node.classList.toggle('verse', opens));
    measured = false;
  }

  function shiftControl(keepVisible) {
    const value = el('output');
    const print = () => {
      const sign = track.shift > 0 ? '+' : '';
      value.textContent = `${sign}${track.shift.toLocaleString('ru')} с`;
    };
    const button = (label, title, step) => {
      const node = el('button', '', label);
      node.title = title;
      node.addEventListener('click', () => {
        track.shift += step;
        print();
        store.set(`shift:${track.key}`, track.shift);
      });
      return node;
    };
    print();
    return el(
      'div',
      keepVisible ? 'karaoke-shift keep' : 'karaoke-shift',
      button('Раньше', 'Текст отстаёт от песни', -SHIFT_STEP),
      value,
      button('Позже', 'Текст спешит', SHIFT_STEP),
    );
  }

  function showLyrics({ lines, otherVersion }, duration) {
    track.lines = lines;
    measured = false;
    list = el('div', 'karaoke-lines', ...lines.map(lineNode), el('div', 'karaoke-source', 'Тайминг: LRCLIB'));
    const note = `Тайминг от версии ${clock(otherVersion ?? 0)}, а играет ${clock(duration)}. Если текст не попадает, подвиньте его кнопками внизу.`;
    panel.replaceChildren(...(otherVersion ? [el('div', 'karaoke-note', note)] : []), list, shiftControl(Boolean(otherVersion)));
    resetView();
  }

  async function load(key, meta, duration) {
    const mine = { key, shift: store.get(`shift:${key}`) ?? 0 };
    track = mine;
    panel.replaceChildren();
    try {
      if (!found.has(key)) found.set(key, await findLyrics(meta, duration, signal));
      if (track !== mine || signal.aborted) return;
      const lyrics = found.get(key);
      if (lyrics) showLyrics(lyrics, duration);
      else panel.replaceChildren(el('div', 'karaoke-note', 'Тайминга для этой песни нет, поэтому текст обычный.'));
    } catch (error) {
      if (track !== mine || signal.aborted) return;
      console.warn('[site-mods] karaoke', error);
      const retry = el('button', '', 'Повторить');
      retry.addEventListener('click', () => load(key, meta, duration));
      panel.replaceChildren(el('div', 'karaoke-note', 'Не удалось загрузить тайминг с lrclib.net.', retry));
    }
    mount();
  }

  // ── Following the player ──────────────────────────────────────────────────

  function mount() {
    const tab = document.querySelector(LYRICS_TAB);
    if (tab && tab !== host) resetView();
    host = tab;
    // During an ad or right after a track change the panel still has the old song, and the site's text is better.
    panel.hidden = adPlaying || track?.key !== lastSeen;
    if (!host) return;
    if (panel.parentElement !== host) host.prepend(panel);
    const ready = Boolean(track?.lines) && !panel.hidden;
    host.toggleAttribute('data-karaoke', ready);
    if (ready) splitIntoVerses();
  }

  function tick() {
    video = document.querySelector('ytmusic-player video');
    adPlaying = Boolean(document.querySelector('ytmusic-player .ad-showing'));
    const meta = navigator.mediaSession.metadata;
    if (meta?.title && video?.duration && !adPlaying) {
      const key = [meta.title, meta.artist, Math.round(video.duration)].join(' | ');
      // Title and duration change at different moments, so wait until they settle.
      // Songs are looked up only while the Lyrics tab is open.
      if (host && key === lastSeen && key !== track?.key) {
        load(key, { title: meta.title, artist: meta.artist }, video.duration);
      }
      lastSeen = key;
    }
    mount();
  }

  function paint(line, time) {
    line.wordNodes?.forEach((node, i) => {
      const word = line.words[i];
      const end = word.end ?? line.words[i + 1]?.start ?? line.end;
      const length = Math.min(1.2, Math.max(0.05, end - word.start));
      node.style.setProperty('--p', clamp((time - word.start) / length));
    });
  }

  // Read once per layout: transforms do not change these numbers. False while the panel is hidden.
  function measure() {
    const width = list.clientWidth;
    if (!width) return false;
    const { lines } = track;
    for (const { node } of lines) node.style.whiteSpace = '';
    const row = Math.min(...lines.map(({ node }) => node.offsetHeight));
    for (const line of lines) {
      line.y = line.node.offsetTop + line.node.offsetHeight / 2;
      line.single = line.node.offsetHeight < row * 1.5;
    }
    list.classList.add('measuring');
    for (const line of lines) line.room = line.single ? width / (line.node.offsetWidth + 1) : 1;
    list.classList.remove('measuring');
    // Bold must not push the last word of a full line down.
    for (const { node, single } of lines) if (single) node.style.whiteSpace = 'nowrap';
    return true;
  }

  // Moves the lens to the sung line. Lines grow by their distance from it and make room for each other.
  function magnify(elapsed) {
    const target = track.lines[lit];
    const grow = target ? Math.min(GROW, target.room - 1) : 0;
    if (target && Math.abs(target.y - lens.y) > REACH * 3) lens.grow = 0;
    if (target && lens.grow < 0.01) lens.y = target.y;
    const step = CALM ? 1 : 1 - Math.exp(-elapsed / 90);
    lens.y += ((target?.y ?? lens.y) - lens.y) * step;
    lens.grow += (grow - lens.grow) * step;
    for (const line of track.lines) {
      const far = Math.min(1, Math.max(-1, (line.y - lens.y) / REACH));
      const scale = Math.min(1 + lens.grow * Math.cos((far * Math.PI) / 2) ** 2, Math.max(line.room, 0.9));
      const push = lens.grow * REACH * (far / 2 + Math.sin(far * Math.PI) / (2 * Math.PI)); // the integral of the growth
      const transform = `translateY(${push.toFixed(2)}px) scale(${scale.toFixed(4)})`;
      if (line.transform !== transform) line.node.style.transform = line.transform = transform;
    }
  }

  function follow(current, now) {
    if (scrolledTo !== current && now > holdUntil) {
      const top = list.getBoundingClientRect().top - host.getBoundingClientRect().top + host.scrollTop;
      const to = top + track.lines[Math.max(0, current)].y - host.clientHeight * 0.38;
      const end = host.scrollHeight - host.clientHeight;
      glide = { from: host.scrollTop, to: Math.min(end, Math.max(0, to)), startedAt: now };
      scrolledTo = current;
    }
    if (!glide) return;
    const k = clamp((now - glide.startedAt) / GLIDE);
    host.scrollTop = glide.from + (glide.to - glide.from) * (1 - (1 - k) ** 4);
    if (k === 1) glide = null;
  }

  const relayout = () => {
    measured = false;
    scrolledTo = null;
  };
  const resized = new ResizeObserver(relayout);
  resized.observe(panel);
  document.fonts.addEventListener('loadingdone', relayout, { signal });

  let frameId = 0;
  let lastFrame = 0;
  function frame(now) {
    frameId = requestAnimationFrame(frame);
    const elapsed = now - lastFrame;
    lastFrame = now;
    if (!track?.lines || panel.hidden || !host?.matches(LYRICS_TAB)) return;
    const { lines, shift } = track;
    const time = video.currentTime - shift;
    const current = lines.findLastIndex((line) => line.start <= time + LEAD);
    const silent = current < 0 || (time > lines[current].end && (lines[current + 1]?.start ?? Infinity) - lines[current].end >= GAP);
    const sung = silent ? -1 : current;
    if (sung !== lit) {
      lines[lit]?.node.classList.remove('on');
      lines[sung]?.node.classList.add('on');
      lit = sung;
    }
    if (lit >= 0) paint(lines[lit], time);
    measured ||= measure();
    if (!measured) return;
    magnify(elapsed);
    follow(current, now);
  }

  function letGo() {
    glide = null;
    scrolledTo = null;
    holdUntil = performance.now() + FOLLOW_PAUSE;
  }
  document.addEventListener('wheel', (event) => host?.contains(event.target) && letGo(), { capture: true, passive: true, signal });
  // The scroller itself is the target only when its scrollbar is grabbed.
  document.addEventListener('pointerdown', (event) => event.target === host && letGo(), { capture: true, signal });

  const ticker = setInterval(tick, 400);
  tick();
  frameId = requestAnimationFrame(frame);
  onStop(() => {
    clearInterval(ticker);
    cancelAnimationFrame(frameId);
    resized.disconnect();
    panel.remove();
    document.querySelectorAll('[data-karaoke]').forEach((node) => node.removeAttribute('data-karaoke'));
  });
});
