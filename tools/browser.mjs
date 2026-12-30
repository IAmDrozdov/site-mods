// A test Chromium with the extension installed; it has its own profile and never touches the user's Chrome.
import { chromium } from 'playwright';
import { fileURLToPath } from 'node:url';

export const EXTENSION = fileURLToPath(new URL('../extension', import.meta.url));

export async function launch({ profile = '', extension = EXTENSION, width = 1600, height = 900 } = {}) {
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    viewport: { width, height },
    locale: 'en-US',
    // Some sites turn away the "HeadlessChrome" user agent as an unsupported browser.
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36',
    args: [
      '--use-mock-keychain',
      '--password-store=basic',
      '--mute-audio',
      // Without a real sound device the player clock would stand still.
      '--disable-audio-output',
      '--autoplay-policy=no-user-gesture-required',
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
    ],
  });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  // As in the user's Chrome: with developer mode off an extension that reloads itself stays switched off.
  const settings = await context.newPage();
  await settings.goto('chrome://extensions');
  await settings.evaluate(() => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }));
  await settings.close();
  return { context, worker };
}

// Resolves when the extension has applied (or rejected) every mod at least once.
export async function untilSynced(worker) {
  while (!(await worker.evaluate(async () => (await chrome.storage.session.get('applied')).applied))) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
