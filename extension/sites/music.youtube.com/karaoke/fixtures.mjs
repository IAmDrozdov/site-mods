// Made-up records in the format of lrclib.net.

// LRCLIB writes its lists with and without an indent; every line lasts 4 s, every word 0.5 s.
export function lyricsfile(song, pad = '') {
  const wordPad = `${pad}  ${pad}`;
  const rows = song.flatMap((text, i) => {
    const start = 1000 + i * 4000;
    const words = text.split(' ').flatMap((word, k, all) => [
      `${wordPad}- text: '${word}${k < all.length - 1 ? ' ' : ''}'`,
      `${wordPad}  start_ms: ${start + k * 500}`,
      `${wordPad}  end_ms: ${start + k * 500 + 400}`,
    ]);
    return [`${pad}- text: '${text}'`, `${pad}  start_ms: ${start}`, `${pad}  end_ms: ${start + 4000}`, `${pad}  words:`, ...words];
  });
  return ["version: '1.0'", 'metadata:', "  title: 'x'", 'lines:', ...rows, `plain: '${song[0]}'`].join('\n');
}
