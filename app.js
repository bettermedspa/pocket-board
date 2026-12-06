(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else {
    root.PocketBoard = api;
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var FORMAT = "1.";
  var UNREADABLE = "This dashboard link can't be read; the bridge sends a new one within a minute.";

  function hashParts(hash) {
    return String(hash || "").split(/[&?#]/).filter(function (p) { return p !== ""; });
  }

  function readParam(hash) {
    var parts = hashParts(hash);
    for (var i = 0; i < parts.length; i++) {
      if (parts[i].indexOf("tgWebApp") === 0) continue;
      if (parts[i].indexOf("h=") === 0) return parts[i].slice(2);
    }
    return null;
  }

  function otherParts(hash) {
    return hashParts(hash).filter(function (p) { return p.indexOf("h=") !== 0; })
      .map(function (p) { return p.split("=")[0]; });
  }

  function fromBase64Url(body) {
    if (!/^[A-Za-z0-9_-]+$/.test(body)) throw new Error("not base64url text");
    var b64 = body.replace(/-/g, "+").replace(/_/g, "/");
    b64 += "===".slice((b64.length + 3) % 4);
    var bin = atob(b64);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  async function inflateRaw(bytes) {
    var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function decodeSnapshot(text) {
    if (typeof text !== "string" || text.indexOf(FORMAT) !== 0) throw new Error("not a version 1 snapshot");
    var raw = await inflateRaw(fromBase64Url(text.slice(FORMAT.length)));
    var snap = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
    if (snap === null || typeof snap !== "object" || Array.isArray(snap)) throw new Error("not a JSON object");
    return snap;
  }

  var LEVEL_CLASS = { red: "red", amber: "amber" };

  function esc(s) {
    return String(s === null || s === undefined ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function ago(seconds) {
    var s = Math.max(0, Number(seconds) || 0);
    if (s < 60) return "now";
    if (s < 3600) return Math.floor(s / 60) + "m";
    if (s < 86400) return Math.floor(s / 3600) + "h";
    return Math.floor(s / 86400) + "d";
  }

  function agoText(seconds) {
    var a = ago(seconds);
    return a === "now" ? "just now" : a + " ago";
  }

  function label(n, title) {
    var t = String(title === null || title === undefined ? "" : title);
    t = t.replace(new RegExp("^(?:P|Project\\s*)?" + Number(n) + "\\b[\\s:.]*", "i"), "").trim();
    return "P" + n + (t ? " " + t : "");
  }

  function fileSize(bytes) {
    var b = Number(bytes) || 0;
    if (b < 1024) return b + " bytes";
    if (b < 1048576) return Math.round(b / 1024) + " KB";
    return (b / 1048576).toFixed(1) + " MB";
  }

  function badge(row) {
    if (typeof row.job !== "number" || typeof row.score !== "number") return '<span class="badge none">no Job</span>';
    var line = typeof row.line === "number" ? row.line : 30;
    var cls = row.score < line ? "pass" : "fail";
    return '<span class="badge ' + cls + '">J' + esc(row.job) + " " + esc(row.score.toFixed(1)) + "%</span>";
  }

  function rowHtml(row, snap) {
    var since = "";
    if (typeof row.since === "number" && typeof snap.at === "number") {
      since = "since " + esc(row.since_hm) + " (" + esc(agoText(snap.at - row.since)) + ")";
    }
    var review = snap.review;
    var opens = row.stage === "ready" && review && review.n === row.n;
    var extra = "";
    if (row.stage === "ready" && !opens) extra = '<div class="hint">Tap Review on its message to load it here</div>';
    var cls = row.stage === "needs_you" ? "row needs" : "row";
    var tag = opens ? '<div class="' + cls + ' open" data-go="review" role="button" tabindex="0">' : '<div class="' + cls + '">';
    return tag + '<div class="rowtop"><span class="rowtitle">' + esc(label(row.n, row.title)) + "</span>" + badge(row) +
      (opens ? '<span class="chev">›</span>' : "") + "</div>" +
      (row.detail ? '<div class="detail">' + esc(row.detail) + "</div>" : "") +
      (since ? '<div class="hint">' + since + "</div>" : "") + extra + "</div>";
  }

  function section(title, rows, snap) {
    if (!rows.length) return "";
    return '<section><h2>' + esc(title) + "</h2>" + rows.map(function (r) { return rowHtml(r, snap); }).join("") + "</section>";
  }

  function renderDashboard(snap, nowSec, folds) {
    var rows = Array.isArray(snap.rows) ? snap.rows : [];
    var by = function (f) { return rows.filter(f); };
    var age = nowSec - snap.at;
    var old = age > 600;
    var head = '<h1>Horizon</h1><div class="asof' + (old ? " old" : "") + '">as of ' + esc(snap.at_hm) + " (" + esc(agoText(age)) +
      ")" + (old ? " old: the bridge may be down" : "") + "</div>";
    var health = Array.isArray(snap.health) ? snap.health : [];
    var hl = health.length ? health.map(function (h) {
      return '<div class="health ' + (LEVEL_CLASS[h.level] || "amber") + '">' + esc(h.text) + "</div>";
    }).join("") : '<div class="health ok">All running</div>';
    var room = by(function (r) { return r.stage === "room"; });
    var roomOpen = !!(folds && folds.room === true);
    var fold = room.length ? '<section><button class="foldbtn" data-fold="room" aria-expanded="' + roomOpen +
      '">Waiting on the data room (' + room.length + ')</button><div class="foldbody' + (roomOpen ? "" : " hidden") +
      '" id="fold-room">' + room.map(function (r) { return rowHtml(r, snap); }).join("") + "</div></section>" : "";
    return head + hl +
      section("Needs you", by(function (r) { return r.stage === "needs_you"; }), snap) +
      section("Ready for Submit", by(function (r) { return r.stage === "ready"; }), snap) +
      section("Running", by(function (r) {
        return r.stage === "job" || r.stage === "filing" || r.stage === "building" || r.stage === "idle";
      }), snap) + fold;
  }

  var TABS = ["statement", "context", "rubric", "rejections", "feedback", "files"];
  var FEEDBACK_PANE = "the problem's Feedback pane on the platform";

  function text(s) { return '<div class="text">' + esc(s) + "</div>"; }

  function line(s) { return s ? '<div class="line">' + esc(s) + "</div>" : ""; }

  function renderEntry(e) {
    var kind = e.kind === "accept" ? "Accept" : "Reject";
    var finding = e.finding ? text(e.finding) : '<div class="hint">Finding text not on record</div>';
    return '<div class="entry"><div class="entryhead">#' + esc(e.n) + " " + kind + " · " +
      esc(e.source ? e.source : "source not on record") + "</div>" +
      '<div class="entrytitle">' + esc(e.title ? e.title : "(no title)") + "</div>" +
      '<div class="label">Finding:</div>' + finding +
      (e.short ? '<div class="hint">(shortened: the full text is in the rejections file in the chat)</div>' : "") +
      '<div class="label">Reply filed:</div>' + text(e.reply) + "</div>";
  }

  // Build 4 (ruling R17): one of the problem's Feedback entries, read-only: its state, title, the gist of the admin's
  // text, the thread's replies in their order, and the package's own reply. Taps on a reply happen on its message in
  // the chat, never here.
  function renderFeedback(e) {
    var body = e.body ? '<div class="label">Entry:</div>' + text(e.body) : "";
    var thread = Array.isArray(e.thread) && e.thread.length ? '<div class="label">Thread:</div>' +
      e.thread.map(function (t) {
        return '<div class="hint">' + esc((t.author || "?") + " · " + (t.age || "?")) + "</div>" + text(t.text);
      }).join("") : "";
    var reply = e.reply ? '<div class="label">Reply (' + (e.as === "reject" ? "reject" : "explain") + "):</div>" +
      text(e.reply) : "";
    return '<div class="entry"><div class="entryhead">' + esc(e.state) + "</div>" +
      '<div class="entrytitle">' + esc(e.title ? e.title : "(no title)") + "</div>" + body + thread + reply + "</div>";
  }

  // What the size budget cut from the Feedback entries (the review's feedback_cut), said at the top of the tab: a whole
  // entry text cut to its gist (the final review's P7), and the thread replies and gists left out.
  function feedbackCut(cut) {
    var shortened = cut && typeof cut.shortened === "number" ? cut.shortened : 0;
    var replies = cut && typeof cut.replies === "number" ? cut.replies : 0;
    var gists = cut && typeof cut.gists === "number" ? cut.gists : 0;
    if (!shortened && !replies && !gists) return "";
    var said = [], parts = [];
    if (shortened) said.push(shortened + (shortened === 1 ? " entry text is cut to its" : " entry texts are cut to their") +
      " first 300 characters");
    if (replies) parts.push(replies + (replies === 1 ? " thread reply" : " thread replies"));
    if (gists) parts.push(gists + (gists === 1 ? " entry text" : " entry texts"));
    if (parts.length) said.push(parts.join(" and ") + (replies + gists === 1 ? " is" : " are") + " left out");
    var one = shortened + replies + gists === 1;
    return '<div class="hint note">' + esc("To fit the phone view, " + said.join(", and ") + ": read " + (one ? "it" : "them") +
      (shortened ? " whole" : "") + " on " + FEEDBACK_PANE) + "</div>";
  }

  function renderReview(snap, nowSec, tab) {
    var r = snap.review;
    if (!r) return '<p class="hint">No review is loaded.</p>';
    var rubric = Array.isArray(r.rubric) ? r.rubric : [];
    var entries = Array.isArray(r.entries) ? r.entries : [];
    var files = Array.isArray(r.files) ? r.files : [];
    var feedback = Array.isArray(r.feedback_entries) ? r.feedback_entries : [];
    var shown = TABS.filter(function (t) { return t !== "feedback" || feedback.length > 0; });
    var names = { statement: "Statement", context: "Context", rubric: "Rubric (" + rubric.length + ")",
      rejections: "Rejections (" + entries.length + ")", feedback: "Feedback (" + feedback.length + ")",
      files: "Files (" + files.length + ")" };
    var cur = shown.indexOf(tab) >= 0 ? tab : "statement";
    var body;
    if (cur === "statement") body = text(r.ps);
    else if (cur === "context") body = text(r.context);
    else if (cur === "rubric") {
      body = rubric.map(function (i) {
        return '<div class="item"><span class="hint">' + esc(i.n) + ". (" + esc(i.weight) + ")</span>" + text(i.text) + "</div>";
      }).join("");
    } else if (cur === "rejections") {
      // The review's note (autopilot.bundle_note): a filing's reply that can't be read, so boxes are missing here.
      body = (r.note ? '<div class="hint note">' + esc(r.note) + "</div>" : "") + entries.map(renderEntry).join("");
    } else if (cur === "feedback") {
      body = feedbackCut(r.feedback_cut) + feedback.map(renderFeedback).join("");
    } else {
      body = '<div class="hint">In the chat, under ' + esc("P" + r.n + "'s") + " Ready message</div>" + files.map(function (f) {
        return '<div class="file">' + esc(f.name + "  " + fileSize(f.size) + "  " +
          (f.role === "ground truth" ? "Ground Truth" : "created data file")) + "</div>";
      }).join("");
    }
    var tabs = shown.map(function (t) {
      return '<button class="tab' + (t === cur ? " on" : "") + '" data-tab="' + t + '">' + esc(names[t]) + "</button>";
    }).join("");
    var score = typeof r.job === "number" ? "Job " + r.job + (r.score_text ? ": " + r.score_text : "") : "";
    return '<button class="back" data-go="dashboard">Dashboard</button><h1>' + esc(label(r.n, r.title)) + "</h1>" +
      line("Filing " + (r.filed === null || r.filed === undefined ? "" : r.filed)) + line(score) + line(r.checklist ? "Checklist " + r.checklist : null) + line(r.qa) +
      line(r.feedback) + line(r.ai) + line(r.state) +
      '<div class="tabs">' + tabs + '</div><div class="tabbody">' + body + "</div>" +
      '<div class="foot">' + esc("To submit: close this and tap Submit on P" + r.n + "'s message (filing " + r.filed + ").") +
      '</div><button class="close" data-close>Close</button>';
  }

  function startView(snap, nowSec) {
    return snap && snap.review && typeof snap.open_review_until === "number" && nowSec < snap.open_review_until ?
      "review" : "dashboard";
  }

  function el(tag, text, cls) {
    var node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  }

  function drawMessage(app, text) {
    app.textContent = "";
    app.appendChild(el("p", text, "hint"));
  }

  function drawProbe(app, snap, linkLength, parts, scheme) {
    app.textContent = "";
    app.appendChild(el("h1", "Decoded OK"));
    var list = el("dl", undefined, "card");
    [["Mark", String(snap.mark)], ["Sent at", String(snap.at_hm)], ["Link length", String(linkLength)],
     ["Other # parts", parts.length ? parts.join(", ") : "none"], ["Color scheme", String(scheme)]]
      .forEach(function (row) {
        list.appendChild(el("dt", row[0]));
        list.appendChild(el("dd", row[1]));
      });
    app.appendChild(list);
  }

  function drawViews(app, snap, tg) {
    var state = { view: startView(snap, Date.now() / 1000), tab: "statement", folds: {} };
    function draw() {
      var now = Date.now() / 1000;
      app.innerHTML = state.view === "review" ? renderReview(snap, now, state.tab) : renderDashboard(snap, now, state.folds);
      if (tg && tg.BackButton) {
        if (state.view === "review") tg.BackButton.show(); else tg.BackButton.hide();
      }
    }
    function toDashboard() { state.view = "dashboard"; draw(); }
    function redraw() { if (!document.hidden) draw(); }
    setInterval(redraw, 60000);
    document.addEventListener("visibilitychange", redraw);
    app.addEventListener("click", function (ev) {
      var node = ev.target && ev.target.closest ? ev.target.closest("[data-go],[data-tab],[data-fold],[data-close]") : null;
      if (!node) return;
      if (node.hasAttribute("data-close")) {
        if (tg && tg.close) tg.close();
      } else if (node.hasAttribute("data-tab")) {
        state.tab = node.getAttribute("data-tab");
        draw();
      } else if (node.hasAttribute("data-fold")) {
        var name = node.getAttribute("data-fold");
        state.folds[name] = !state.folds[name];
        draw();
      } else if (node.getAttribute("data-go") === "review") {
        state.view = "review";
        state.tab = "statement";
        draw();
      } else {
        toDashboard();
      }
    });
    if (tg && tg.BackButton) tg.BackButton.onClick(toDashboard);
    draw();
  }

  async function start() {
    var tg = window.Telegram && window.Telegram.WebApp;
    if (tg) {
      tg.ready();
      tg.expand();
    }
    var app = document.getElementById("app");
    var hash = window.location.hash;
    var param = readParam(hash);
    try {
      if (param === null) throw new Error("no h parameter");
      var snap = await decodeSnapshot(param);
      if (snap.probe === true) {
        drawProbe(app, snap, window.location.href.length, otherParts(hash), tg ? tg.colorScheme : "unknown");
      } else {
        drawViews(app, snap, tg);
      }
    } catch (e) {
      drawMessage(app, UNREADABLE);
    }
  }

  if (typeof window !== "undefined" && typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", start);
    } else {
      start();
    }
  }

  return { readParam: readParam, decodeSnapshot: decodeSnapshot, esc: esc, ago: ago, renderDashboard: renderDashboard,
           renderReview: renderReview, startView: startView };
});
