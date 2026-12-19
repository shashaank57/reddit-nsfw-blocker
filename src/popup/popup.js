document.addEventListener('DOMContentLoaded', () => {
  const toggleEnabled = document.getElementById('toggle-enabled');
  const toggleStrict = document.getElementById('toggle-strict');
  const statusDesc = document.getElementById('status-desc');
  const subredditInput = document.getElementById('subreddit-input');
  const addBtn = document.getElementById('add-btn');
  const subTagsContainer = document.getElementById('sub-tags');
  const profileInput = document.getElementById('profile-input');
  const addProfileBtn = document.getElementById('add-profile-btn');
  const profileTagsContainer = document.getElementById('profile-tags');
  const blockCountEl = document.getElementById('block-count');
  const resetStatsBtn = document.getElementById('reset-stats-btn');
  const ratingBar = document.getElementById('rating-bar');
  const rateUpBtn = document.getElementById('rate-up-btn');
  const rateDownBtn = document.getElementById('rate-down-btn');
  const rateDismissBtn = document.getElementById('rate-dismiss-btn');

  const versionBadge = document.querySelector('.version-badge');
  if (versionBadge && chrome.runtime && typeof chrome.runtime.getManifest === 'function') {
    versionBadge.textContent = `v${chrome.runtime.getManifest().version}`;
  }

  // Pro & Password Lock elements
  const proBadge = document.getElementById('pro-badge');
  const lockStatusDesc = document.getElementById('lock-status-desc');
  const proUpsell = document.getElementById('pro-upsell');
  const unlockProBtn = document.getElementById('unlock-pro-btn');
  const lockSetup = document.getElementById('lock-setup');
  const lockPasswordInput = document.getElementById('lock-password-input');
  const lockPasswordConfirm = document.getElementById('lock-password-confirm');
  const lockCooldownSelect = document.getElementById('lock-cooldown-select');
  const enableLockBtn = document.getElementById('enable-lock-btn');
  const disableProBtn = document.getElementById('disable-pro-btn');
  const lockActive = document.getElementById('lock-active');
  const unlockRequestPanel = document.getElementById('unlock-request-panel');
  const unlockPasswordInput = document.getElementById('unlock-password-input');
  const unlockLockBtn = document.getElementById('unlock-lock-btn');
  const unlockDelayHint = document.getElementById('unlock-delay-hint');
  const unlockPendingPanel = document.getElementById('unlock-pending-panel');
  const cooldownCountdown = document.getElementById('cooldown-countdown');
  const cancelUnlockBtn = document.getElementById('cancel-unlock-btn');
  const unlockReadyPanel = document.getElementById('unlock-ready-panel');
  const confirmUnlockBtn = document.getElementById('confirm-unlock-btn');
  const cancelUnlockReadyBtn = document.getElementById('cancel-unlock-ready-btn');
  const lockFeedback = document.getElementById('lock-feedback');

  let blockedSubreddits = [];
  let whitelistedProfiles = [];
  let savedStrictMode = false;
  let isEnabled = true;
  let isPro = true;
  let lockEnabled = false;
  let lockPasswordHash = null;
  let lockPasswordSalt = null;
  let lockCooldownMinutes = 5;
  let lockUnlockRequestedAt = null;
  let lockUnlockReadyAt = null;
  let cooldownInterval = null;
  let blockedCount = 0;
  let ratingDismissed = false;

  const RATING_THRESHOLD = 5;
  const FIREFOX_REVIEW_URL = 'https://addons.mozilla.org/firefox/addon/reddit-nsfw-adult-blocker/reviews/';
  const FALLBACK_REVIEW_URL = 'https://github.com/shashaank57/reddit-nsfw-blocker';
  const FEEDBACK_FORM_URL = 'https://forms.gle/i22AGCbZydYm2rZB7';

  function updateRatingBar() {
    if (!ratingBar) return;
    const shouldShow = blockedCount >= RATING_THRESHOLD && !ratingDismissed;
    ratingBar.classList.toggle('hidden', !shouldShow);
  }

  function dismissRatingBar() {
    ratingDismissed = true;
    updateRatingBar();
    chrome.storage.local.set({ ratingDismissed: true });
  }

  function isLockActive() {
    return Boolean(isPro && lockEnabled);
  }

  function normalizeProfile(raw) {
    if (window.RNBAuth && typeof window.RNBAuth.normalizeProfileName === 'function') {
      return window.RNBAuth.normalizeProfileName(raw);
    }
    return (raw || '')
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\/(www\.|old\.|new\.)?reddit\.com\//i, '')
      .replace(/^\/?(user|u)\//i, '')
      .replace(/[/?#].*$/, '')
      .trim();
  }

  function showLockFeedback(message, isSuccess = false) {
    if (!message) {
      lockFeedback.textContent = '';
      lockFeedback.classList.add('hidden');
      lockFeedback.classList.remove('success');
      return;
    }
    lockFeedback.textContent = message;
    lockFeedback.classList.remove('hidden');
    lockFeedback.classList.toggle('success', isSuccess);
  }

  function formatCooldownLabel(mins) {
    if (!mins || mins <= 0) return 'Unlocks immediately with password.';
    if (mins >= 60 && mins % 60 === 0) {
      const h = mins / 60;
      return `Entering password starts a ${h}-hour waiting period.`;
    }
    return `Entering password starts a ${mins}-minute waiting period.`;
  }

  function stopCooldownTicker() {
    if (cooldownInterval) {
      clearInterval(cooldownInterval);
      cooldownInterval = null;
    }
  }

  function getCooldownState() {
    if (window.RNBAuth && typeof window.RNBAuth.getUnlockCooldownState === 'function') {
      return window.RNBAuth.getUnlockCooldownState(Date.now(), lockUnlockReadyAt);
    }
    if (!lockUnlockReadyAt) return 'idle';
    return Date.now() >= lockUnlockReadyAt ? 'ready' : 'pending';
  }

  function formatRemaining(ms) {
    if (window.RNBAuth && typeof window.RNBAuth.formatRemainingMs === 'function') {
      return window.RNBAuth.formatRemainingMs(ms);
    }
    const s = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(s / 60);
    return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  function updateCooldownUI() {
    const locked = isLockActive();
    if (!locked) {
      stopCooldownTicker();
      return;
    }

    const state = getCooldownState();
    unlockRequestPanel.classList.toggle('hidden', state !== 'idle');
    unlockPendingPanel.classList.toggle('hidden', state !== 'pending');
    unlockReadyPanel.classList.toggle('hidden', state !== 'ready');
    unlockDelayHint.textContent = formatCooldownLabel(lockCooldownMinutes);

    if (state === 'pending') {
      cooldownCountdown.textContent = formatRemaining(lockUnlockReadyAt - Date.now());
      if (!cooldownInterval) {
        cooldownInterval = setInterval(() => {
          const remaining = lockUnlockReadyAt - Date.now();
          if (remaining <= 0) {
            stopCooldownTicker();
            updateCooldownUI();
          } else {
            cooldownCountdown.textContent = formatRemaining(remaining);
          }
        }, 1000);
      }
    } else {
      stopCooldownTicker();
    }
  }

  function applyLockUI() {
    const locked = isLockActive();

    toggleEnabled.disabled = locked;
    toggleStrict.disabled = locked || !isEnabled;
    toggleEnabled.checked = isEnabled;
    toggleStrict.checked = isEnabled ? savedStrictMode : false;

    subredditInput.disabled = locked;
    addBtn.disabled = locked;
    profileInput.disabled = locked;
    addProfileBtn.disabled = locked;
    resetStatsBtn.disabled = locked;

    // Pro section state
    proUpsell.classList.toggle('hidden', isPro);
    lockSetup.classList.toggle('hidden', !isPro || locked);
    lockActive.classList.toggle('hidden', !locked);
    if (lockCooldownSelect) {
      lockCooldownSelect.value = String(lockCooldownMinutes);
    }

    if (locked) {
      proBadge.textContent = 'LOCKED';
      proBadge.classList.add('locked');
      lockStatusDesc.textContent = 'Enter your password to change protection or unblock profiles';
    } else if (isPro) {
      proBadge.textContent = 'PRO';
      proBadge.classList.remove('locked');
      lockStatusDesc.textContent = 'Set a password to prevent disabling or unblocking';
    } else {
      proBadge.textContent = 'PRO';
      proBadge.classList.remove('locked');
      lockStatusDesc.textContent = 'Prevent disabling protection or unblocking profiles';
    }

    updateCooldownUI();
    updateStatusText(isEnabled, locked);
    renderTags();
    renderProfileTags();
  }

  // Load stored settings
  chrome.storage.local.get(
    [
      'enabled',
      'strictMode',
      'blockedSubreddits',
      'whitelistedProfiles',
      'blockedCount',
      'isPro',
      'lockEnabled',
      'lockPasswordHash',
      'lockPasswordSalt',
      'lockCooldownMinutes',
      'lockUnlockRequestedAt',
      'lockUnlockReadyAt',
      'ratingDismissed'
    ],
    (data) => {
      isEnabled = data.enabled !== undefined ? data.enabled : true;
      savedStrictMode = data.strictMode !== undefined ? data.strictMode : false;
      blockedSubreddits = data.blockedSubreddits || [];
      whitelistedProfiles = data.whitelistedProfiles || [];
      isPro = data.isPro !== undefined ? Boolean(data.isPro) : true;
      lockEnabled = Boolean(data.lockEnabled);
      lockPasswordHash = data.lockPasswordHash || null;
      lockPasswordSalt = data.lockPasswordSalt || null;
      lockCooldownMinutes = data.lockCooldownMinutes !== undefined ? Number(data.lockCooldownMinutes) : 5;
      lockUnlockRequestedAt = data.lockUnlockRequestedAt || null;
      lockUnlockReadyAt = data.lockUnlockReadyAt || null;
      blockedCount = data.blockedCount || 0;
      ratingDismissed = Boolean(data.ratingDismissed);

      blockCountEl.textContent = blockedCount;
      updateRatingBar();
      applyLockUI();
    }
  );

  // Listen for storage changes in real time
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes.blockedCount) {
      blockedCount = changes.blockedCount.newValue || 0;
      blockCountEl.textContent = blockedCount;
      updateRatingBar();
    }
    if (changes.ratingDismissed) {
      ratingDismissed = Boolean(changes.ratingDismissed.newValue);
      updateRatingBar();
    }
    if (changes.whitelistedProfiles) {
      whitelistedProfiles = changes.whitelistedProfiles.newValue || [];
      renderProfileTags();
    }
    if (changes.blockedSubreddits) {
      blockedSubreddits = changes.blockedSubreddits.newValue || [];
      renderTags();
    }
  });

  // Toggle Master Enable
  toggleEnabled.addEventListener('change', () => {
    if (isLockActive()) {
      toggleEnabled.checked = isEnabled;
      showLockFeedback('Unlock with your password to change protection.');
      return;
    }
    isEnabled = toggleEnabled.checked;
    toggleStrict.disabled = !isEnabled;
    toggleStrict.checked = isEnabled ? savedStrictMode : false;
    chrome.storage.local.set({ enabled: isEnabled });
    updateStatusText(isEnabled, false);
  });

  // Toggle Strict Mode
  toggleStrict.addEventListener('change', () => {
    if (isLockActive()) {
      toggleStrict.checked = savedStrictMode;
      showLockFeedback('Unlock with your password to change strict mode.');
      return;
    }
    savedStrictMode = toggleStrict.checked;
    chrome.storage.local.set({ strictMode: savedStrictMode });
  });

  // Add Subreddit to Blocklist
  addBtn.addEventListener('click', addSubreddit);
  subredditInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') addSubreddit();
  });

  function addSubreddit() {
    if (isLockActive()) {
      showLockFeedback('Unlock with your password to modify the blocklist.');
      return;
    }
    let value = subredditInput.value.trim().toLowerCase();
    if (!value) return;

    value = value.replace(/^(\/)?(r|u|user)\//, '');
    if (value && !blockedSubreddits.includes(value)) {
      blockedSubreddits.push(value);
      whitelistedProfiles = whitelistedProfiles.filter((u) => u.toLowerCase() !== value);
      chrome.storage.local.set({ blockedSubreddits, whitelistedProfiles }, () => {
        subredditInput.value = '';
        renderTags();
        renderProfileTags();
      });
    }
  }

  // Render Subreddit Blocklist Tags
  function renderTags() {
    subTagsContainer.innerHTML = '';
    if (blockedSubreddits.length === 0) {
      const empty = document.createElement('span');
      empty.style.fontSize = '11px';
      empty.style.color = '#8b949e';
      empty.textContent = 'No custom subreddits added';
      subTagsContainer.appendChild(empty);
      return;
    }

    const locked = isLockActive();
    blockedSubreddits.forEach((sub, index) => {
      const tag = document.createElement('div');
      tag.className = 'tag';

      const textSpan = document.createElement('span');
      textSpan.textContent = `r/${sub}`;
      tag.appendChild(textSpan);

      const removeBtn = document.createElement('span');
      removeBtn.className = locked ? 'remove-btn disabled' : 'remove-btn';
      removeBtn.setAttribute('data-index', index);
      removeBtn.textContent = ' ×';
      if (!locked) {
        removeBtn.addEventListener('click', () => {
          blockedSubreddits.splice(index, 1);
          chrome.storage.local.set({ blockedSubreddits }, renderTags);
        });
      }
      tag.appendChild(removeBtn);

      subTagsContainer.appendChild(tag);
    });
  }

  // Add Profile to Whitelist (False Flag Unblock)
  addProfileBtn.addEventListener('click', addProfile);
  profileInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') addProfile();
  });

  function addProfile() {
    if (isLockActive()) {
      showLockFeedback('Unlock with your password to allow profiles.');
      return;
    }
    const clean = normalizeProfile(profileInput.value);
    if (!clean) return;

    if (!whitelistedProfiles.some((u) => u.toLowerCase() === clean)) {
      whitelistedProfiles.push(clean);
      blockedSubreddits = blockedSubreddits.filter((s) => s.toLowerCase() !== clean);
      chrome.storage.local.set({ whitelistedProfiles, blockedSubreddits }, () => {
        profileInput.value = '';
        renderProfileTags();
        renderTags();
      });
    } else {
      profileInput.value = '';
    }
  }

  // Render Whitelisted Profile Tags
  function renderProfileTags() {
    profileTagsContainer.innerHTML = '';
    if (whitelistedProfiles.length === 0) {
      const empty = document.createElement('span');
      empty.style.fontSize = '11px';
      empty.style.color = '#8b949e';
      empty.textContent = 'No allowed profiles yet';
      profileTagsContainer.appendChild(empty);
      return;
    }

    const locked = isLockActive();
    whitelistedProfiles.forEach((user, index) => {
      const tag = document.createElement('div');
      tag.className = 'tag whitelist-tag';

      const textSpan = document.createElement('span');
      textSpan.textContent = `u/${user}`;
      tag.appendChild(textSpan);

      const removeBtn = document.createElement('span');
      removeBtn.className = locked ? 'remove-btn disabled' : 'remove-btn';
      removeBtn.textContent = ' ×';
      if (!locked) {
        removeBtn.addEventListener('click', () => {
          whitelistedProfiles.splice(index, 1);
          chrome.storage.local.set({ whitelistedProfiles }, renderProfileTags);
        });
      }
      tag.appendChild(removeBtn);

      profileTagsContainer.appendChild(tag);
    });
  }

  // Pro Entitlement (Free Beta — replace with license key/webhook check later)
  unlockProBtn.addEventListener('click', () => {
    isPro = true;
    chrome.storage.local.set({ isPro: true }, () => {
      showLockFeedback('Pro Free Beta enabled. Set a password below.', true);
      applyLockUI();
    });
  });

  disableProBtn.addEventListener('click', () => {
    isPro = false;
    lockEnabled = false;
    chrome.storage.local.set({ isPro: false, lockEnabled: false }, () => {
      showLockFeedback('');
      applyLockUI();
    });
  });

  // Enable Password Lock
  enableLockBtn.addEventListener('click', handleEnableLock);
  lockPasswordConfirm.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') handleEnableLock();
  });

  async function handleEnableLock() {
    const pw = lockPasswordInput.value;
    const confirm = lockPasswordConfirm.value;

    if (!pw || pw.length < 4) {
      showLockFeedback('Password must be at least 4 characters.');
      return;
    }
    if (pw !== confirm) {
      showLockFeedback('Passwords do not match.');
      return;
    }

    try {
      enableLockBtn.disabled = true;
      const { hash, salt } = await window.RNBAuth.hashPassword(pw);
      const selectedMinutes = lockCooldownSelect ? Number(lockCooldownSelect.value) : 5;
      lockPasswordHash = hash;
      lockPasswordSalt = salt;
      lockCooldownMinutes = Number.isFinite(selectedMinutes) && selectedMinutes >= 0 ? selectedMinutes : 5;
      lockUnlockRequestedAt = null;
      lockUnlockReadyAt = null;
      lockEnabled = true;

      // Force protection on while locked
      isEnabled = true;
      chrome.storage.local.set(
        {
          enabled: true,
          lockEnabled: true,
          lockPasswordHash: hash,
          lockPasswordSalt: salt,
          lockCooldownMinutes,
          lockUnlockRequestedAt: null,
          lockUnlockReadyAt: null
        },
        () => {
          lockPasswordInput.value = '';
          lockPasswordConfirm.value = '';
          enableLockBtn.disabled = false;
          showLockFeedback('Password lock enabled.', true);
          applyLockUI();
        }
      );
    } catch (err) {
      enableLockBtn.disabled = false;
      showLockFeedback(`Could not set password: ${err.message}`);
    }
  }

  // Unlock Password Lock (starts waiting period if configured)
  unlockLockBtn.addEventListener('click', handleUnlock);
  unlockPasswordInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') handleUnlock();
  });

  async function handleUnlock() {
    const pw = unlockPasswordInput.value;
    if (!pw) {
      showLockFeedback('Please enter your password.');
      return;
    }

    try {
      unlockLockBtn.disabled = true;
      const ok = await window.RNBAuth.verifyPassword(pw, lockPasswordHash, lockPasswordSalt);
      unlockLockBtn.disabled = false;

      if (!ok) {
        showLockFeedback('Incorrect password.');
        return;
      }

      unlockPasswordInput.value = '';

      if (lockCooldownMinutes > 0) {
        const now = Date.now();
        lockUnlockRequestedAt = now;
        lockUnlockReadyAt = now + lockCooldownMinutes * 60 * 1000;
        chrome.storage.local.set(
          {
            lockUnlockRequestedAt,
            lockUnlockReadyAt
          },
          () => {
            showLockFeedback('Unlock waiting period started. Stay strong!', true);
            updateCooldownUI();
          }
        );
        return;
      }

      completeUnlock();
    } catch (err) {
      unlockLockBtn.disabled = false;
      showLockFeedback(`Verification error: ${err.message}`);
    }
  }

  function completeUnlock() {
    stopCooldownTicker();
    lockEnabled = false;
    lockUnlockRequestedAt = null;
    lockUnlockReadyAt = null;
    chrome.storage.local.set(
      {
        lockEnabled: false,
        lockUnlockRequestedAt: null,
        lockUnlockReadyAt: null
      },
      () => {
        showLockFeedback('Unlocked. You can now change settings.', true);
        applyLockUI();
      }
    );
  }

  function cancelUnlockRequest() {
    stopCooldownTicker();
    lockUnlockRequestedAt = null;
    lockUnlockReadyAt = null;
    chrome.storage.local.set(
      {
        lockUnlockRequestedAt: null,
        lockUnlockReadyAt: null
      },
      () => {
        showLockFeedback('Unlock request cancelled. Blocker stays locked.', true);
        updateCooldownUI();
      }
    );
  }

  cancelUnlockBtn.addEventListener('click', cancelUnlockRequest);
  cancelUnlockReadyBtn.addEventListener('click', cancelUnlockRequest);
  confirmUnlockBtn.addEventListener('click', () => {
    if (getCooldownState() !== 'ready') {
      showLockFeedback('Waiting period has not finished yet.');
      updateCooldownUI();
      return;
    }
    completeUnlock();
  });

  function updateStatusText(enabled, locked) {
    if (locked) {
      statusDesc.textContent = 'Protection is locked active';
      statusDesc.style.color = '#ff7b72';
      return;
    }
    statusDesc.textContent = enabled ? 'Protection is active' : 'Protection is paused';
    statusDesc.style.color = enabled ? '#3fb950' : '#8b949e';
  }

  // Reset Block Count
  resetStatsBtn.addEventListener('click', () => {
    if (isLockActive()) {
      showLockFeedback('Unlock with your password to reset stats.');
      return;
    }
    chrome.storage.local.set({ blockedCount: 0 }, () => {
      blockCountEl.textContent = '0';
    });
  });

  // Quick thumbs up / down smart routing (zero telemetry)
  if (rateUpBtn) {
    rateUpBtn.addEventListener('click', () => {
      dismissRatingBar();
      const isFirefox = navigator.userAgent.toLowerCase().includes('firefox');
      const url = isFirefox ? FIREFOX_REVIEW_URL : FALLBACK_REVIEW_URL;
      chrome.tabs.create({ url });
    });
  }
  if (rateDownBtn) {
    rateDownBtn.addEventListener('click', () => {
      dismissRatingBar();
      chrome.tabs.create({ url: FEEDBACK_FORM_URL });
    });
  }
  if (rateDismissBtn) {
    rateDismissBtn.addEventListener('click', dismissRatingBar);
  }

  // Intercept all external link clicks to reliably open in new browser tabs
  document.body.addEventListener('click', (e) => {
    const link = e.target.closest('a[href^="http"]');
    if (link) {
      e.preventDefault();
      const url = link.getAttribute('href');
      if (url) {
        chrome.tabs.create({ url });
      }
    }
  });
});
