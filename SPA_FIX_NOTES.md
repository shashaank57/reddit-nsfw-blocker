# SPA Navigation & False-Positive Fix Notes

Summary of changes made since `cb2db4f` (`v1.1.3`) to fix stale NSFW block reasons and false positives during Reddit SPA navigation (including Back/Forward and search-to-post flows).

## Problem

When visiting an NSFW subreddit (e.g. `r/HeatAddiction`), navigating back to `/search/`, and then opening an SFW post:

1. `lastBlockReason` was never cleared on URL change, so the overlay kept showing the *previous* NSFW subreddit's message.
2. `triggerPageBlock()` refused to overwrite a "specific" reason (`Subreddit 'r/...'` or `blocklist`) with a newer generic/post-level reason.
3. Global checks (`meta[name="is-nsfw"]`, `shreddit-app[over18]` / `[is-nsfw]`) ran *before* the search/feed and single-post checks.
4. Single-post NSFW detection queried the entire `document`, so unrelated NSFW posts in sidebars, recents, or cached SPA DOM could block an SFW post.
5. `MutationObserver` skipped URL-change checks while `pageBlocked` was `true`.
6. `onURLChange()` did not call `scanPage()` after route changes, and there was no `pageshow` listener for browser Back/Forward bfcache restores.
7. `background.js` treated *any* `res.redirected === true` response (such as Reddit JS challenge redirects) as an `over18` NSFW redirect and cached it.

## Changes Made

### `src/content.js`

- **Clear stale block reason on navigation:** Reset `lastBlockReason = ''` inside `onURLChange()` when the path changes (and when disabling protection in `storage.onChanged`).
- **Immediate scan on route changes:** Call `scanPage()` inside `onURLChange()` when `newPath !== oldPath && !pageBlocked`.
- **Handle bfcache Back/Forward restores:** Added a `pageshow` listener that runs `onURLChange()` when `event.persisted` is `true`.
- **Always detect URL changes while blocked:** Moved the `normalizePath(window.location.pathname) !== normalizePath(lastCheckedPath)` check *before* `if (pageBlocked)` in the `MutationObserver`.
- **Protect search/feed pages from stale attributes:** Moved the `isSearchOrFeed` early return to the top of `scanPage()` so leftover `meta` / `shreddit-app` attributes cannot full-page block `/search/`, `/`, `/r/all`, or `/r/popular`.
- **Scope single-post detection to the current post (`t3_<id>`):** On `/comments/<id>/...` pages, evaluate only that post element (plus explicit `over18` gates and `shreddit-subreddit-header`) *before* global `meta` / `shreddit-app` checks, so unrelated NSFW elements in sidebars/recents/cached DOM cannot false-positive block an SFW post.
- **Skip generic `<script>` scan on single-post pages:** Prevented embedded JSON from related posts/feeds from triggering full-page blocks on SFW posts.
- **Guard `<rpl-modal-card>` check:** Skip modals inside closed `<dialog>` elements, `[hidden]` / `[aria-hidden="true"]`, or `display: none` / `visibility: hidden` (while still blocking logged-out `r/HeatAddiction` gates).
- **Allow fresh pages to set their own reason:** Updated `triggerPageBlock()` so `!wasBlocked` always accepts the new page's reason.

### `src/background.js`

- Removed `res.redirected ||` in both `checkSubredditNSFW` and `checkUserNSFW` so only redirects whose URL actually contains `over18` are treated as NSFW.
- Added a `content-type` check requiring `application/json` before calling `res.json()`, so HTML challenge pages fall back cleanly to DOM detection without caching a false positive.

### `tests/test-runner.js`

- Added **Test Suite 10: SPA Navigation & Stale Block Reason**:
  - Verifies `lastBlockReason` clears on SPA route changes so old subreddit reasons do not bleed onto new pages.
  - Verifies search pages are not full-page blocked even when stale NSFW meta/app attributes exist.

### `tests/e2e-browser.test.js`

- Added `--filter=<text>` CLI flag to run individual E2E tests quickly (e.g., `node tests/e2e-browser.test.js --filter=spa`).
- Added **Suite 7: SPA Navigation & Stale Block Reason**:
  1. Visits `r/HeatAddiction` and verifies the overlay reason mentions `heataddiction`.
  2. Injects stale `is-nsfw` meta/app attributes and SPA-navigates to `/search/?q=programming`, asserting the overlay clears.
  3. Navigates to `r/programming` and asserts the overlay stays gone.
  4. Opens a real SFW post in `r/programming`, injects an unrelated `<shreddit-post id="t3_othernsfw" nsfw>`, waits 5 seconds (`5000`ms), and asserts the SFW post stays unblocked.
  5. Opens `r/PublicFreakout/comments/fors3n/nsfw/` and asserts it blocks with its own reason (never leaking `heataddiction`).

## Verification

- **Unit tests (`npm test`):** 20 passed, 0 failed.
- **Chrome E2E (`npm run test:browser`):** 10 passed, 0 failed (verified with 7s wait, then adjusted back to 5s in Suite 7).
