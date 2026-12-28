// Loads one part of a mod outside the browser: loadPart(new URL('./lyrics.js', import.meta.url), { fetch }).
import { readFileSync } from 'node:fs';

export function loadPart(url, globals = {}) {
  let make;
  const run = new Function('definePart', ...Object.keys(globals), readFileSync(url, 'utf8'));
  run((id, part) => (make = part), ...Object.values(globals));
  return make();
}
