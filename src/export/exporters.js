import { MeetingReportMarkdownBuilder } from "./markdown-builder.js";
import { settingsStore } from "../background/settings-store.js";

var HTML_ESCAPE_MAP = Object.freeze({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
});

export function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, function (c) {
    return HTML_ESCAPE_MAP[c];
  });
}

function safeName(meeting) {
  return (
    meeting.title.replace(/[^\u0600-\u06FFa-zA-Z0-9-]/g, "").slice(0, 60) +
    "-" +
    meeting.id
  );
}

function participationListHtml(meeting) {
  return meeting.speakerParticipation
    .map(function (p) {
      return "<li>" + escapeHtml(p.speaker) + " - " + p.percentage + "%</li>";
    })
    .join("");
}

function isSectionEnabled(reportSections, key) {
  return !reportSections || reportSections[key] !== false;
}

function extendedAnalysisHtml(meeting, reportSections) {
  var r = meeting.report;
  if (!r) return "";
  var parts = [];

  var e = r.effectivenessScore;
  if (isSectionEnabled(reportSections, "effectivenessScore") && e && e.score !== null && e.score !== undefined) {
    parts.push(
      "<h2>امتیاز اثربخشی جلسه</h2><p><b>" +
        escapeHtml(String(e.score)) +
        "/100</b></p><p>" +
        escapeHtml(e.summary) +
        "</p><ul>" +
        "<li>سرعت تصمیم‌گیری: " +
        escapeHtml(String(e.decisionSpeed != null ? e.decisionSpeed : "-")) +
        "</li>" +
        "<li>شفافیت اقدامات: " +
        escapeHtml(String(e.actionClarity != null ? e.actionClarity : "-")) +
        "</li>" +
        "<li>بهره‌وری زمان: " +
        escapeHtml(String(e.timeEfficiency != null ? e.timeEfficiency : "-")) +
        "</li>" +
        "<li>توازن مشارکت: " +
        escapeHtml(
          String(e.participationBalance != null ? e.participationBalance : "-"),
        ) +
        "</li>" +
        "</ul>",
    );
  }

  if (isSectionEnabled(reportSections, "keyTopics") && r.keyTopics && r.keyTopics.length) {
    parts.push(
      "<h2>موضوعات کلیدی</h2><ul>" +
        r.keyTopics
          .map(function (t) {
            return (
              "<li>" +
              escapeHtml(t.topic) +
              (t.count ? " (" + escapeHtml(String(t.count)) + ")" : "") +
              "</li>"
            );
          })
          .join("") +
        "</ul>",
    );
  }

  if (isSectionEnabled(reportSections, "sentimentBySpeaker") && r.sentimentBySpeaker && r.sentimentBySpeaker.length) {
    parts.push(
      "<h2>احساسات به تفکیک گوینده</h2><ul>" +
        r.sentimentBySpeaker
          .map(function (s) {
            return (
              "<li>" +
              escapeHtml(s.speaker) +
              ": " +
              escapeHtml(s.sentiment) +
              (s.note ? " - " + escapeHtml(s.note) : "") +
              "</li>"
            );
          })
          .join("") +
        "</ul>",
    );
  }

  if (isSectionEnabled(reportSections, "tensionMoments") && r.tensionMoments && r.tensionMoments.length) {
    parts.push(
      "<h2>لحظات تنش</h2><ul>" +
        r.tensionMoments
          .map(function (t) {
            return (
              "<li>" +
              escapeHtml(t.context) +
              " - " +
              escapeHtml(t.description) +
              "</li>"
            );
          })
          .join("") +
        "</ul>",
    );
  }

  var ne = r.namedEntities;
  if (
    isSectionEnabled(reportSections, "namedEntities") &&
    ne &&
    ((ne.people && ne.people.length) ||
      (ne.organizations && ne.organizations.length) ||
      (ne.projects && ne.projects.length) ||
      (ne.dates && ne.dates.length) ||
      (ne.locations && ne.locations.length))
  ) {
    parts.push(
      "<h2>موجودیت‌های نام‌دار (NER)</h2><ul>" +
        (ne.people && ne.people.length
          ? "<li>افراد: " + escapeHtml(ne.people.join("، ")) + "</li>"
          : "") +
        (ne.organizations && ne.organizations.length
          ? "<li>سازمان‌ها: " +
            escapeHtml(ne.organizations.join("، ")) +
            "</li>"
          : "") +
        (ne.projects && ne.projects.length
          ? "<li>پروژه‌ها: " + escapeHtml(ne.projects.join("، ")) + "</li>"
          : "") +
        (ne.dates && ne.dates.length
          ? "<li>تاریخ‌ها: " + escapeHtml(ne.dates.join("، ")) + "</li>"
          : "") +
        (ne.locations && ne.locations.length
          ? "<li>مکان‌ها: " + escapeHtml(ne.locations.join("، ")) + "</li>"
          : "") +
        "</ul>",
    );
  }

  if (isSectionEnabled(reportSections, "glossary") && r.glossary && r.glossary.length) {
    parts.push(
      "<h2>واژه‌نامه</h2><ul>" +
        r.glossary
          .map(function (g) {
            return (
              "<li><b>" +
              escapeHtml(g.term) +
              "</b>: " +
              escapeHtml(g.definition) +
              "</li>"
            );
          })
          .join("") +
        "</ul>",
    );
  }

  var cp = r.conversationPatterns;
  if (isSectionEnabled(reportSections, "conversationPatterns") && cp && (cp.mostQuestionsBy || cp.mostDecisionsBy || cp.notes)) {
    parts.push(
      "<h2>الگوهای گفتگو</h2><ul>" +
        (cp.mostQuestionsBy
          ? "<li>بیشترین سؤال از: " + escapeHtml(cp.mostQuestionsBy) + "</li>"
          : "") +
        (cp.mostDecisionsBy
          ? "<li>بیشترین تصمیم از: " + escapeHtml(cp.mostDecisionsBy) + "</li>"
          : "") +
        (cp.notes ? "<li>" + escapeHtml(cp.notes) + "</li>" : "") +
        "</ul>",
    );
  }

  if (
    isSectionEnabled(reportSections, "agreementsDisagreements") &&
    ((r.agreements && r.agreements.length) ||
    (r.disagreements && r.disagreements.length))
  ) {
    parts.push(
      "<h2>توافقات و اختلافات</h2><ul>" +
        (r.agreements || [])
          .map(function (a) {
            return "<li>✅ " + escapeHtml(a) + "</li>";
          })
          .join("") +
        (r.disagreements || [])
          .map(function (d) {
            return "<li>❌ " + escapeHtml(d) + "</li>";
          })
          .join("") +
        "</ul>",
    );
  }

  if (isSectionEnabled(reportSections, "suggestedAgenda") && r.suggestedAgenda && r.suggestedAgenda.length) {
    parts.push(
      "<h2>دستور جلسه پیشنهادی بعدی</h2><ul>" +
        r.suggestedAgenda
          .map(function (a) {
            return "<li>" + escapeHtml(a) + "</li>";
          })
          .join("") +
        "</ul>",
    );
  }

  return parts.join("");
}

async function getExportOptions() {
  var settings = await settingsStore.getAll();
  return {
    includeFullTranscript: !!settings.includeFullTranscript,
    reportSections: settings.reportSections || null,
  };
}

/**
 * Strategy Pattern: every exporter turns a Meeting into a downloadable Blob.
 */
export class BaseExporter {
  // eslint-disable-next-line no-unused-vars
  async export(meeting) {
    throw new Error("export() must be implemented by subclass");
  }

  download(blob, filename) {
    var url = URL.createObjectURL(blob);
    chrome.downloads.download({ url: url, filename: filename, saveAs: true });
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 60000);
  }
}

export class TxtExporter extends BaseExporter {
  async export(meeting) {
    var opts = await getExportOptions();
    var participation = meeting.speakerParticipation
      .map(function (p) {
        return p.speaker + ": " + p.percentage + "%";
      })
      .join("\n");
    var pieces = [];
    if (opts.includeFullTranscript) pieces.push(meeting.plainTranscript);
    if (participation) pieces.push("--- مشارکت ---\n" + participation);
    pieces.push("mhkarami97.ir");
    var text = pieces.join("\n\n");
    var blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    this.download(blob, safeName(meeting) + ".txt");
  }
}

export class MarkdownExporter extends BaseExporter {
  async export(meeting) {
    var opts = await getExportOptions();
    var markdown = new MeetingReportMarkdownBuilder(meeting, {
      includeFullTranscript: opts.includeFullTranscript,
      reportSections: opts.reportSections,
    }).build();
    var blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    this.download(blob, safeName(meeting) + ".md");
  }
}

/**
 * Produces a Word-openable file using the HTML + MS Office XML namespaces
 * trick, saved with a .doc extension. Avoids bundling a real OOXML/zip
 * writer while still opening cleanly in Microsoft Word / LibreOffice.
 */
export class WordExporter extends BaseExporter {
  async export(meeting) {
    var opts = await getExportOptions();
    var html = this.buildHtml(meeting, opts.includeFullTranscript, opts.reportSections);
    var blob = new Blob(["\ufeff", html], {
      type: "application/msword;charset=utf-8",
    });
    this.download(blob, safeName(meeting) + ".doc");
  }

  buildHtml(meeting, includeFullTranscript, reportSections) {
    var r = meeting.report;
    var decisions = isSectionEnabled(reportSections, "keyDecisions")
      ? ((r && r.keyDecisions) || [])
          .map(function (d) {
            return "<li>" + escapeHtml(d) + "</li>";
          })
          .join("")
      : "";
    var actions = isSectionEnabled(reportSections, "actionItems")
      ? ((r && r.actionItems) || [])
          .map(function (a) {
            return (
              "<li>" +
              escapeHtml(a.description) +
              (a.owner ? " - " + escapeHtml(a.owner) : "") +
              "</li>"
            );
          })
          .join("")
      : "";
    var questions = isSectionEnabled(reportSections, "openQuestions")
      ? ((r && r.openQuestions) || [])
          .map(function (q) {
            return "<li>" + escapeHtml(q) + "</li>";
          })
          .join("")
      : "";
    var risks = isSectionEnabled(reportSections, "risks")
      ? ((r && r.risks) || [])
          .map(function (rk) {
            return "<li>" + escapeHtml(rk) + "</li>";
          })
          .join("")
      : "";
    var sectionsHtml =
      isSectionEnabled(reportSections, "sections") && r && r.sections && r.sections.length
        ? r.sections
            .map(function (s) {
              return "<h3>" + escapeHtml(s.title) + "</h3><p>" + escapeHtml(s.content) + "</p>";
            })
            .join("")
        : "";
    var segmentsHtml = includeFullTranscript
      ? "<h2>رونوشت کامل</h2>" +
        meeting.segments
          .map(function (s) {
            return (
              "<p><b>" +
              escapeHtml(s.speaker) +
              "</b>: " +
              escapeHtml(s.text) +
              "</p>"
            );
          })
          .join("")
      : "";

    return (
      '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">' +
      '<head><meta charset="utf-8">' +
      "</head>" +
      '<body dir="rtl" style="font-family:Vazirmatn,Tahoma,sans-serif">' +
      "<h1>" +
      escapeHtml(meeting.title) +
      "</h1>" +
      extendedAnalysisHtml(meeting, reportSections) +
      (isSectionEnabled(reportSections, "executiveSummary")
        ? "<h2>خلاصه اجرایی</h2><p>" + escapeHtml((r && r.executiveSummary) || "-") + "</p>"
        : "") +
      sectionsHtml +
      (isSectionEnabled(reportSections, "keyDecisions")
        ? "<h2>تصمیمات کلیدی</h2><ul>" + decisions + "</ul>"
        : "") +
      (isSectionEnabled(reportSections, "actionItems")
        ? "<h2>اقدامات</h2><ul>" + actions + "</ul>"
        : "") +
      (isSectionEnabled(reportSections, "openQuestions")
        ? "<h2>سؤالات باز</h2><ul>" + questions + "</ul>"
        : "") +
      (isSectionEnabled(reportSections, "risks")
        ? "<h2>ریسک‌ها</h2><ul>" + risks + "</ul>"
        : "") +
      "<h2>مشارکت گویندگان</h2><ul>" +
      participationListHtml(meeting) +
      "</ul>" +
      segmentsHtml +
      '<hr><p style="font-size:11px;color:#888">AI Meet - mhkarami97.ir</p>' +
      "</body></html>"
    );
  }
}

export class PdfExporter extends BaseExporter {
  async export(meeting) {
    var opts = await getExportOptions();
    var html = this.buildPrintableHtml(meeting, opts.includeFullTranscript, opts.reportSections);
    var blob = new Blob([html], { type: "text/html;charset=utf-8" });
    var blobUrl = URL.createObjectURL(blob);
    var printWindow = window.open(blobUrl, "_blank");
    if (!printWindow) return;
    printWindow.addEventListener("load", async function () {
      printWindow.document.title = meeting.title;
      try {
        if (printWindow.document.fonts && printWindow.document.fonts.ready) {
          await Promise.race([
            printWindow.document.fonts.ready,
            new Promise(function (resolve) {
              setTimeout(resolve, 3000);
            }),
          ]);
        }
      } catch (_e) {
        // Ignore font wait errors and proceed to print
      }
      printWindow.requestAnimationFrame(function () {
        printWindow.focus();
        printWindow.print();
      });
    });
    setTimeout(function () {
      URL.revokeObjectURL(blobUrl);
    }, 60000);
  }

  buildPrintableHtml(meeting, includeFullTranscript, reportSections) {
    var r = meeting.report;
    var decisions = isSectionEnabled(reportSections, "keyDecisions")
      ? ((r && r.keyDecisions) || [])
          .map(function (d) {
            return "<li>" + escapeHtml(d) + "</li>";
          })
          .join("")
      : "";
    var actions = isSectionEnabled(reportSections, "actionItems")
      ? ((r && r.actionItems) || [])
          .map(function (a) {
            return "<li>" + escapeHtml(a.description) + "</li>";
          })
          .join("")
      : "";
    var questions = isSectionEnabled(reportSections, "openQuestions")
      ? ((r && r.openQuestions) || [])
          .map(function (q) {
            return "<li>" + escapeHtml(q) + "</li>";
          })
          .join("")
      : "";
    var risks = isSectionEnabled(reportSections, "risks")
      ? ((r && r.risks) || [])
          .map(function (rk) {
            return "<li>" + escapeHtml(rk) + "</li>";
          })
          .join("")
      : "";
    var sectionsHtml =
      isSectionEnabled(reportSections, "sections") && r && r.sections && r.sections.length
        ? r.sections
            .map(function (s) {
              return "<h3>" + escapeHtml(s.title) + "</h3><p>" + escapeHtml(s.content) + "</p>";
            })
            .join("")
        : "";
    var segmentsHtml = includeFullTranscript
      ? "<h2>رونوشت کامل</h2><div>" +
        meeting.segments
          .map(function (s) {
            return (
              "<p><b>" +
              escapeHtml(s.speaker) +
              "</b>: " +
              escapeHtml(s.text) +
              "</p>"
            );
          })
          .join("") +
        "</div>"
      : "";

    return (
      '<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8">' +
      '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Vazirmatn:wght@400;600;700&display=block">' +
      "<style>*{font-family:'Vazirmatn',Tahoma,sans-serif}body{font-family:'Vazirmatn',Tahoma,sans-serif;padding:32px;line-height:1.8}h1{color:#4c1d95}h2{color:#2563eb;border-bottom:1px solid #eee;padding-bottom:4px}.site-footer{margin-top:24px;padding-top:8px;border-top:1px solid #eee;font-size:11px;color:#888;text-align:center}</style>" +
      "</head><body>" +
      "<h1>" +
      escapeHtml(meeting.title) +
      "</h1>" +
      (isSectionEnabled(reportSections, "executiveSummary")
        ? "<h2>خلاصه اجرایی</h2><p>" + escapeHtml((r && r.executiveSummary) || "-") + "</p>"
        : "") +
      sectionsHtml +
      extendedAnalysisHtml(meeting, reportSections) +
      (isSectionEnabled(reportSections, "keyDecisions")
        ? "<h2>تصمیمات کلیدی</h2><ul>" + decisions + "</ul>"
        : "") +
      (isSectionEnabled(reportSections, "actionItems")
        ? "<h2>اقدامات</h2><ul>" + actions + "</ul>"
        : "") +
      (isSectionEnabled(reportSections, "openQuestions")
        ? "<h2>سؤالات باز</h2><ul>" + questions + "</ul>"
        : "") +
      (isSectionEnabled(reportSections, "risks")
        ? "<h2>ریسک‌ها</h2><ul>" + risks + "</ul>"
        : "") +
      "<h2>مشارکت گویندگان</h2><ul>" +
      participationListHtml(meeting) +
      "</ul>" +
      segmentsHtml +
      '<div class="site-footer">AI Meet - mhkarami97.ir</div>' +
      "</body></html>"
    );
  }
}

export var exporters = {
  txt: new TxtExporter(),
  md: new MarkdownExporter(),
  doc: new WordExporter(),
  pdf: new PdfExporter(),
};
