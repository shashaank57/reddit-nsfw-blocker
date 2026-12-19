const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const puppeteer = require('puppeteer');

const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT_DIR, 'artifacts', 'visual');
const POPUP_URL = pathToFileURL(path.join(ROOT_DIR, 'src', 'popup', 'popup.html')).href;
const BLOCKED_URL = pathToFileURL(path.join(ROOT_DIR, 'src', 'blocked.html')).href;

const manifestVersion = JSON.parse(
  fs.readFileSync(path.join(ROOT_DIR, 'src', 'manifest.json'), 'utf8')
).version;

function createChromeMockScript(initialStorage, version) {
  return ({ storage, ver }) => {
    const store = Object.assign({}, storage);
    const listeners = [];

    window.chrome = {
      runtime: {
        getManifest: () => ({ version: ver }),
        getURL: (p) => p,
        sendMessage: () => Promise.resolve({})
      },
      tabs: {
        create: () => {}
      },
      storage: {
        local: {
          get: (keys, cb) => {
            const out = {};
            const list = Array.isArray(keys) ? keys : Object.keys(store);
            list.forEach((k) => {
              if (k in store) out[k] = store[k];
            });
            if (cb) cb(out);
          },
          set: (items, cb) => {
            const changes = {};
            Object.keys(items).forEach((k) => {
              changes[k] = { oldValue: store[k], newValue: items[k] };
              store[k] = items[k];
            });
            listeners.forEach((fn) => fn(changes, 'local'));
            if (cb) cb();
          }
        },
        onChanged: {
          addListener: (fn) => listeners.push(fn)
        }
      }
    };
  };
}

async function capturePopupState(browser, name, storage, viewportHeight = 580) {
  const page = await browser.newPage();
  await page.setViewport({ width: 360, height: viewportHeight, deviceScaleFactor: 2 });
  await page.evaluateOnNewDocument(createChromeMockScript(), { storage, ver: manifestVersion });
  await page.goto(POPUP_URL, { waitUntil: 'networkidle0' });
  await new Promise((r) => setTimeout(r, 150));

  const outPath = path.join(OUT_DIR, `${name}.png`);
  await page.screenshot({ path: outPath, fullPage: false });
  await page.close();
  console.log(`  [VISUAL] Saved ${path.relative(ROOT_DIR, outPath)}`);
}

async function capturePage(browser, name, url, viewport = { width: 1280, height: 720 }) {
  const page = await browser.newPage();
  await page.setViewport({ ...viewport, deviceScaleFactor: 2 });
  await page.goto(url, { waitUntil: 'networkidle0' });
  await new Promise((r) => setTimeout(r, 150));

  const outPath = path.join(OUT_DIR, `${name}.png`);
  await page.screenshot({ path: outPath });
  await page.close();
  console.log(`  [VISUAL] Saved ${path.relative(ROOT_DIR, outPath)}`);
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  console.log(`[VISUAL] Capturing UI artifacts into ${OUT_DIR}...`);

  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  try {
    // 1. Default Pro Free Beta state (with scrollbar visible at 580px popup height)
    await capturePopupState(browser, 'popup-default', {
      enabled: true,
      strictMode: true,
      blockedSubreddits: ['memes', 'dankmemes'],
      whitelistedProfiles: ['myprofile'],
      blockedCount: 42,
      isPro: true,
      lockEnabled: false,
      lockCooldownMinutes: 5
    });

    // 2. Non-Pro upsell state
    await capturePopupState(browser, 'popup-upsell', {
      enabled: true,
      strictMode: false,
      blockedSubreddits: [],
      whitelistedProfiles: [],
      blockedCount: 0,
      isPro: false,
      lockEnabled: false
    });

    // 3. Locked state with active cooldown countdown
    await capturePopupState(browser, 'popup-locked-pending', {
      enabled: true,
      strictMode: true,
      blockedSubreddits: ['example1', 'example2', 'example3', 'example4', 'example5'],
      whitelistedProfiles: ['friend_1', 'friend_2', 'myprofile'],
      blockedCount: 128,
      isPro: true,
      lockEnabled: true,
      lockCooldownMinutes: 5,
      lockUnlockRequestedAt: Date.now(),
      lockUnlockReadyAt: Date.now() + 4 * 60 * 1000 + 37 * 1000
    });

    // 4. Upsell + rating bar (full height so footer & rating bar are visible)
    await capturePopupState(browser, 'popup-rating-bar', {
      enabled: true,
      strictMode: true,
      blockedSubreddits: ['memes'],
      whitelistedProfiles: [],
      blockedCount: 12,
      ratingDismissed: false,
      isPro: true,
      lockEnabled: false,
      lockCooldownMinutes: 5
    }, 820);

    // 5. Full blocked page screen
    await capturePage(browser, 'blocked-page', BLOCKED_URL, { width: 1280, height: 720 });
  } finally {
    await browser.close();
  }

  console.log('[VISUAL] Done!');
}

main().catch((err) => {
  console.error('[VISUAL ERROR]', err);
  process.exit(1);
});
