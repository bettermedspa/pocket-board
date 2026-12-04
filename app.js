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

  return { readParam: readParam, decodeSnapshot: decodeSnapshot };
});
