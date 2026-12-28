// Tells a browser which program answers the extension.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const HOST = 'com.site_mods.host';
const MANIFEST = new URL('../extension/manifest.json', import.meta.url);

export async function extensionId() {
  const { key } = JSON.parse(await readFile(MANIFEST, 'utf8'));
  const hash = createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex').slice(0, 32);
  return [...hash].map((digit) => String.fromCharCode(97 + parseInt(digit, 16))).join('');
}

export async function register(browserFolder, program) {
  const folder = join(browserFolder, 'NativeMessagingHosts');
  const file = join(folder, `${HOST}.json`);
  const manifest = {
    name: HOST,
    description: 'Site Mods: passes requests from the extension to bb',
    path: program,
    type: 'stdio',
    allowed_origins: [`chrome-extension://${await extensionId()}/`],
  };
  await mkdir(folder, { recursive: true });
  await writeFile(file, `${JSON.stringify(manifest, null, 2)}\n`);
  return file;
}
