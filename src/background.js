// In-memory cache for subreddit NSFW status ({ [subName]: boolean })
const subCache = new Map();

// Initialize default settings on installation
chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get(
    [
      'enabled',
      'strictMode',
      'blockedSubreddits',
      'blockedCount',
      'isPro',
      'lockEnabled',
      'lockPasswordHash',
      'lockPasswordSalt',
      'lockCooldownMinutes',
      'lockUnlockRequestedAt',
      'lockUnlockReadyAt'
    ],
    (res) => {
      const defaults = {
        enabled: res.enabled !== undefined ? res.enabled : true,
        strictMode: res.strictMode !== undefined ? res.strictMode : false, // Blur/hide individual NSFW posts in feeds
        blockedSubreddits: res.blockedSubreddits || [], // User custom blocked subreddits
        blockedCount: res.blockedCount || 0,
        isPro: res.isPro !== undefined ? res.isPro : true,
        lockEnabled: res.lockEnabled !== undefined ? res.lockEnabled : false,
        lockPasswordHash: res.lockPasswordHash || null,
        lockPasswordSalt: res.lockPasswordSalt || null,
        lockCooldownMinutes: res.lockCooldownMinutes !== undefined ? res.lockCooldownMinutes : 5,
        lockUnlockRequestedAt: res.lockUnlockRequestedAt || null,
        lockUnlockReadyAt: res.lockUnlockReadyAt || null
      };
      chrome.storage.local.set(defaults);
    }
  );
});

// Listen for tab updates (SPA navigation / tab state change)
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url) {
    chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
  }
  if (changeInfo.status === 'complete' || changeInfo.url) {
    if (tab.url && tab.url.includes('reddit.com')) {
      chrome.tabs.sendMessage(tabId, { action: 'urlChanged', url: tab.url }).catch(() => {
        // Tab may not have content script injected yet
      });
    }
  }
});

// Listen for messages from content script
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'incrementBlockCount') {
    chrome.storage.local.get(['blockedCount'], (data) => {
      const newCount = (data.blockedCount || 0) + 1;
      chrome.storage.local.set({ blockedCount: newCount });
      
      // Update action badge text if tab is available
      if (sender.tab && sender.tab.id) {
        chrome.action.setBadgeText({ tabId: sender.tab.id, text: 'BLOCKED' });
        chrome.action.setBadgeBackgroundColor({ tabId: sender.tab.id, color: '#E53E3E' });
      }
    });
    return false;
  }

  if (message.action === 'checkSubredditNSFW') {
    const sub = (message.subreddit || '').toLowerCase();
    if (!sub) {
      sendResponse({ isNSFW: false });
      return true;
    }

    if (subCache.has(sub)) {
      sendResponse({ isNSFW: subCache.get(sub) });
      return true;
    }

    // Query Reddit API endpoint for absolute source of truth
    fetch(`https://www.reddit.com/r/${encodeURIComponent(sub)}/about.json`, {
      headers: { 'Accept': 'application/json, text/plain, */*' }
    })
      .then(async (res) => {
        // Only treat redirects to an explicit adult/over18 warning page as NSFW
        if (res.url && res.url.includes('over18')) {
          subCache.set(sub, true);
          sendResponse({ isNSFW: true });
          return;
        }

        if (!res.ok) {
          // Unauthenticated fetch blocked by Reddit (e.g. 403/429) -> let DOM selectors verify without caching
          sendResponse({ isNSFW: false });
          return;
        }

        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) {
          // Non-JSON response (e.g. Reddit HTML challenge page) -> let DOM selectors verify without caching
          sendResponse({ isNSFW: false });
          return;
        }

        const data = await res.json();
        const isNSFW = Boolean(
          data?.data?.over18 ||
          data?.data?.over_18 ||
          data?.data?.whitelist_status === 'promo_adult_nsfw'
        );

        subCache.set(sub, isNSFW);
        sendResponse({ isNSFW });
      })
      .catch((err) => {
        sendResponse({ isNSFW: false, error: err.message });
      });

    return true; // Keep channel open for async response
  }

  if (message.action === 'checkUserNSFW') {
    const user = (message.username || '').toLowerCase();
    if (!user) {
      sendResponse({ isNSFW: false });
      return true;
    }

    if (subCache.has(`u_${user}`)) {
      sendResponse({ isNSFW: subCache.get(`u_${user}`) });
      return true;
    }

    fetch(`https://www.reddit.com/user/${encodeURIComponent(user)}/about.json`, {
      headers: { 'Accept': 'application/json, text/plain, */*' }
    })
      .then(async (res) => {
        // Only treat redirects to an explicit adult/over18 warning page as NSFW
        if (res.url && res.url.includes('over18')) {
          subCache.set(`u_${user}`, true);
          sendResponse({ isNSFW: true });
          return;
        }

        if (!res.ok) {
          // Unauthenticated fetch blocked by Reddit (e.g. 403/429) -> let DOM selectors verify without caching
          sendResponse({ isNSFW: false });
          return;
        }

        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) {
          // Non-JSON response (e.g. Reddit HTML challenge page) -> let DOM selectors verify without caching
          sendResponse({ isNSFW: false });
          return;
        }

        const data = await res.json();
        const isNSFW = Boolean(
          data?.data?.over_18 ||
          data?.data?.is_nsfw ||
          data?.data?.subreddit?.over_18
        );

        subCache.set(`u_${user}`, isNSFW);
        sendResponse({ isNSFW });
      })
      .catch((err) => {
        sendResponse({ isNSFW: false, error: err.message });
      });

    return true;
  }
});

