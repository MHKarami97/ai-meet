/**
 * Checks the latest published version metadata and caches the result in
 * chrome.storage.local so both the background worker and the side panel
 * can read it without extra network calls.
 *
 * The update banner sends users to the Chrome Web Store or Microsoft Edge
 * Add-ons store (never an external release page). The result is throttled
 * so a fresh check is not made on every side-panel open; install, startup,
 * and side-panel open trigger checks.
 */

var RELEASE_API = "https://api.github.com/repos/MHKarami97/ai-meet/releases/latest";
var UPDATE_INFO_KEY = "updateInfo";
var STALE_MS = 3 * 60 * 60 * 1000; // throttle checks to once per 3h

/** Extracts the first numeric dotted group from a tag (e.g. "v1.2.3" -> "1.2.3"). */
export function normalizeVersion(raw) {
  var match = String(raw || "").match(/\d+(?:\.\d+)*/);
  return match ? match[0] : "";
}

/**
 * @returns {number} > 0 if `a` is newer than `b`, 0 if equal, < 0 if older.
 */
export function compareVersions(a, b) {
  var left = String(a || "").split(".");
  var right = String(b || "").split(".");
  var length = Math.max(left.length, right.length);
  for (var i = 0; i < length; i += 1) {
    var l = parseInt(left[i], 10) || 0;
    var r = parseInt(right[i], 10) || 0;
    if (l !== r) return l > r ? 1 : -1;
  }
  return 0;
}

/**
 * Fetches the latest release and stores `{...}` under UPDATE_INFO_KEY.
 * Returns cached data without a network call when it is still fresh,
 * unless `force` is set.
 * @param {{force?: boolean}} [options]
 * @returns {Promise<object>}
 */
export async function checkForUpdate(options) {
  var force = options && options.force === true;
  var currentVersion = chrome.runtime.getManifest().version;
  var cached = await getUpdateInfo();

  if (
    !force &&
    cached &&
    cached.checkedAt &&
    Date.now() - cached.checkedAt < STALE_MS
  ) {
    return cached;
  }

  try {
    var res = await fetch(RELEASE_API, {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    var data = await res.json();
    var latestVersion = normalizeVersion(data.tag_name);
    var info = {
      latestVersion: latestVersion,
      currentVersion: currentVersion,
      hasUpdate:
        !!latestVersion && compareVersions(latestVersion, currentVersion) > 0,
      checkedAt: Date.now(),
    };
    await chrome.storage.local.set({ [UPDATE_INFO_KEY]: info });
    return info;
  } catch (err) {
    // Keep the previous result's hasUpdate so a transient network
    // failure never hides a real update; only refresh the timestamp.
    var fallback = Object.assign({}, cached || {}, {
      currentVersion: currentVersion,
      checkedAt: Date.now(),
      error: String((err && err.message) || err),
    });
    if (fallback.latestVersion === undefined) fallback.hasUpdate = false;
    return fallback;
  }
}

/** @returns {Promise<object|null>} */
export async function getUpdateInfo() {
  var stored = await chrome.storage.local.get(UPDATE_INFO_KEY);
  return stored[UPDATE_INFO_KEY] || null;
}

/** Registers install/startup hooks; the side panel re-checks when opened. */
export function initVersionCheck() {
  chrome.runtime.onInstalled.addListener(function () {
    checkForUpdate({ force: true });
  });
  chrome.runtime.onStartup.addListener(function () {
    checkForUpdate();
  });
}

export { UPDATE_INFO_KEY };
