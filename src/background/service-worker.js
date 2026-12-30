import { meetingDatabase } from "../db/database.js";
import { Meeting } from "../db/models.js";
import { meetingSummarizer } from "./summarizer.js";
import { settingsStore } from "./settings-store.js";
import { SyncProviderFactory } from "./sync-provider.js";
import { MeetingReportMarkdownBuilder } from "../export/markdown-builder.js";
import {
  checkForUpdate,
  getUpdateInfo,
  initVersionCheck,
} from "./version-check.js";

initVersionCheck();

const MEET_URL_PREFIX = "https://meet.google.com/";
const LIBRARY_PATH = "src/ui/sidepanel.html?view=library";

// The toolbar click is handled below (openPanelOnActionClick stays off), so it
// can do two different things: raise the side panel on a Meet tab, or open the
// full-page meeting library on every other tab.
chrome.sidePanel
  ?.setPanelBehavior?.({ openPanelOnActionClick: false })
  ?.catch?.(() => {});

chrome.action.onClicked.addListener(async (tab) => {
  const isMeet =
    typeof tab?.url === "string" && tab.url.startsWith(MEET_URL_PREFIX);
  if (isMeet && tab.id != null) {
    try {
      await chrome.sidePanel.open({ tabId: tab.id });
      return;
    } catch {
      // A panel that is not enabled for this tab cannot be opened, so fall
      // back to the library page instead of leaving the click with no effect.
    }
  }
  chrome.tabs.create({ url: chrome.runtime.getURL(LIBRARY_PATH) });
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus?.removeAll?.();
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then(sendResponse)
    .catch((err) => sendResponse({ error: err.message }));
  return true;
});

async function handleMessage(message, sender) {
  switch (message.type) {
    case "sidepanel:open":
      // Must run with no preceding await: chrome.sidePanel.open() only
      // works while the triggering click's transient user gesture is
      // still alive, and that gesture does not survive an await.
      if (sender?.tab?.id) chrome.sidePanel.open({ tabId: sender.tab.id });
      return { ok: true };
    case "meeting:start":
      return onMeetingStart(message.payload);
    case "meeting:segment":
      return onMeetingSegment(message.payload);
    case "meeting:end":
      return onMeetingEnd(message.payload);
    case "meeting:generateReport":
      return onGenerateReport(message.payload);
    case "meeting:buildManualPrompt":
      return onBuildManualPrompt(message.payload);
    case "meeting:importManualReport":
      return onImportManualReport(message.payload);
    case "meeting:sync":
      return onSyncMeeting(message.payload);
    case "meeting:list":
      return meetingDatabase.listMeetings();
    case "meeting:search":
      return meetingDatabase.searchMeetings(message.payload?.query || "");
    case "meeting:get":
      return meetingDatabase.getMeeting(message.payload.id);
    case "meeting:delete":
      return meetingDatabase
        .deleteMeeting(message.payload.id)
        .then(() => ({ ok: true }));
    case "update:check":
      return checkForUpdate({ force: !!message.payload?.force });
    case "update:get":
      return getUpdateInfo();
    default:
      throw new Error(`Unknown message type: ${message.type}`);
  }
}

async function onMeetingStart({ meetUrl, language }) {
  const settings = await settingsStore.getAll();
  const meeting = new Meeting({
    title: ` ${new Date().toLocaleString("fa-IR")}`,
    meetUrl,
    startedAt: new Date().toISOString(),
    language: language || settings.defaultLanguage,
  });
  await meetingDatabase.saveMeeting(meeting);
  chrome.runtime
    .sendMessage({
      type: "meeting:activated",
      payload: { meetingId: meeting.id },
    })
    .catch(() => {});
  return meeting;
}

async function onMeetingSegment({ meetingId, segment }) {
  const meeting = await meetingDatabase.getMeeting(meetingId);
  if (!meeting) throw new Error("جلسه پیدا نشد.");
  const existingIndex = meeting.segments.findIndex((s) => s.id === segment.id);
  if (existingIndex >= 0) {
    meeting.segments[existingIndex] = segment;
  } else {
    meeting.segments.push(segment);
  }
  await meetingDatabase.saveMeeting(meeting);
  chrome.runtime
    .sendMessage({
      type: "meeting:segmentUpdated",
      payload: { meetingId, segment },
    })
    .catch(() => {});
  return { ok: true };
}

async function onMeetingEnd({ meetingId, title }) {
  const meeting = await meetingDatabase.getMeeting(meetingId);
  if (!meeting) throw new Error("جلسه پیدا نشد.");
  meeting.endedAt = new Date().toISOString();
  meeting.status = "ended";
  if (title) meeting.title = title;
  await meetingDatabase.saveMeeting(meeting);
  chrome.runtime
    .sendMessage({ type: "meeting:ended", payload: { meetingId } })
    .catch(() => {});
  return meeting;
}

async function onGenerateReport({ meetingId, templateId, providerId }) {
  const meeting = await meetingDatabase.getMeeting(meetingId);
  if (!meeting) throw new Error("جلسه پیدا نشد.");
  meeting.status = "summarizing";
  await meetingDatabase.saveMeeting(meeting);
  try {
    meeting.report = await meetingSummarizer.generateReport(
      meeting,
      templateId,
      providerId,
    );
    meeting.status = "summarized";
  } catch (err) {
    meeting.status = "failed";
    await meetingDatabase.saveMeeting(meeting);
    throw err;
  }
  await meetingDatabase.saveMeeting(meeting);
  return meeting;
}

async function onBuildManualPrompt({ meetingId, templateId }) {
  const meeting = await meetingDatabase.getMeeting(meetingId);
  if (!meeting) throw new Error("جلسه پیدا نشد.");
  const { template, prompt } = await meetingSummarizer.buildManualPrompt(
    meeting,
    templateId,
  );
  return { templateId: template.id, templateName: template.name, prompt };
}

async function onImportManualReport({ meetingId, templateId, rawText }) {
  const meeting = await meetingDatabase.getMeeting(meetingId);
  if (!meeting) throw new Error("جلسه پیدا نشد.");
  meeting.report = await meetingSummarizer.importManualReport(
    meeting,
    templateId,
    rawText,
  );
  meeting.status = "summarized";
  await meetingDatabase.saveMeeting(meeting);
  return meeting;
}

/** Works with any of the three supported sync providers (GitHub/GitLab/Azure DevOps). */
async function onSyncMeeting({ meetingId }) {
  const meeting = await meetingDatabase.getMeeting(meetingId);
  if (!meeting) throw new Error("جلسه پیدا نشد.");
  const settings = await settingsStore.getAll();
  if (!settings.sync?.enabled)
    throw new Error("همگام‌سازی در تنظیمات فعال نیست.");

  const client = SyncProviderFactory.create(settings.sync);
  const markdown = new MeetingReportMarkdownBuilder(meeting, {
    includeFullTranscript: settings.includeFullTranscript,
    reportSections: settings.reportSections,
  }).build();
  await client.syncMeeting(meeting, markdown);
  meeting.syncedToGithub = true;
  await meetingDatabase.saveMeeting(meeting);
  return meeting;
}
