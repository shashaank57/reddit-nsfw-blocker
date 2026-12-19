const puppeteer = require('puppeteer');
const path = require('path');
const assert = require('assert');

console.log('🚀 Starting Real Browser E2E Extension Test Suite...\n');

const EXTENSION_PATH = path.resolve(__dirname, '../src');

async function runBrowserTests() {
  let passed = 0;
  let failed = 0;

  console.log(`📦 Loading Extension from: ${EXTENSION_PATH}`);

  const browser = await puppeteer.launch({
    headless: false, // Chrome extensions are only fully supported when headless is false
    args: [
      `--disable-extensions-except=${EXTENSION_PATH}`,
      `--load-extension=${EXTENSION_PATH}`,
      '--no-sandbox',
      '--disable-setuid-sandbox'
    ]
  });

  async function runTestCase(name, testFn) {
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

    await runTestCase('POSITIVE: Blocks dedicated 18+ subreddit (r/HeatAddiction)', async (p) => {
      await p.goto('https://www.reddit.com/r/HeatAddiction/', { waitUntil: 'networkidle2', timeout: 20000 });
      await p.waitForSelector('#rnb-nsfw-block-overlay', { timeout: 8000 });
      const isBlockedClass = await p.evaluate(() => document.documentElement.classList.contains('rnb-blocked'));
      assert.strictEqual(isBlockedClass, true, 'html.rnb-blocked must be applied on 18+ subreddit');
    });

    // ==========================================
    // 4. SEARCH & FEED FILTERING: Standard vs Strict
    // ==========================================
    console.log('\n🧪 Suite 4: Search & Feed Filtering (Strict Mode)');

    await runTestCase('POSITIVE: Hides NSFW cards in search results when Strict Mode is enabled', async (p) => {
      await p.goto('https://www.reddit.com/search/?q=nsfw', { waitUntil: 'networkidle2', timeout: 20000 });
      
      // Enable Strict Mode
      await p.evaluate(() => {
        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
          chrome.storage.local.set({ strictMode: true });
        }
      });
      await new Promise((r) => setTimeout(r, 2000));

      const visibleNsfwTags = await p.$$eval('shreddit-content-tags[nsfw]', (els) => {
        return els.filter(el => {
          const card = el.closest('shreddit-post, article, div[data-testid="post-container"], [data-testid="search-post-unit"]');
          return card && !card.classList.contains('rnb-hidden-post') && getComputedStyle(card).display !== 'none';
        }).length;
      });

      assert.strictEqual(visibleNsfwTags, 0, 'No unhidden NSFW cards should remain visible in Strict Mode');
    });

    // ==========================================
    // 5. PASSWORD LOCK & UNLOCK COOLDOWN (Popup)
    // ==========================================
    console.log('\n🧪 Suite 5: Password Lock & Unlock Cooldown (Popup)');

    const swTarget = await browser.waitForTarget((t) => t.type() === 'service_worker', { timeout: 10000 });
    const extensionId = new URL(swTarget.url()).hostname;
    const popupUrl = `chrome-extension://${extensionId}/popup/popup.html`;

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

      // Verify controls are disabled while locked
      const disabledState = await p.evaluate(() => ({
        toggleEnabled: document.getElementById('toggle-enabled').disabled,
        toggleStrict: document.getElementById('toggle-strict').disabled,
        subredditInput: document.getElementById('subreddit-input').disabled,
        resetStats: document.getElementById('reset-stats-btn').disabled
      }));
      assert.strictEqual(disabledState.toggleEnabled, true, 'Master toggle must be disabled when locked');
      assert.strictEqual(disabledState.toggleStrict, true, 'Strict mode toggle must be disabled when locked');
      assert.strictEqual(disabledState.subredditInput, true, 'Subreddit input must be disabled when locked');
      assert.strictEqual(disabledState.resetStats, true, 'Reset stats button must be disabled when locked');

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

    // ==========================================
    // 6. REVIEW / RATING PROMPT (Popup)
    // ==========================================
    console.log('\n🧪 Suite 6: Review / Rating Prompt (Popup)');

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

  } finally {
    await browser.close();
  }

  console.log('\n========================================');
  console.log(`📊 Browser E2E Results: ${passed} Passed, ${failed} Failed`);
  console.log('========================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runBrowserTests().catch((err) => {
  console.error('Fatal Test Runner Error:', err);
  process.exit(1);
});
