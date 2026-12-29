const CAPTION_CONTAINER_SELECTORS = [
  '[jsname="tgaKEf"]',
  '[jscontroller="KPn5nb"]',
  'div[aria-label="Captions"]',
  'div[aria-label*="caption" i]',
];
const PERSIAN_RANGE = /[\u0600-\u06FF]/;
const NON_CAPTION_TEXT_BLOCKLIST = [
  "jump to bottom",
  "پرش به پایین",
  "پرش به انتها",
  "turn on captions",
  "turn off captions",
];

var PAUSE_BUTTON_TEXT = {
  fa: { pause: "توقف موقت", resume: "ادامه ضبط" },
  en: { pause: "Pause", resume: "Resume" },
};

const CONTINUATION_GAP_MS = 7000;

const CAPTIONS_BOX_CLASS = "ai-meet-captions-hidden";

const BADGE_TEXT = {
  fa: {
    stopped: "AI Meet (برای شروع ضبط کلیک کنید)",
    recording: "پایان ضبط",
    paused: '<span class="dot"></span> پایان ضبط',
  },
  en: {
    stopped: "AI Meet (Click to start recording)",
    recording: "Stop Recording",
    paused: '<span class="dot"></span> Stop Recording',
  },
};

function isRealCaptionLine(el) {
  if (el.children.length > 0) return false;
  const text = el.textContent?.trim();
  if (!text) return false;
  if (NON_CAPTION_TEXT_BLOCKLIST.includes(text.toLowerCase())) return false;
  if (el.closest('button, [role="button"], a')) return false;
  return true;
}

function createSegmentId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

function findSpeakerForLine(container, lineEl) {
  let block = lineEl;
  while (block.parentElement && block.parentElement !== container) {
    block = block.parentElement;
  }
  if (!block || block === container) return null;

  const lineText = lineEl.textContent.trim();
  const leaves = Array.from(block.querySelectorAll("div, span")).filter(
    isRealCaptionLine,
  );
  const nameEl = leaves.find(
    (el) => el !== lineEl && el.textContent.trim() !== lineText,
  );
  return nameEl?.textContent?.trim() || null;
}

function hasLayout(el) {
  if (!el || typeof el.getClientRects !== "function") return false;
  const rect = el.getBoundingClientRect();
  return el.getClientRects().length > 0 && rect.width > 1 && rect.height > 1;
}

/* Precise "captions are on screen" signals. The selectors used to READ captions
 * cannot be used for this: the new "Captions and translation" popup also carries
 * a caption label, so counting it as a visible caption panel made the extension
 * believe captions were already on and skip the panel action that turns them on. */
const CAPTION_VISIBLE_SELECTORS = [
  '[jscontroller="KPn5nb"]',
  '[jsname="tgaKEf"]',
  'div[role="region"][aria-label="Captions"]',
  "div.a4cQT",
];

function isCaptionsPanelVisible() {
  return CAPTION_VISIBLE_SELECTORS.some((selector) =>
    queryAllDeep(selector).some(
      (el) => hasLayout(el) && !isInsideCaptionsPopup(el),
    ),
  );
}

/* Meet renders some panels inside a shadow root, which document.querySelectorAll
 * cannot reach, so control lookups walk the open shadow roots too. The host list
 * is cached because finding it means walking the whole DOM while the lookups run
 * in short polling loops. */
let shadowRootsCache = { at: 0, roots: [] };

function getSearchRoots() {
  if (Date.now() - shadowRootsCache.at < 1000) return shadowRootsCache.roots;
  const roots = [];
  document.querySelectorAll("*").forEach((el) => {
    if (el.shadowRoot) roots.push(el.shadowRoot);
  });
  shadowRootsCache = { at: Date.now(), roots: roots };
  return roots;
}

function queryAllDeep(selector) {
  const found = Array.from(document.querySelectorAll(selector));
  getSearchRoots().forEach((root) => {
    found.push(...root.querySelectorAll(selector));
  });
  return found;
}

/** "div[role=button] \"Turn on captions\"" - for the diagnostic logs. */
function describeControl(el) {
  if (!el) return "?";
  const role = el.getAttribute("role");
  const label = (el.getAttribute("aria-label") || el.textContent || "").trim();
  return `${el.tagName.toLowerCase()}${role ? `[role=${role}]` : ""} "${label.slice(0, 40)}"`;
}

function findButtonByLabelKeywords(keywords) {
  const buttons = Array.from(document.querySelectorAll("button[aria-label]"));
  return buttons.find((b) => {
    const label = b.getAttribute("aria-label").toLowerCase();
    return keywords.some((k) => label.includes(k.toLowerCase()));
  });
}

/* Two Meet UI variants exist side by side: the old toggle is labelled with the
 * action it performs, the new one is a single "Captions and translation"
 * button carrying the caption state in aria-pressed. Both must keep working. */
const CAPTION_TOGGLE_LABELS = [
  "captions",
  "turn on captions",
  "turn off captions",
  "زیرنویس",
  "فعال کردن زیرنویس",
  "خاموش کردن زیرنویس",
];
const CAPTION_TOGGLE_NEW_LABEL = "captions and translation";
const CAPTION_TOGGLE_EXCLUDED_LABELS = [
  "jump",
  "most recent",
  "settings",
  "language",
  "option",
  "history",
];
const CAPTIONS_BOX_CONTAINER_SELECTOR =
  '[jscontroller="KPn5nb"], [aria-label="Captions"], [data-priority="999"]';
const CAPTIONS_POPUP_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

/* The new captions button opens a panel whose own "Turn on captions" button
 * carries a label the old toolbar toggle used to have, so a button inside a
 * popup must never win over the toolbar toggle. */
function isInsideCaptionsPopup(el) {
  return !!el.closest(CAPTIONS_POPUP_SELECTOR);
}

function findCaptionToggleButton() {
  const buttons = queryAllDeep("button[aria-label]");
  const labelOf = (btn) => (btn.getAttribute("aria-label") || "").toLowerCase();
  const pick = (predicate) =>
    buttons.find((b) => !isInsideCaptionsPopup(b) && predicate(b)) ||
    buttons.find(predicate) ||
    null;

  const exactMatch = pick((b) => CAPTION_TOGGLE_LABELS.includes(labelOf(b)));
  if (exactMatch) return exactMatch;

  const toolbarMatch = pick((b) => labelOf(b).includes(CAPTION_TOGGLE_NEW_LABEL));
  if (toolbarMatch) return toolbarMatch;

  // Last resort: a caption-labelled button that is not one of the controls
  // inside the captions box ("Jump to most recent captions", "Open caption
  // settings", ...), which do not toggle captions at all.
  return pick((b) => {
    const label = labelOf(b);
    if (!label.includes("caption") && !label.includes("زیرنویس")) return false;
    if (CAPTION_TOGGLE_EXCLUDED_LABELS.some((bad) => label.includes(bad))) return false;
    return !b.closest(CAPTIONS_BOX_CONTAINER_SELECTOR);
  });
}

/** Caption on/off state as exposed by the toggle button itself: the old button
 * is labelled with the action it performs, the new one carries aria-pressed. */
function getCaptionState(btn) {
  if (!btn) return "unknown";
  const label = (btn.getAttribute("aria-label") || "").toLowerCase();
  if (label.includes("turn off") || label.includes("خاموش کردن")) return "on";
  if (label.includes("turn on") || label.includes("فعال کردن")) return "off";
  const pressed = btn.getAttribute("aria-pressed");
  if (pressed === "true") return "on";
  if (pressed === "false") return "off";
  return "unknown";
}

const CAPTIONS_TURN_ON_LABELS = [
  "turn on captions",
  "فعال کردن زیرنویس",
  "روشن کردن زیرنویس",
];
const CAPTIONS_TURN_OFF_LABELS = [
  "turn off captions",
  "خاموش کردن زیرنویس",
  "غیرفعال کردن زیرنویس",
];
const CAPTIONS_ACTION_SELECTOR =
  'button, [role="button"], [role="menuitem"], [role="menuitemradio"], [role="option"], [role="switch"]';

/** In the current UI the toolbar button only opens a small panel whose real
 * actions are "Turn on captions" / "Translate speech", so the toggle has to be
 * driven in two steps. The action is not always a real button and its
 * accessible name may come from the visible text, so both are matched. */
function findCaptionsPanelAction(labels, excludeEl) {
  const isExcluded = (el) =>
    el === excludeEl ||
    (excludeEl && (el.contains(excludeEl) || excludeEl.contains(el)));
  const labelOf = (el) =>
    ((el.getAttribute("aria-label") || "") + " " + (el.textContent || "")).toLowerCase();
  const matches = (el) => labels.some((label) => labelOf(el).includes(label));

  const control = queryAllDeep(CAPTIONS_ACTION_SELECTOR).find(
    (el) => !isExcluded(el) && matches(el),
  );
  if (control) return control;

  // Some variants render the action as a plain container with a click handler:
  // take the first leaf element carrying the label and prefer a real control
  // around it. Only leaf elements are inspected because building the text of
  // every container in the Meet DOM would be far too expensive.
  const leaves = queryAllDeep("span, div");
  for (const el of leaves) {
    if (el.children.length || isExcluded(el) || !matches(el)) continue;
    return el.closest(CAPTIONS_ACTION_SELECTOR) || el;
  }
  return null;
}

/** Meet opens some of its popovers on pointerdown, which a plain click() never
 * produces, so a press is synthesised in the order a real mouse uses. */
function dispatchMouse(el, type, buttons) {
  const rect = el.getBoundingClientRect();
  const common = {
    bubbles: true,
    cancelable: true,
    composed: true,
    view: window,
    button: 0,
    buttons: buttons,
    clientX: rect.left + rect.width / 2,
    clientY: rect.top + rect.height / 2,
  };
  el.dispatchEvent(
    window.PointerEvent && type.indexOf("pointer") === 0
      ? new PointerEvent(type, {
          ...common,
          pointerId: 1,
          isPrimary: true,
          pointerType: "mouse",
        })
      : new MouseEvent(type, common),
  );
}

/** Presses a control like a mouse would and only sends the click when the press
 * alone had no effect, so a control that reacts to pointerdown is never
 * activated twice. `reacted` reports whether the press already did its job. */
async function pressControl(el, reacted) {
  dispatchMouse(el, "pointerdown", 1);
  dispatchMouse(el, "mousedown", 1);
  await new Promise((resolve) => setTimeout(resolve, 250));
  const enough = reacted();
  dispatchMouse(el, "pointerup", 0);
  dispatchMouse(el, "mouseup", 0);
  if (enough) return true;
  el.click();
  return false;
}

async function enableCaptions() {
  if (isCaptionsPanelVisible()) return true;

  const btn = findCaptionToggleButton();
  if (!btn) return false;

  console.log(
    `[AI Meet] turning captions on through ${describeControl(btn)} (state: ${getCaptionState(btn)})`,
  );

  await pressControl(
    btn,
    () =>
      isCaptionsPanelVisible() ||
      !!findCaptionsPanelAction(CAPTIONS_TURN_ON_LABELS, btn),
  );
  if (await waitFor(isCaptionsPanelVisible, 900, 150)) return true;

  const action = await waitFor(
    () => findCaptionsPanelAction(CAPTIONS_TURN_ON_LABELS, btn),
    3000,
    200,
  );
  if (action) {
    console.log(
      `[AI Meet] clicking the captions panel action ${describeControl(action)}`,
    );
    await pressControl(action, isCaptionsPanelVisible);
    if (await waitFor(isCaptionsPanelVisible, 3000, 150)) return true;
  }

  console.warn(
    `[AI Meet] captions did not turn on after ${describeControl(btn)}` +
      (action ? " and its panel action" : " and no panel action was found"),
    "caption-like controls on screen:",
    queryAllDeep('button, [role="button"], div, span')
      .filter((el) =>
        /caption|زیرنویس|translat|ترجمه/i.test(
          (el.getAttribute("aria-label") || "") +
            " " +
            (el.children.length ? "" : el.textContent || ""),
        ),
      )
      .map((el) => {
        const text =
          el.getAttribute("aria-label") ||
          (el.textContent || "").trim().slice(0, 40);
        const role = el.getAttribute("role");
        return `${el.tagName.toLowerCase()}${role ? `[role=${role}]` : ""}: ${text}`;
      })
      .slice(0, 25),
  );
  return false;
}

async function disableCaptions() {
  if (!isCaptionsPanelVisible()) return;

  const btn = findCaptionToggleButton();
  if (!btn) return;

  await pressControl(btn, () => !isCaptionsPanelVisible());
  if (await waitFor(() => !isCaptionsPanelVisible(), 1200, 150)) return;

  const action = await waitFor(
    () => findCaptionsPanelAction(CAPTIONS_TURN_OFF_LABELS, btn),
    1500,
    150,
  );
  if (!action) return;
  await pressControl(action, () => !isCaptionsPanelVisible());
  await waitFor(() => !isCaptionsPanelVisible(), 1500, 150);
}

var LANGUAGE_TRIGGER_KEYWORDS = [
  "language of the meeting",
  "meeting language",
  "caption language",
  "language",
  "زبان",
];
var LANGUAGE_OPTION_SELECTOR =
  '[role="option"], [role="menuitemradio"], [role="menuitem"], li[data-value]';
var LANGUAGE_MATCH_NAMES = {
  fa: ["persian", "farsi", "فارسی", "persisch"],
  en: ["english", "انگلیسی", "englisch"],
  ar: ["arabic", "عربی", "arabisch"],
};

function waitFor(probe, timeoutMs, intervalMs) {
  return new Promise(function (resolve) {
    var startedAt = Date.now();
    var timer = setInterval(function () {
      var result = probe();
      if (result || Date.now() - startedAt >= timeoutMs) {
        clearInterval(timer);
        resolve(result || null);
      }
    }, intervalMs);
  });
}

class CaptionLanguageSelector {
  constructor(languageCode) {
    this.languageCode = languageCode;
    this.names = LANGUAGE_MATCH_NAMES[languageCode] || [];
  }

  async select() {
    if (this.names.length === 0) return false;

    var panelReady = await waitFor(isCaptionsPanelVisible, 5000, 200);
    if (!panelReady) return this.fail("captions panel not visible");

    var trigger = await waitFor(() => this.findTrigger(), 4000, 200);
    if (!trigger) return this.fail("language trigger not found");
    if (this.matchesWanted(trigger)) return true;

    trigger.click();
    var option = await waitFor(() => this.findOption(), 3000, 150);
    if (!option) return this.fail("language option not found");

    option.click();
    var applyButton = await waitFor(
      () => findButtonByLabelKeywords(["apply"]),
      1500,
      150,
    );
    if (applyButton) applyButton.click();
    return true;
  }

  findTrigger() {
    var candidates = Array.from(
      document.querySelectorAll('button, [role="combobox"], [role="button"]'),
    );
    return candidates.find((el) => this.isLanguageTrigger(el)) || null;
  }

  isLanguageTrigger(el) {
    var label = (
      (el.getAttribute("aria-label") || "") +
      " " +
      (el.textContent || "")
    ).toLowerCase();
    var isToggle =
      label.includes("turn on captions") || label.includes("turn off captions");
    if (isToggle) return false;
    return LANGUAGE_TRIGGER_KEYWORDS.some((keyword) => label.includes(keyword));
  }

  matchesWanted(el) {
    var text = (el.textContent || "").toLowerCase();
    return this.names.some((name) => text.includes(name));
  }

  findOption() {
    var options = Array.from(
      document.querySelectorAll(LANGUAGE_OPTION_SELECTOR),
    );
    return (
      options.find((opt) => {
        var dataValue = (opt.getAttribute("data-value") || "").toLowerCase();
        return (
          dataValue.startsWith(this.languageCode) || this.matchesWanted(opt)
        );
      }) || null
    );
  }

  fail(reason) {
    console.warn("[AI Meet] caption language not set:", reason);
    return false;
  }
}

function findCaptionContainer() {
  return (
    CAPTION_CONTAINER_SELECTORS.map((selector) =>
      document.querySelector(selector),
    ).find(Boolean) || null
  );
}

function readLastCaptionText() {
  var container = findCaptionContainer();
  if (!container) return "";
  var lines = Array.from(container.querySelectorAll("div, span")).filter(
    isRealCaptionLine,
  );
  return lines.length > 0 ? lines[lines.length - 1].textContent.trim() : "";
}

class MeetCaptionCapture {
  constructor() {
    this.meetingId = null;
    this.observer = null;
    this.rootObserver = null;
    this.observedContainer = null;
    this.syncScheduled = false;
    this.lastLineText = "";
    this.lastSpeaker = "ناشناس";
    this.currentSegmentId = null;
    this.lastUpdateAt = 0;
    this.badgeEl = null;
    this.isRecording = false;
    this.hideCaptionsUi = false;
    this.hiddenCaptionEls = new Set();
    this.lastHideApplyAt = 0;
    this.uiLanguage = "fa";
    this.isPaused = false;
    this.resumeBaseline = "";
    this.dockEl = null;
    this.pauseBtnEl = null;
    this.mainEl = null;
    this.mainObserver = null;
    this.mainOriginalInset = null;
    this.mainGoogleInset = null;
  }

  async init() {
    this.uiLanguage = await this.getUiLanguage();
    this.watchSettingsChanges();
    this.renderBadge();
    // Proves to the service worker that this tab is on Meet, so it can enable
    // the side panel even when it cannot read the tab URL.
    this.sendMessage("sidepanel:sync").catch(() => {});
  }

  /** Reads settings.uiLanguage directly — no ES import (see file header). */
  async getUiLanguage() {
    const stored = await chrome.storage.local.get("settings");
    const lang = stored.settings?.uiLanguage;
    return BADGE_TEXT[lang] ? lang : "fa";
  }

  /** Keeps the floating badge's language and the captions-hiding setting in sync if they are changed from the options page while this Meet tab stays open. */
  watchSettingsChanges() {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes.settings) return;
      const newLang = changes.settings.newValue?.uiLanguage;
      const oldLang = changes.settings.oldValue?.uiLanguage;
      if (newLang && newLang !== oldLang && BADGE_TEXT[newLang]) {
        this.uiLanguage = newLang;
        this.updateBadge();
      }
      const hideCaptions = changes.settings.newValue?.hideCaptionsUi === true;
      if (hideCaptions !== this.hideCaptionsUi) {
        this.hideCaptionsUi = hideCaptions;
        this.refreshCaptionsVisibility(findCaptionContainer());
      }
    });
  }

  async start() {
    if (this.isRecording) return;

    var settings = await this.getSettings();
    var meeting = await this.sendMessage("meeting:start", {
      meetUrl: location.href,
      language:
        settings.languageMode === "manual" ? settings.defaultLanguage : "auto",
    });

    this.meetingId = meeting.id;
    this.isRecording = true;
    this.isPaused = false;
    this.resumeBaseline = "";
    this.lastLineText = "";
    this.currentSegmentId = null;
    this.lastUpdateAt = 0;
    this.hideCaptionsUi = settings.hideCaptionsUi === true;
    this.updateBadge();

    this.rememberMainLayout();
    await enableCaptions();
    if (settings.languageMode === "manual") {
      await new CaptionLanguageSelector(settings.defaultLanguage).select();
    }
    this.attachObserver();
  }

  async stop() {
    if (!this.isRecording) return;
    this.observer?.disconnect();
    this.rootObserver?.disconnect();
    this.observer = null;
    this.rootObserver = null;
    this.observedContainer = null;
    this.isRecording = false;
    this.isPaused = false;
    this.resumeBaseline = "";
    this.currentSegmentId = null;
    this.updateBadge();
    this.restoreCaptionsUiVisibility();
    await disableCaptions();
    if (this.meetingId) {
      try {
        await this.sendMessage("meeting:end", { meetingId: this.meetingId });
      } catch (e) {}
    }
  }

  findMainBox() {
    return document.querySelector('main[jscontroller="izfDQc"]') || null;
  }

  toggle() {
    if (this.isRecording) this.stop();
    else this.start();
  }

  togglePause() {
    if (this.isPaused) this.resume();
    else this.pause();
  }

  pause() {
    if (!this.isRecording || this.isPaused) return;
    this.isPaused = true;
    this.currentSegmentId = null;

    this.refreshCaptionsVisibility(findCaptionContainer());

    this.updateBadge();
  }

  resume() {
    if (!this.isRecording || !this.isPaused) return;
    this.resumeBaseline = readLastCaptionText();
    this.lastLineText = this.resumeBaseline;
    this.currentSegmentId = null;
    this.isPaused = false;

    this.refreshCaptionsVisibility(findCaptionContainer());

    this.updateBadge();
  }

  stripResumeBaseline(text) {
    if (!this.resumeBaseline) return text;
    if (text === this.resumeBaseline) return "";
    if (text.startsWith(this.resumeBaseline)) {
      return text.slice(this.resumeBaseline.length).trim();
    }
    this.resumeBaseline = "";
    return text;
  }

  attachObserver() {
    this.syncObserver();

    this.rootObserver?.disconnect();
    this.rootObserver = new MutationObserver(() => this.scheduleObserverSync());
    this.rootObserver.observe(document.body, {
      childList: true,
      subtree: true,
    });
  }

  scheduleObserverSync() {
    if (this.syncScheduled) return;
    this.syncScheduled = true;
    requestAnimationFrame(() => {
      this.syncScheduled = false;
      if (!this.isRecording) return;
      this.syncObserver();
      // Re-hide after node replacement; syncObserver only re-applies when the
      // container element itself changed.
      if (this.shouldHideCaptions()) {
        this.ensureCaptionsHidden(findCaptionContainer());
      }
    });
  }

  syncObserver() {
    var container = findCaptionContainer();
    if (container === this.observedContainer) return;

    this.observer?.disconnect();
    this.observer = null;
    this.observedContainer = container;
    if (!container) return;

    this.refreshCaptionsVisibility(container);

    var currentText = readLastCaptionText();
    if (
      currentText &&
      this.lastLineText &&
      currentText.startsWith(this.lastLineText)
    ) {
      this.resumeBaseline = this.lastLineText;
    }

    this.observer = new MutationObserver(() =>
      this.onCaptionsMutated(container),
    );
    this.observer.observe(container, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }

  findCaptionBox() {
    return (
      Array.from(
        document.querySelectorAll('div[data-side="3"][data-priority="999"]'),
      ).find((el) => {
        const style = el.getAttribute("style") || "";
        const hasBottom80 = /bottom\s*:\s*80px/.test(style);
        const hasCaptionChild =
          el.querySelector(".a4cQT") ||
          el.querySelector('[aria-label*="caption" i]') ||
          el.querySelector('[aria-label="Captions"]');
        return hasBottom80 && hasCaptionChild;
      }) || null
    );
  }

  shouldHideCaptions() {
    return this.hideCaptionsUi || this.isPaused;
  }

  refreshCaptionsVisibility(container) {
    if (this.shouldHideCaptions()) this.applyCaptionsUiVisibility(container);
    else this.restoreCaptionsUiVisibility();
  }

  applyCaptionsUiVisibility(container) {
    const targets = this.collectCaptionHideTargets(container);

    this.hiddenCaptionEls.forEach((el) => {
      if (!targets.has(el)) {
        el.classList.remove(CAPTIONS_BOX_CLASS);
        this.hiddenCaptionEls.delete(el);
      }
    });

    targets.forEach((el) => {
      el.classList.add(CAPTIONS_BOX_CLASS);
      this.hiddenCaptionEls.add(el);
    });

    this.lockMainLayout();
  }

  restoreCaptionsUiVisibility() {
    this.hiddenCaptionEls.forEach((el) =>
      el.classList.remove(CAPTIONS_BOX_CLASS),
    );
    this.hiddenCaptionEls.clear();
    this.unlockMainLayout();
  }

  /**
   * Throttled re-apply. Google re-renders the caption DOM on almost every
   * word, so hiding has to survive node replacement; running the full scan on
   * every mutation would force layout far too often.
   */
  ensureCaptionsHidden(container) {
    const now = Date.now();
    if (now - this.lastHideApplyAt < 400) return;
    this.lastHideApplyAt = now;
    this.applyCaptionsUiVisibility(container);
  }

  /**
   * Google Meet renders the captions UI inside a fixed overlay
   * (`div[data-side="3"][data-priority="999"]`, style `bottom: 80px`) that holds
   * the dark surface (`.a4cQT`) and the text region
   * (`div[role="region"][aria-label="Captions"]`, `jscontroller="KPn5nb"`).
   * Hiding the overlay frees the space; the text stays in the DOM, so reading
   * captions keeps working.
   */
  collectCaptionHideTargets(container) {
    const targets = new Set();
    const add = (el) => {
      if (el && el !== document.body && el !== document.documentElement) {
        targets.add(el);
      }
    };

    add(this.findCaptionBox());
    document.querySelectorAll(".a4cQT").forEach(add);
    CAPTION_CONTAINER_SELECTORS.forEach((selector) => {
      document.querySelectorAll(selector).forEach(add);
    });
    add(container);

    return targets;
  }

  rememberMainLayout() {
    const main = this.findMainBox();
    this.mainOriginalInset = main
      ? this.insetWithoutCaptions(main.style.inset)
      : null;
  }

  /**
   * The inset `main` should keep while the captions overlay is hidden. When the
   * overlay is absent Meet already reserves no room for it, so its own value is
   * kept. Otherwise the bottom component drops to the overlay's own bottom
   * offset — the space the bottom bar keeps for itself.
   * `inset` is the CSS shorthand: 1 value = all, 2 = block/inline, 3 = top/inline/bottom.
   */
  insetWithoutCaptions(inset) {
    if (!inset) return null;
    const box = this.findCaptionBox();
    if (!box) return inset;

    const barSpace = parseFloat(box.style.bottom);
    const parts = inset.trim().split(/\s+/);
    const bottomIndex = parts.length >= 3 ? 2 : 0;
    if (!Number.isFinite(barSpace) || !Number.isFinite(parseFloat(parts[bottomIndex]))) {
      return null;
    }

    parts[bottomIndex] = `${Math.round(barSpace)}px`;
    return parts.join(" ");
  }

  lockMainLayout() {
    const main = this.findMainBox();
    if (!main || this.mainOriginalInset === null) return;

    if (this.mainEl !== main || !this.mainObserver) {
      this.mainObserver?.disconnect();
      this.mainEl = main;
      this.mainObserver = new MutationObserver(() => this.enforceMainInset());
      this.mainObserver.observe(main, {
        attributes: true,
        attributeFilter: ["style"],
      });
    }
    this.enforceMainInset();
  }

  enforceMainInset() {
    const main = this.mainEl;
    if (!main || this.mainOriginalInset === null) return;

    if (main.style.inset === this.mainOriginalInset) {
      this.mainGoogleInset = null;
      return;
    }
    this.mainGoogleInset = main.style.inset;
    main.style.inset = this.mainOriginalInset;
    this.mainObserver?.takeRecords();
  }

  unlockMainLayout() {
    this.mainObserver?.disconnect();
    this.mainObserver = null;
    if (this.mainEl && this.mainGoogleInset !== null) {
      this.mainEl.style.inset = this.mainGoogleInset;
    }
    this.mainEl = null;
    this.mainGoogleInset = null;
  }

  onCaptionsMutated(container) {
    if (!this.isRecording) return;
    if (this.shouldHideCaptions()) this.ensureCaptionsHidden(container);
    if (this.isPaused) return;
    const lines = Array.from(container.querySelectorAll("div, span")).filter(
      isRealCaptionLine,
    );
    if (lines.length === 0) return;

    const lastEl = lines[lines.length - 1];
    var text = lastEl.textContent.trim();
    if (!text) return;

    text = this.stripResumeBaseline(text);
    if (!text || text === this.lastLineText) return;

    const detectedSpeaker = findSpeakerForLine(container, lastEl);
    const speaker = detectedSpeaker || this.lastSpeaker;
    const now = Date.now();

    const isContinuation =
      this.currentSegmentId !== null &&
      speaker === this.lastSpeaker &&
      now - this.lastUpdateAt < CONTINUATION_GAP_MS;

    if (!isContinuation) {
      this.currentSegmentId = createSegmentId();
    }

    this.lastLineText = text;
    this.lastSpeaker = speaker;
    this.lastUpdateAt = now;

    const language = PERSIAN_RANGE.test(text) ? "fa" : "en";
    this.sendMessage("meeting:segment", {
      meetingId: this.meetingId,
      segment: {
        id: this.currentSegmentId,
        speaker,
        text,
        timestampMs: now,
        language,
      },
    });
  }

  renderBadge() {
    this.dockEl = document.createElement("div");
    this.dockEl.className = "ai-meet-dock";

    this.badgeEl = document.createElement("button");
    this.badgeEl.type = "button";
    this.badgeEl.className = "ai-meet-badge stopped";
    this.badgeEl.addEventListener("click", () => {
      if (!this.isRecording) {
        chrome.runtime.sendMessage({ type: "sidepanel:open" }).catch(() => {});
      }
      this.toggle();
    });

    this.pauseBtnEl = document.createElement("button");
    this.pauseBtnEl.type = "button";
    this.pauseBtnEl.className = "ai-meet-pause";
    this.pauseBtnEl.hidden = true;
    this.pauseBtnEl.addEventListener("click", () => this.togglePause());

    this.dockEl.append(this.badgeEl, this.pauseBtnEl);
    document.body.appendChild(this.dockEl);
    window.addEventListener("beforeunload", () => this.stop());
    this.updateBadge();
  }

  updateBadge() {
    if (!this.badgeEl) return;

    var state = !this.isRecording
      ? "stopped"
      : this.isPaused
        ? "paused"
        : "recording";
    var texts = BADGE_TEXT[this.uiLanguage] || BADGE_TEXT.fa;
    var buttonTexts =
      PAUSE_BUTTON_TEXT[this.uiLanguage] || PAUSE_BUTTON_TEXT.fa;

    this.badgeEl.classList.toggle("stopped", state === "stopped");
    this.badgeEl.classList.toggle("paused", state === "paused");
    this.badgeEl.innerHTML = texts[state];

    this.pauseBtnEl.hidden = !this.isRecording;
    this.pauseBtnEl.textContent = this.isPaused
      ? buttonTexts.resume
      : buttonTexts.pause;
  }

  async getSettings() {
    const stored = await chrome.storage.local.get("settings");
    return (
      stored.settings || {
        languageMode: "manual",
        defaultLanguage: "fa",
        hideCaptionsUi: false,
      }
    );
  }

  sendMessage(type, payload) {
    try {
      return chrome.runtime.sendMessage({ type, payload });
    } catch (e) {
      return Promise.reject(e);
    }
  }
}

const capture = new MeetCaptionCapture();

function waitForMeetingUiThenInit() {
  const readyCheck = setInterval(() => {
    const inMeeting = document.querySelector(
      '[data-meeting-title], [jsname="HlFzId"]',
    );
    if (inMeeting) {
      clearInterval(readyCheck);
      capture.init();
    }
  }, 1500);
}

waitForMeetingUiThenInit();