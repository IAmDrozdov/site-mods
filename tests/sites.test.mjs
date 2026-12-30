// The real list and the real files of the mods: a slip here would reach the user's browser.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { Script } from 'node:vm';
import { EXTENSION } from '../tools/browser.mjs';

// private/ is there only for a user who keeps some mods out of git.
for (const root of ['sites', 'private'].map((name) => join(EXTENSION, name)).filter(existsSync)) {
  const entries = JSON.parse(readFileSync(join(root, 'mods.json'), 'utf8'));
  const folders = readdirSync(root, { withFileTypes: true })
    .filter((one) => one.isDirectory())
    .flatMap(({ name }) => readdirSync(join(root, name)).filter((mod) => !mod.startsWith('.')).map((mod) => `${name}/${mod}`));

  test(`${basename(root)}: every folder is in the list once, and every entry has a folder`, () => {
    assert.deepEqual(entries.map(({ site, mod }) => `${site}/${mod}`).sort(), folders.sort());
  });

  for (const { site, mod, title, about, files = ['main.js'] } of entries) {
    test(`${site}/${mod} is described and its files are sound`, () => {
      assert.ok(title && about, 'the popup shows title and about');
      const inFolder = readdirSync(join(root, site, mod)).filter((name) => name.endsWith('.js'));
      assert.deepEqual([...files].sort(), inFolder.sort(), 'every script of the folder is in "files"');
      assert.equal(files.at(-1), 'main.js');
      for (const name of files) new Script(readFileSync(join(root, site, mod, name), 'utf8'), { filename: name });
    });
  }
}
