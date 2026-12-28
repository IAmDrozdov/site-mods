// Opens a page with the mods applied: pnpm open <url> [options], see USAGE.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { covers } from '../extension/core/registry.js';
import { launch, untilSynced } from './browser.mjs';

const USAGE = `Usage: pnpm open <url> [options]
  --shot out.png     save a screenshot
  --eval 'js'        run an expression in the page and print the result
  --page page.html   show this saved page at <url> instead of the live one
  --wait 3000        ms to wait after the page opens
  --size 1600x900    window size
  --keep             remember cookies between runs (one run at a time)`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    shot: { type: 'string' },
    eval: { type: 'string' },
    page: { type: 'string' },
    wait: { type: 'string', default: '3000' },
    size: { type: 'string', default: '1600x900' },
    keep: { type: 'boolean', default: false },
  },
});
const [url] = positionals;
if (!url) {
  console.error(USAGE);
  process.exit(1);
}
const [width, height] = values.size.split('x').map(Number);
const profile = values.keep ? fileURLToPath(new URL('../.profile', import.meta.url)) : '';
const { context, worker } = await launch({ profile, width, height });
try {
  await untilSynced(worker);
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.text().includes('[site-mods]')) console.log(`console ${message.type()}: ${message.text()}`);
  });
  page.on('pageerror', (error) => console.log(`page error: ${error.message}`));
  if (values.page) {
    const body = await readFile(values.page, 'utf8');
    await page.route(url, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html>${body}` }));
  }
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(Number(values.wait));
  const { applied, errors } = await worker.evaluate(() => chrome.storage.session.get(['applied', 'errors']));
  console.log(`opened: ${page.url()}`);
  const { hostname } = new URL(page.url());
  const working = Object.keys(applied).filter((id) => covers(applied[id].site, hostname) && !errors[id]);
  console.log(`mods on this page: ${working.join(', ') || 'none'}`);
  for (const [id, text] of Object.entries(errors)) console.log(`mod error: ${id}: ${text}`);
  if (values.eval) console.log('eval:', JSON.stringify(await page.evaluate(values.eval), null, 2));
  if (values.shot) await page.screenshot({ path: values.shot });
} finally {
  await context.close();
}
