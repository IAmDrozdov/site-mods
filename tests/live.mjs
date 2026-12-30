// The whole path with the real bb and a real agent: pnpm live <url> "<request>" ["<next request>"]
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { register } from '../host/register.mjs';
import { launch, untilSynced } from '../tools/browser.mjs';
import { openPopup } from './stand.mjs';

const [url, ...requests] = process.argv.slice(2);
const profile = await mkdtemp(join(tmpdir(), 'site-mods-live-'));
await register(profile, fileURLToPath(new URL('../host/run.sh', import.meta.url)));
const { context, worker } = await launch({ profile });
const started = Date.now();
const log = (...words) => console.log(`${Math.round((Date.now() - started) / 1000)}s`, ...words);
try {
  await untilSynced(worker);
  const page = await context.newPage();
  await page.goto(url);
  const popup = await openPopup(context, worker, page);
  await popup.setViewportSize({ width: 360, height: 560 });
  await page.bringToFront();
  for (const [i, request] of requests.entries()) {
    await popup.locator('textarea').fill(request);
    await popup.locator('.main').click();
    log('sent:', request);
    await popup.locator('.status.busy').waitFor({ timeout: 20000 });
    await popup.screenshot({ path: join(tmpdir(), `site-mods-live-${i}-busy.png`) });
    const reply = popup.locator('.bubble.agent, .bubble.error').nth(i);
    await reply.waitFor({ timeout: 600000 });
    log('reply:', await reply.textContent());
    await page.waitForTimeout(3000);
    await page.screenshot({ path: join(tmpdir(), `site-mods-live-${i}-page.png`) });
    await popup.screenshot({ path: join(tmpdir(), `site-mods-live-${i}-popup.png`) });
  }
  const chats = await worker.evaluate(() => chrome.storage.local.get(null));
  log('threads:', Object.values(chats).map((chat) => chat?.threadId).filter(Boolean).join(' '));
} finally {
  await context.close();
  await rm(profile, { recursive: true, force: true });
}
