const puppeteer = require('puppeteer');
const path = require('path');
const fs = require('fs');
const assert = require('assert');

const browserArg = process.argv.find((a) => a.startsWith('--browser='));
const TARGET_BROWSER = (browserArg ? browserArg.split('=')[1] : (process.env.BROWSER || 'chrome')).toLowerCase();
const filterArg = process.argv.find((a) => a.startsWith('--filter='));
const TEST_FILTER = filterArg ? filterArg.split('=').slice(1).join('=').toLowerCase() : '';
const IS_FIREFOX = TARGET_BROWSER === 'firefox';
const FIREFOX_EXTENSION_ID = 'reddit-nsfw-blocker@extension.local';
const FIREFOX_TEST_UUID = '11111111-2222-3333-4444-555555555555';

console.log(`🚀 Starting Real Browser E2E Extension Test Suite (${IS_FIREFOX ? 'Firefox' : 'Chrome'})...\n`);

const EXTENSION_PATH = path.resolve(__dirname, '../src');

function findFirefoxExecutable() {
  if (process.env.FIREFOX_PATH && fs.existsSync(process.env.FIREFOX_PATH)) {
    return process.env.FIREFOX_PATH;
  }
  const candidates = [
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Mozilla Firefox', 'firefox.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Mozilla Firefox', 'firefox.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Mozilla Firefox', 'firefox.exe'),
    '/Applications/Firefox.app/Contents/MacOS/firefox',
    '/usr/bin/firefox'
  ];
  return candidates.find((p) => p && fs.existsSync(p));
}

async function runBrowserTests() {
  let passed = 0;
  let failed = 0;
  let skipped = 0;

  console.log(`📦 Loading Extension from: ${EXTENSION_PATH}`);

  let browser;
  let popupUrl;

  if (IS_FIREFOX) {
    const executablePath = findFirefoxExecutable();
    if (!executablePath) {
      throw new Error('Firefox executable not found. Install Firefox or set FIREFOX_PATH.');
    }
    browser = await puppeteer.launch({
      browser: 'firefox',
      headless: false,
      executablePath,
      enableExtensions: true,
      extraPrefsFirefox: {
        'extensions.webextensions.uuids': JSON.stringify({
          [FIREFOX_EXTENSION_ID]: FIREFOX_TEST_UUID
        })
      }
    });
    await browser.installExtension(EXTENSION_PATH);
    popupUrl = `moz-extension://${FIREFOX_TEST_UUID}/popup/popup.html`;
  } else {
    browser = await puppeteer.launch({
      headless: false, // Chrome extensions are only fully supported when headless is false
      args: [
        `--disable-extensions-except=${EXTENSION_PATH}`,
        `--load-extension=${EXTENSION_PATH}`,
        '--no-sandbox',
        '--disable-setuid-sandbox'
      ]
    });
    const swTarget = await browser.waitForTarget((t) => t.type() === 'service_worker', { timeout: 10000 });
    const extensionId = new URL(swTarget.url()).hostname;
    popupUrl = `chrome-extension://${extensionId}/popup/popup.html`;
  }

  function skipTestCase(name, reason) {
    console.log(`  ⏭️  SKIPPED: ${name} (${reason})`);
    skipped++;
  }

  async function runTestCase(name, testFn) {
    if (TEST_FILTER && !name.toLowerCase().includes(TEST_FILTER)) {
      return;
    }
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    try {
      await testFn(page);
      console.log(`  ✅ PASSED: ${name}`);
      passed++;
    } catch (err) {
      console.error(`  ❌ FAILED: ${name}`);
      console.error(`     Error: ${err.message}\n`);
      failed++;
    } finally {
      await page.close().catch(() => {});
    }
  }

  try {
    // ==========================================
    // 1. USER PROFILES: SFW vs NSFW
    // ==========================================
    console.log('\n🧪 Suite 1: User Profiles (Positive & Negative)');
    
    await runTestCase('NEGATIVE: Allows clean SFW user profile (u/HurrySea3895)', async (p) => {
      await p.goto('https://www.reddit.com/user/HurrySea3895/', { waitUntil: 'networkidle2', timeout: 20000 });
      await new Promise((r) => setTimeout(r, 1500));
      const overlay = await p.$('#rnb-nsfw-block-overlay');
      assert.strictEqual(overlay, null, 'Overlay should NOT be present on SFW user profile');
    });

    await runTestCase('POSITIVE: Blocks verified 18+ adult user profile (u/Lehm1234)', async (p) => {
      await p.goto('https://www.reddit.com/user/Lehm1234/', { waitUntil: 'networkidle2', timeout: 20000 });
      await p.waitForSelector('#rnb-nsfw-block-overlay', { timeout: 8000 });
      const isBlockedClass = await p.evaluate(() => document.documentElement.classList.contains('rnb-blocked'));
      assert.strictEqual(isBlockedClass, true, 'html.rnb-blocked must be applied on 18+ user profile');
    });

    // ==========================================
    // 2. INDIVIDUAL POSTS: SFW vs NSFW
    // ==========================================
    console.log('\n🧪 Suite 2: Individual Posts in SFW Subreddits (Positive & Negative)');

    await runTestCase('NEGATIVE: Allows clean SFW post in r/programming', async (p) => {
      await p.goto('https://www.reddit.com/r/programming/', { waitUntil: 'networkidle2', timeout: 20000 });
      // Get first post link
      const firstPostLink = await p.$eval('a[href*="/comments/"]', (el) => el.href).catch(() => null);
      if (firstPostLink) {
        await p.goto(firstPostLink, { waitUntil: 'networkidle2', timeout: 20000 });
        await new Promise((r) => setTimeout(r, 1500));
        const overlay = await p.$('#rnb-nsfw-block-overlay');
        assert.strictEqual(overlay, null, 'Overlay should NOT be present on clean SFW post');
      }
    });

    await runTestCase('POSITIVE: Blocks individual NSFW post in safe sub (r/PublicFreakout/comments/fors3n/nsfw/)', async (p) => {
      await p.goto('https://www.reddit.com/r/PublicFreakout/comments/fors3n/nsfw/', { waitUntil: 'networkidle2', timeout: 20000 });
      await p.waitForSelector('#rnb-nsfw-block-overlay', { timeout: 8000 });
      const isBlockedClass = await p.evaluate(() => document.documentElement.classList.contains('rnb-blocked'));
      assert.strictEqual(isBlockedClass, true, 'html.rnb-blocked must be applied on NSFW post');
    });

    // ==========================================
    // 3. SUBREDDITS (Modern Reddit): SFW vs NSFW
    // ==========================================
    console.log('\n🧪 Suite 3: Modern Subreddits (Positive & Negative)');

    await runTestCase('NEGATIVE: Allows clean SFW subreddit (r/programming)', async (p) => {
      await p.goto('https://www.reddit.com/r/programming/', { waitUntil: 'networkidle2', timeout: 20000 });
      await new Promise((r) => setTimeout(r, 1500));
      const overlay = await p.$('#rnb-nsfw-block-overlay');
      assert.strictEqual(overlay, null, 'Overlay should NOT be present on r/programming');
    });

    await runTestCase('POSITIVE: Blocks 18+ subreddit (r/HeatAddiction), clears overlay on SPA /search/, and never leaks reason', async (p) => {
      // 1. Verify 18+ subreddit is blocked with its own reason
      await p.goto('https://www.reddit.com/r/HeatAddiction/', { waitUntil: 'networkidle2', timeout: 20000 });
      const initialHandle = await p.waitForSelector('#rnb-nsfw-block-overlay .rnb-reason-desc', { timeout: 8000 });
      const isBlockedClass = await p.evaluate(() => document.documentElement.classList.contains('rnb-blocked'));
      assert.strictEqual(isBlockedClass, true, 'html.rnb-blocked must be applied on 18+ subreddit');
      const initialReason = await p.evaluate((el) => el.textContent || '', initialHandle);
      assert.ok(initialReason.toLowerCase().includes('heataddiction'), `Expected initial reason to mention heataddiction, got "${initialReason}"`);

      // 2. Simulate SPA navigation to /search/ while stale NSFW meta/app attributes remain in DOM
      await p.evaluate(() => {
        const meta = document.createElement('meta');
        meta.setAttribute('name', 'is-nsfw');
        meta.setAttribute('content', 'true');
        meta.setAttribute('data-rnb-test', 'stale');
        document.head.appendChild(meta);
        const app = document.querySelector('shreddit-app');
        if (app) app.setAttribute('is-nsfw', 'true');
        history.pushState({}, '', '/search/?q=programming');
      });
      await new Promise((r) => setTimeout(r, 1500));

      const overlayOnSearch = await p.$('#rnb-nsfw-block-overlay');
      assert.strictEqual(overlayOnSearch, null, 'Overlay must be removed on /search/ even with stale NSFW attributes');

      // 3. Navigate to a real SFW subreddit and post with an unrelated sidebar NSFW post; verify it stays unblocked for 5s
      await p.goto('https://www.reddit.com/r/programming/', { waitUntil: 'networkidle2', timeout: 20000 });
      await new Promise((r) => setTimeout(r, 1000));
      const overlayOnSfw = await p.$('#rnb-nsfw-block-overlay');
      assert.strictEqual(overlayOnSfw, null, 'Overlay must NOT reappear on SFW subreddit after visiting NSFW sub');

      const firstPostLink = await p.$eval('a[href*="/comments/"]', (el) => el.href).catch(() => null);
      if (firstPostLink) {
        await p.goto(firstPostLink, { waitUntil: 'networkidle2', timeout: 20000 });
        await p.evaluate(() => {
          const sidebarNsfw = document.createElement('shreddit-post');
          sidebarNsfw.id = 't3_othernsfw';
          sidebarNsfw.setAttribute('nsfw', '');
          document.body.appendChild(sidebarNsfw);
        });
        await new Promise((r) => setTimeout(r, 5000));
        const overlayOnSfwPost = await p.$('#rnb-nsfw-block-overlay');
        assert.strictEqual(overlayOnSfwPost, null, 'SFW post must NOT be blocked by unrelated NSFW post in DOM');
      }

      // 4. Open a real NSFW post and verify its reason never leaks heataddiction
      await p.goto('https://www.reddit.com/r/PublicFreakout/comments/fors3n/nsfw/', { waitUntil: 'networkidle2', timeout: 20000 });
      const newHandle = await p.waitForSelector('#rnb-nsfw-block-overlay .rnb-reason-desc', { timeout: 8000 });
      const newReason = await p.evaluate((el) => el.textContent || '', newHandle);
      assert.ok(!newReason.toLowerCase().includes('heataddiction'), `Stale reason leaked onto new page: "${newReason}"`);
    });

    // ==========================================
    // 4. SEARCH & FEED FILTERING: Standard vs Strict
    // ==========================================
    console.log('\n🧪 Suite 4: Search & Feed Filtering (Strict Mode)');

    if (IS_FIREFOX) {
      skipTestCase(
        'POSITIVE: Hides NSFW cards in search results when Strict Mode is enabled',
        'Firefox WebDriver BiDi disallows navigating to moz-extension:// URLs'
      );
    } else {
      await runTestCase('POSITIVE: Hides NSFW cards in search results when Strict Mode is enabled', async (p) => {
        // Enable Strict Mode from extension popup context
        const popupPage = await browser.newPage();
        try {
          await popupPage.goto(popupUrl, { waitUntil: 'networkidle2', timeout: 10000 });
          await popupPage.evaluate(() => chrome.storage.local.set({ strictMode: true }));
        } finally {
          await popupPage.close().catch(() => {});
        }

        await p.goto('https://www.reddit.com/search/?q=nsfw', { waitUntil: 'networkidle2', timeout: 20000 });
        await new Promise((r) => setTimeout(r, 2000));

        const visibleNsfwTags = await p.$$eval('shreddit-content-tags[nsfw]', (els) => {
          return els.filter(el => {
            const card = el.closest('shreddit-post, article, div[data-testid="post-container"], [data-testid="search-post-unit"]');
            return card && !card.classList.contains('rnb-hidden-post') && getComputedStyle(card).display !== 'none';
          }).length;
        });

        assert.strictEqual(visibleNsfwTags, 0, 'No unhidden NSFW cards should remain visible in Strict Mode');
      });
    }

    // ==========================================
    // 5. PASSWORD LOCK & UNLOCK COOLDOWN (Popup)
    // ==========================================
    console.log('\n🧪 Suite 5: Password Lock & Unlock Cooldown (Popup)');

    if (IS_FIREFOX) {
      skipTestCase(
        'POSITIVE: Locks settings, rejects wrong password, persists 5-min cooldown, cancels, and unlocks when ready',
        'Firefox WebDriver BiDi disallows navigating to moz-extension:// URLs'
      );
    } else {
      await runTestCase('POSITIVE: Locks settings, rejects wrong password, persists 5-min cooldown, cancels, and unlocks when ready', async (p) => {
        await p.goto(popupUrl, { waitUntil: 'networkidle2', timeout: 10000 });

        // Ensure clean unlocked Pro state
        await p.evaluate(() => chrome.storage.local.set({
          isPro: true,
          lockEnabled: false,
          lockPasswordHash: null,
          lockPasswordSalt: null,
          lockCooldownMinutes: 5,
          lockUnlockRequestedAt: null,
          lockUnlockReadyAt: null
        }));
        await p.reload({ waitUntil: 'networkidle2', timeout: 10000 });

        // 1. Set password and lock blocker (default 5 min cooldown)
        await p.waitForSelector('#lock-setup:not(.hidden)', { timeout: 5000 });
        await p.type('#lock-password-input', 'secret123');
        await p.type('#lock-password-confirm', 'secret123');
        await p.select('#lock-cooldown-select', '5');
        await p.click('#enable-lock-btn');

        await p.waitForSelector('#lock-active:not(.hidden)', { timeout: 5000 });

        // Verify controls are disabled while locked (adding to custom blocklist remains allowed)
        const disabledState = await p.evaluate(() => ({
          toggleEnabled: document.getElementById('toggle-enabled').disabled,
          toggleStrict: document.getElementById('toggle-strict').disabled,
          subredditInput: document.getElementById('subreddit-input').disabled,
          addBtn: document.getElementById('add-btn').disabled,
          resetStats: document.getElementById('reset-stats-btn').disabled
        }));
        assert.strictEqual(disabledState.toggleEnabled, true, 'Master toggle must be disabled when locked');
        assert.strictEqual(disabledState.toggleStrict, true, 'Strict mode toggle must be disabled when locked');
        assert.strictEqual(disabledState.subredditInput, false, 'Subreddit input must stay enabled for adding when locked');
        assert.strictEqual(disabledState.addBtn, false, 'Add button must stay enabled when locked');
        assert.strictEqual(disabledState.resetStats, true, 'Reset stats button must be disabled when locked');

        // Verify adding a subreddit works while locked, but removal stays disabled
        await p.type('#subreddit-input', 'lockedtest');
        await p.click('#add-btn');
        await p.waitForFunction(
          () => Array.from(document.querySelectorAll('#sub-tags .tag')).some((t) => t.textContent.includes('r/lockedtest')),
          { timeout: 5000 }
        );
        const removeDisabled = await p.evaluate(() => {
          const tag = Array.from(document.querySelectorAll('#sub-tags .tag')).find((t) => t.textContent.includes('r/lockedtest'));
          const rm = tag ? tag.querySelector('.remove-btn') : null;
          return Boolean(rm && rm.classList.contains('disabled'));
        });
        assert.strictEqual(removeDisabled, true, 'Remove button on custom blocklist tags must remain disabled when locked');

        // Verify the blocking overlay does NOT show the removed Password Lock notice while locked
        const lockCheckPage = await browser.newPage();
        try {
          await lockCheckPage.goto('https://www.reddit.com/r/PublicFreakout/comments/fors3n/nsfw/', { waitUntil: 'networkidle2', timeout: 20000 });
          await lockCheckPage.waitForSelector('#rnb-nsfw-block-overlay', { timeout: 8000 });
          const lockNotice = await lockCheckPage.$('#rnb-nsfw-block-overlay .rnb-lock-notice');
          assert.strictEqual(lockNotice, null, 'Blocking overlay must NOT render .rnb-lock-notice when locked');
        } finally {
          await lockCheckPage.close().catch(() => {});
        }

        // 2. Reject wrong password
        await p.type('#unlock-password-input', 'wrongpass');
        await p.click('#unlock-lock-btn');
        await p.waitForFunction(
          () => {
            const fb = document.getElementById('lock-feedback');
            return fb && !fb.classList.contains('hidden') && fb.textContent.trim().length > 0;
          },
          { timeout: 5000 }
        );
        const stillLockedAfterWrong = await p.$eval('#lock-active', (el) => !el.classList.contains('hidden'));
        assert.strictEqual(stillLockedAfterWrong, true, 'Wrong password must keep blocker locked');

        // 3. Correct password starts 5-minute cooldown timer
        await p.$eval('#unlock-password-input', (el) => { el.value = ''; });
        await p.type('#unlock-password-input', 'secret123');
        await p.click('#unlock-lock-btn');
        await p.waitForSelector('#unlock-pending-panel:not(.hidden)', { timeout: 5000 });

        const countdownText = await p.$eval('#cooldown-countdown', (el) => el.textContent.trim());
        assert.match(countdownText, /^0[45]:\d{2}$/, `Expected ~05:00 countdown, got "${countdownText}"`);

        // 4. Cooldown persists across popup reload
        await p.reload({ waitUntil: 'networkidle2', timeout: 10000 });
        await p.waitForSelector('#unlock-pending-panel:not(.hidden)', { timeout: 5000 });

        // 5. Cancel unlock request returns to password prompt
        await p.click('#cancel-unlock-btn');
        await p.waitForSelector('#unlock-request-panel:not(.hidden)', { timeout: 5000 });

        // 6. Elapsed cooldown shows Confirm Unlock and actually unlocks
        await p.evaluate(() => chrome.storage.local.set({
          lockUnlockRequestedAt: Date.now() - 310000,
          lockUnlockReadyAt: Date.now() - 1000
        }));
        await p.reload({ waitUntil: 'networkidle2', timeout: 10000 });
        await p.waitForSelector('#unlock-ready-panel:not(.hidden)', { timeout: 5000 });
        await p.click('#confirm-unlock-btn');
        await p.waitForSelector('#lock-setup:not(.hidden)', { timeout: 5000 });

        const masterEnabledAfterUnlock = await p.evaluate(() => !document.getElementById('toggle-enabled').disabled);
        assert.strictEqual(masterEnabledAfterUnlock, true, 'Master toggle must be re-enabled after unlock');
      });
    }

    // ==========================================
    // 6. REVIEW / RATING PROMPT (Popup)
    // ==========================================
    console.log('\n🧪 Suite 6: Review / Rating Prompt (Popup)');

    if (IS_FIREFOX) {
      skipTestCase(
        'POSITIVE: Shows thumbs up/down prompt at 5 blocks, hides on dismiss, and stays dismissed',
        'Firefox WebDriver BiDi disallows navigating to moz-extension:// URLs'
      );
    } else {
      await runTestCase('POSITIVE: Shows thumbs up/down prompt at 5 blocks, hides on dismiss, and stays dismissed', async (p) => {
        await p.goto(popupUrl, { waitUntil: 'networkidle2', timeout: 10000 });

        // Hidden below threshold (4 blocks)
        await p.evaluate(() => chrome.storage.local.set({ blockedCount: 4, ratingDismissed: false }));
        await p.reload({ waitUntil: 'networkidle2', timeout: 10000 });
        const hiddenAtFour = await p.$eval('#rating-bar', (el) => el.classList.contains('hidden'));
        assert.strictEqual(hiddenAtFour, true, 'Rating bar must be hidden when blockedCount < 5');

        // Visible at threshold (5 blocks)
        await p.evaluate(() => chrome.storage.local.set({ blockedCount: 5, ratingDismissed: false }));
        await p.waitForSelector('#rating-bar:not(.hidden)', { timeout: 5000 });
        const hasButtons = await p.evaluate(() => Boolean(
          document.getElementById('rate-up-btn') &&
          document.getElementById('rate-down-btn') &&
          document.getElementById('rate-dismiss-btn')
        ));
        assert.strictEqual(hasButtons, true, 'Thumbs up, thumbs down, and dismiss buttons must be present');

        // Dismiss persists even when blockedCount increases
        await p.click('#rate-dismiss-btn');
        await p.waitForSelector('#rating-bar.hidden', { timeout: 5000 });

        await p.evaluate(() => chrome.storage.local.set({ blockedCount: 10 }));
        await p.reload({ waitUntil: 'networkidle2', timeout: 10000 });
        const staysHiddenAfterDismiss = await p.$eval('#rating-bar', (el) => el.classList.contains('hidden'));
        assert.strictEqual(staysHiddenAfterDismiss, true, 'Rating bar must stay hidden after dismissal');
      });
    }

  } finally {
    await browser.close();
  }

  console.log('\n========================================');
  const skippedSuffix = skipped > 0 ? `, ${skipped} Skipped` : '';
  console.log(`📊 Browser E2E Results (${IS_FIREFOX ? 'Firefox' : 'Chrome'}): ${passed} Passed, ${failed} Failed${skippedSuffix}`);
  console.log('========================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runBrowserTests().catch((err) => {
  console.error('Fatal Test Runner Error:', err);
  process.exit(1);
});
