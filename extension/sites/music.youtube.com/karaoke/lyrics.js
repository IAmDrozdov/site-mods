// Finds timed lyrics on lrclib.net for a song and lines them up with the site's own text.
definePart('music.youtube.com/karaoke/lyrics', () => {
  const norm = (text) =>
    text.toLowerCase().normalize('NFKD').replace(/\p{M}|['’`]/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

  const median = (numbers) => numbers.sort((a, b) => a - b)[Math.floor(numbers.length / 2)];

  // "Linkin Park - Numb (Official Video)" → { artist: "Linkin Park", title: "Numb" }
  function cleanUp(rawTitle, artist) {
    const junk =
      /[([][^)\]]*(?:\b(?:official|video|audio|lyrics?|visuali[sz]er|remaster(?:ed)?|upgrade|hd|hq|4k|mv|feat|ft|prod)\b|клип|премьера)[^)\]]*[)\]]/gi;
    const title = rawTitle.replace(junk, ' ').replace(/\s(?:feat|ft)\.?\s.*$/i, '').trim() || rawTitle;
    const version =
      /^(?:live|acoustic|demo|instrumental)$|^live (?:at|from|in|on)\b|\b(?:version|edit|mix|remix|remaster(?:ed)?(?: \d{4})?)$/i;
    const parts = title.split(/\s+[-–—|]\s+/).filter((part, i) => i === 0 || !version.test(part.trim()));
    if (parts.length < 2) return { artist, title: parts[0] };
    const others = parts.filter((part) => norm(part) !== norm(artist));
    return others.length < parts.length ? { artist, title: others[0] ?? title } : { artist: parts[0], title: parts[1] };
  }

  function scalar(raw) {
    if (raw.startsWith("'")) return raw.slice(1, -1).replaceAll("''", "'");
    if (!raw.startsWith('"')) return raw;
    try {
      return JSON.parse(raw);
    } catch {
      return raw.replace(/^"|"$/g, '');
    }
  }

  // Reads the "lines" part of an LRCLIB lyricsfile: YAML where the list may or may not be indented.
  function parse(yaml) {
    const lines = [];
    let lineColumn = null;
    for (const row of (yaml ?? '').split(/^lines:.*$/m)[1]?.split('\n') ?? []) {
      if (/^[a-z]/i.test(row)) break;
      const [, indent, dash, key, raw] = row.match(/^( *)(- +)?(text|start_ms|end_ms): ?(.*)$/) ?? [];
      if (!key) continue;
      const column = indent.length + (dash?.length ?? 0);
      lineColumn ??= column;
      const isWord = column > lineColumn;
      const siblings = isWord ? lines.at(-1).words : lines;
      if (dash) siblings.push(isWord ? {} : { words: [] });
      const target = siblings.at(-1);
      if (!target) continue;
      if (key === 'text') target.text = scalar(raw).trim();
      else target[key === 'start_ms' ? 'start' : 'end'] = Number(raw) / 1000;
    }
    // An empty line marks where the singing stops, so ends are set before such lines are dropped.
    lines.forEach((line, i) => (line.end ??= lines[i + 1]?.start));
    const sung = lines.filter((line) => line.text && Number.isFinite(line.start));
    sung.forEach((line) => {
      line.end ??= line.start + 5;
      const span = (line.words.at(-1)?.start ?? 0) - (line.words[0]?.start ?? 0);
      // Some records squeeze a whole line into a fraction of a second.
      if (line.words.length > 1 && span < line.text.length / 45) line.words = [];
    });
    return sung;
  }

  // How far apart two records put the same lines, in seconds.
  function disagreement(a, b) {
    const gaps = [];
    for (const [text, start] of a.starts) if (b.starts.has(text)) gaps.push(Math.abs(start - b.starts.get(text)));
    return gaps.length >= 4 ? median(gaps) : Infinity;
  }

  function startsOf(lines) {
    const starts = new Map();
    const repeated = new Set();
    for (const line of lines) {
      const text = norm(line.text);
      if (starts.has(text)) repeated.add(text);
      starts.set(text, line.start);
    }
    for (const text of repeated) starts.delete(text);
    return starts;
  }

  // Records of the right length vote for the timing; word timing is taken only from a record that agrees with it.
  function pick(records, duration) {
    const all = records
      .map((record) => {
        const lines = parse(record.lyricsfile);
        const worded = lines.filter((line) => line.words.length).length > lines.length / 2;
        return { lines, worded, starts: startsOf(lines), duration: record.duration, drift: Math.abs(record.duration - duration) };
      })
      .filter((one) => one.lines.length > 3 && one.drift <= 15);
    const near = all.filter((one) => one.drift <= 3);
    const pool = near.length ? near : all;
    if (!pool.length) return null;
    for (const one of pool) one.votes = pool.filter((other) => disagreement(one, other) < 0.6).length;
    const base = pool.sort((a, b) => b.votes - a.votes || a.drift - b.drift)[0];
    const worded = all
      .filter((one) => one.worded && (one === base || disagreement(one, base) < 0.4))
      .sort((a, b) => disagreement(a, base) - disagreement(b, base))[0];
    return { lines: (worded ?? base).lines, otherVersion: near.length ? null : base.duration };
  }

  async function search(params, signal) {
    const url = `https://lrclib.net/api/search?${new URLSearchParams(params)}`;
    const response = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error(`LRCLIB ${response.status}`);
    return response.json();
  }

  // Resolves to { lines, otherVersion } or null; otherVersion is the length of the song the timing was made for, if it differs.
  async function findLyrics(meta, duration, signal) {
    const { artist, title } = cleanUp(meta.title, meta.artist);
    const answers = await Promise.allSettled([
      search({ track_name: title, artist_name: artist }, signal),
      search({ q: `${artist} ${title}` }, signal),
    ]);
    const results = answers.filter((answer) => answer.status === 'fulfilled').flatMap((answer) => answer.value);
    if (!results.length && answers.some((answer) => answer.status === 'rejected')) throw answers.find((a) => a.reason).reason;

    const singers = artist.split(/,|&|\bfeat\b|\bft\b|\sx\s|\sи\s|\sand\s/i).map(norm).filter(Boolean);
    const records = new Map(results.map((record) => [record.id, record]));
    const matching = [...records.values()].filter((record) => {
      const name = norm(record.trackName ?? '');
      const credits = `${norm(record.artistName ?? '')} ${name}`;
      const sameTitle = norm(title) ? name.includes(norm(title)) : record.trackName === title;
      return record.duration && sameTitle && singers.some((singer) => credits.includes(singer));
    });
    return pick(matching, duration);
  }

  // Share of common words: the site and LRCLIB often write the same line a little differently.
  function likeness(a, b) {
    const left = a.split(' ');
    const right = b.split(' ');
    const total = left.length + right.length;
    let common = 0;
    for (const word of left) {
      const at = right.indexOf(word);
      if (at < 0) continue;
      right.splice(at, 1);
      common += 1;
    }
    return (2 * common) / total;
  }

  // Which lines open a verse. LRCLIB has no verses, so they come from the empty lines in the site's own text.
  function verseStarts(lines, siteText) {
    const rows = siteText.split('\n').map(norm);
    let next = 0;
    return lines.map((line) => {
      const scores = rows.slice(next, next + 8).map((row) => (row ? likeness(row, norm(line.text)) : 0));
      const best = Math.max(0, ...scores);
      if (best < 0.6) return false;
      const at = next + scores.indexOf(best);
      next = at + 1;
      return at > 0 && !rows[at - 1];
    });
  }

  return { findLyrics, verseStarts };
});
