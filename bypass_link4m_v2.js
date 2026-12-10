// ==UserScript==
// @name         KHANGMODS
// @namespace    https://link4m.local
// @version      1.0.0
// @description  Bypass Link4m - deobfuscated version
// @match        *://*/*
// @grant        GM_info
// @grant        GM_xmlhttpRequest
// @grant        GM.xmlHttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_setClipboard
// @connect      *
// @run-at       document-end
// ==/UserScript==

(function () {
  "use strict";

  /* ============================================================
   *  HẰNG SỐ
   * ============================================================ */
  const MAX_RETRY       = 5;
  const WAIT_GUIDE_MS   = 60000;
  const WAIT_H4_MS      = 10000;
  const WAIT_LOAD_MS    = 30000;
  const DEFAULT_TIMEOUT = 100000;
  const RECAPTCHA_WAIT  = 300000;
  const DEFAULT_DOMAIN  = "https://s1.link4m.app";

  /* ============================================================
   *  TRẠNG THÁI
   * ============================================================ */
  let originalUrl   = "";
  let currentUrl    = "";
  let wantGoogleRef = false;
  let isRunning     = false;
  let isOcrRunning  = false;
  let isReady       = false;

  let statusText  = "Đang khởi tạo…";
  let statusClass = "";
  let spinOn      = true;
  let countdowns  = {};
  let countdownSeq = 0;

  const ui = {
    root: null, panel: null, fab: null,
    status: null, statusText: null, spin: null,
    input: null, go: null, urlwrap: null,
    store: null, server: null,
    result: null, rurl: null, rCopy: null, rOpen: null,
    cdFill: null, notice: null, iform: null,
    open: true,
  };

  /* ============================================================
   *  TIỆN ÍCH CHUNG
   * ============================================================ */
  function truncate(s, n = 80) {
    if (!s) return "";
    s = String(s);
    return s.length > n ? s.slice(0, n) + "…" : s;
  }

  function normalizeError(e) {
    if (e == null) return "";
    if (typeof e === "string") return e === "[object Object]" ? "lỗi không xác định" : e;
    if (typeof e.message === "string" && e.message) return e.message;
    if (typeof e === "object") {
      const parts = [];
      if (e.status && e.status !== 0) parts.push("HTTP " + e.status);
      if (typeof e.error === "string" && e.error && e.error.toLowerCase() !== "error") parts.push(e.error);
      if (e.statusText && String(e.statusText).toLowerCase() !== "error") parts.push(String(e.statusText));
      if (!parts.length && e.status === 0) parts.push("lỗi mạng");
      if (!parts.length && e.responseText) parts.push(truncate(String(e.responseText), 100));
      if (!parts.length) {
        try {
          const j = JSON.stringify(e);
          if (j && j.length > 2) parts.push(truncate(j, 120));
        } catch {}
      }
      if (parts.length) return parts.join(" · ");
    }
    const s = String(e);
    return s === "[object Object]" ? "lỗi không xác định" : truncate(s, 120);
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;",
    }[c]));
  }

  /* ============================================================
   *  UI STATE
   * ============================================================ */
  function setStatus(text, spin, cls) {
    statusText = String(text || "");
    statusClass = cls || "";
    if (typeof spin === "boolean") spinOn = spin;
    renderStatus();
  }

  function renderStatus() {
    if (!ui.statusText) return;
    if (ui.spin) ui.spin.className = "spin" + (spinOn ? " on" : "");

    const now = Date.now();
    let nearest = null;
    for (const id in countdowns) {
      const c = countdowns[id];
      if (!nearest || c.end < nearest.end) nearest = c;
    }

    if (nearest) {
      const sec = Math.max(0, Math.ceil((nearest.end - now) / 1000));
      const label = sec >= 60 ? Math.floor(sec / 60) + ":" + ("0" + (sec % 60)).slice(-2) : sec + "s";
      ui.statusText.className = "";
      const html = (nearest.label ? escapeHtml(nearest.label) + " " : "") +
        '<span class="cd' + (sec <= 10 ? " urgent" : "") + '"><i class="cddot"></i>' + label + "</span>";
      if (ui.statusText.innerHTML !== html) ui.statusText.innerHTML = html;
      if (ui.cdFill) {
        ui.cdFill.style.width = (nearest.dur ? Math.max(0, Math.min(100, (1 - (nearest.end - now) / nearest.dur) * 100)) : 0) + "%";
      }
    } else {
      if (ui.cdFill) ui.cdFill.style.width = "0%";
      ui.statusText.className = "stx" + (statusClass ? " " + statusClass : "");
      ui.statusText.textContent = statusText;
    }
  }

  function showResult(url) {
    if (!ui.result || !ui.rurl) return;
    ui.rurl.textContent = url;
    ui.result.classList.add("on");
  }
  function hideResult() {
    if (ui.result) ui.result.classList.remove("on");
    if (ui.rurl) ui.rurl.textContent = "";
  }
  function showNotice() { if (ui.notice) ui.notice.classList.add("on"); }
  function hideNotice() { if (ui.notice) ui.notice.classList.remove("on"); }

  function setInputVisible(visible) {
    if (ui.urlwrap) ui.urlwrap.style.display = visible ? "" : "none";
    if (ui.go) ui.go.style.display = visible ? "" : "none";
  }

  function refreshControls() {
    if (!ui.input || !ui.go) return;
    const disabled = isRunning || isOcrRunning || !isReady;
    ui.input.disabled = disabled;
    ui.go.disabled = disabled;
    ui.go.textContent = isRunning ? "Đang chạy…" : isOcrRunning ? "Đang OCR…" : "Bắt đầu";
  }

  function togglePanel(open) {
    ui.open = !!open;
    if (ui.panel) ui.panel.style.display = ui.open ? "" : "none";
    if (ui.fab) ui.fab.style.display = ui.open ? "none" : "";
  }

  /* ============================================================
   *  CLIPBOARD
   * ============================================================ */
  function copyToClipboard(text) {
    const done = (ok) => setStatus(ok ? "✓ Đã copy" : "✗ Copy thất bại", false, ok ? "ok" : "err");
    function fallback() {
      try {
        if (typeof GM_setClipboard === "function") {
          GM_setClipboard(text);
          return done(true);
        }
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.cssText = "position:fixed;opacity:0";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        done(ok);
      } catch { done(false); }
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => done(true), fallback);
        return;
      }
    } catch {}
    fallback();
  }

  /* ============================================================
   *  VALIDATE URL
   * ============================================================ */
  function parseTargetUrl(input) {
    let raw = (input || "").trim();
    if (!raw) return { err: "empty" };
    if (!/^[a-zA-Z][a-zA-Z0-9+.\-]*:\/\//.test(raw)) raw = "https://" + raw;
    let u;
    try { u = new URL(raw); } catch { return { err: "invalid" }; }
    if (u.protocol === "http:") u.protocol = "https:";
    if (u.protocol !== "https:" || !u.hostname) return { err: "invalid" };
    if (/^([a-z0-9\-]+\.)*link4m\.(com|net|org)$/i.test(u.hostname)) return { err: "link4m" };
    return { url: u.href };
  }

  /* ============================================================
   *  WAIT / ONLINE
   * ============================================================ */
  function waitWithCountdown(ms, label) {
    let id = null;
    if (label) {
      id = "cd" + (++countdownSeq);
      countdowns[id] = { label, end: Date.now() + ms, dur: Math.max(1, ms) };
    }
    return new Promise((resolve) => {
      let deadline = Date.now() + ms;
      let done = false;
      let timer = null;
      function finish() {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        document.removeEventListener("visibilitychange", onResume);
        window.removeEventListener("focus", onResume);
        resolve();
      }
      function tick() {
        if (done) return;
        const remain = deadline - Date.now();
        if (remain <= 0) return finish();
        timer = setTimeout(tick, Math.min(remain, 250));
      }
      function onResume() {
        if (done || document.hidden) return;
        if (timer) { clearTimeout(timer); timer = null; }
        tick();
      }
      document.addEventListener("visibilitychange", onResume);
      window.addEventListener("focus", onResume);
      tick();
    }).then((v) => {
      if (id) delete countdowns[id];
      return v;
    });
  }

  function waitForOnline(ms) {
    if (navigator.onLine) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      function onOnline() {
        if (done) return;
        done = true;
        window.removeEventListener("online", onOnline);
        clearTimeout(t);
        resolve();
      }
      const t = setTimeout(onOnline, Math.max(1, ms || 0));
      window.addEventListener("online", onOnline);
    });
  }

  /* ============================================================
   *  REQUEST WRAPPER
   * ============================================================ */
  function getOrigin() {
    try { return new URL(currentUrl).origin; } catch { return currentUrl.replace(/\/.*$/, ""); }
  }
  function getOriginSlash() { return getOrigin() + "/"; }

  function baseHeaders() {
    return {
      accept: "*/*",
      "accept-language": "vi,en;q=0.9,en-US;q=0.8",
      "cache-control": "no-cache",
      pragma: "no-cache",
      referer: getOriginSlash(),
    };
  }
  function postHeaders() { return { ...baseHeaders(), "content-type": "application/x-www-form-urlencoded" }; }

  function fetchRequest(opts) {
    return fetch(opts.url, {
      method: opts.method || "GET",
      headers: opts.headers || {},
      body: opts.data,
      credentials: opts.withCredentials ? "include" : "omit",
    }).then((res) => {
      if (opts.responseType === "arraybuffer") {
        return res.arrayBuffer().then((buf) => ({ status: res.status, response: buf, finalUrl: res.url || opts.url }));
      }
      return res.text().then((text) => ({ status: res.status, responseText: text, finalUrl: res.url || opts.url }));
    });
  }

  function request(url, options) {
    options = Object.assign({}, options);
    if (options.method) options.method = String(options.method).toUpperCase();
    options.url = url;
    if (options.withCredentials === undefined) options.withCredentials = false;
    if (options.timeout === undefined) options.timeout = DEFAULT_TIMEOUT;

    function viaGM(invoke) {
      return new Promise((resolve, reject) => {
        invoke(Object.assign({}, options, {
          onload: resolve,
          onerror: (e) => reject(new Error(normalizeError(e) || "lỗi mạng")),
          ontimeout: () => reject(new Error("hết thời gian chờ (" + options.timeout / 1000 + "s)")),
          onabort: () => reject(new Error("request bị hủy")),
        }));
      });
    }
    if (typeof GM !== "undefined" && typeof GM.xmlHttpRequest === "function") {
      return viaGM((o) => { const p = GM.xmlHttpRequest(o); if (p && typeof p.catch === "function") p.catch(() => {}); });
    }
    if (typeof GM_xmlhttpRequest === "function") return viaGM((o) => GM_xmlhttpRequest(o));
    return fetchRequest(options);
  }

  /* ============================================================
   *  DOMAIN DETECTION
   * ============================================================ */
  const TLDS = ["com.vn","net.vn","edu.vn","org.vn","gov.vn","info.vn","pro.vn","ac.vn","health.vn","name.vn","co.uk","org.uk","com.au","com.sg","com.my","com.ph","co.jp","co.kr","co.id","co.th","com.br","vn","com","net","org","io","info","co","me","xyz","app","dev","top","site","online","store","club","pro","tv","cc","gg","asia","biz","us","uk","ca","de","jp","kr","sg","id","th","my","ph","lat","icu","fun","space","tech","website","lol","click","link","live","news","blog","shop","vip","win","work","world","zone","ai","to","sh","fm","ly","gl","it","es","fr","ru","br","in","au","nl","se","no","pl","cz","ch","at","be","dk","fi","gr","hk","tw","nz","za","mx","ar","cl","pe","ve","ua","ro","hu","tr","sa","ae","pk","bd","lk","np","mm","kh","la","bn","mobi","name","page","life","today","cloud","digital","media","network","systems","solutions","services","games","game","apk","download"];
  const TLD_SET = {};
  for (const t of TLDS) TLD_SET[t] = true;

  const SYSTEM_DOMAIN_RE = /^(?:www\.)?(?:google\.[a-z.]+|link4m\.[a-z.]+|gstatic\.com|googleapis\.com|googleusercontent\.com|cloudflare\.com|youtube\.com|youtu\.be|facebook\.com|fb\.com|chrome\.google\.com|android\.com|apple\.com|microsoft\.com|w3\.org|schema\.org|example\.com)$/i;

  function isSystemDomain(host) {
    if (!host) return true;
    host = String(host).toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
    if (SYSTEM_DOMAIN_RE.test(host)) return true;
    if (/link4m|google|gstatic|recaptcha|cloudflare/i.test(host)) return true;
    return false;
  }

  function isValidDomain(domain) {
    if (!domain) return false;
    const d = String(domain).toLowerCase().replace(/^\.+|\.+$/g, "");
    const parts = d.split(".");
    if (parts.length < 2) return false;
    for (const p of parts) { if (!p || !/^[a-z0-9-]+$/.test(p) || /^-|-$/.test(p)) return false; }
    const last2 = parts.slice(-2).join(".");
    const last1 = parts[parts.length - 1];
    if (TLD_SET[last2]) return parts.length >= 3 && parts[parts.length - 3].length >= 2;
    if (TLD_SET[last1]) return parts[parts.length - 2].length >= 2;
    return false;
  }

  /* ============================================================
   *  EXTRACT DOMAIN FROM GUIDE / IMAGE
   * ============================================================ */
  function extractFromGuide(root) {
    const out = { directDomains: [], masks: [] };
    if (!root) return out;
    const text = (root.innerText || root.textContent || "").replace(/\s+/g, " ");
    const step3 = text.match(/Bước\s*3\s*[:.\-]?([\s\S]*?)(?:Bước\s*4|$)/i);
    const sources = [];
    if (step3 && step3[1]) sources.push(step3[1]);
    sources.push(text);
    const seenMask = {}, seenDirect = {};
    for (let i = 0; i < sources.length; i++) {
      const src = sources[i];
      const maskRe = /(?:https?:\/\/)?([a-z0-9.\-]*\*+[a-z0-9.*\-]*\.[a-z]{2,}(?:\.[a-z]{2,})?)/gi;
      let m;
      while ((m = maskRe.exec(src)) !== null) {
        const raw = m[1].toLowerCase().replace(/^www\./, "").replace(/^\.+|\.+$/g, "");
        if (seenMask[raw]) continue;
        seenMask[raw] = true;
        const firstStar = raw.indexOf("*");
        const lastStar = raw.lastIndexOf("*");
        const prefix = raw.slice(0, firstStar);
        const suffix = raw.slice(lastStar + 1);
        const regexStr = "^" + raw.split(/\*+/).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[a-z0-9.-]+") + "$";
        try { out.masks.push({ raw, prefix, suffix, regex: new RegExp(regexStr, "i") }); } catch {}
      }
      if (i === 0 && out.masks.length === 0) {
        const domRe = /(?:https?:\/\/)?((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}(?:\.[a-z]{2,})?)\b/gi;
        let d;
        while ((d = domRe.exec(src)) !== null) {
          const dom = d[1].toLowerCase().replace(/^www\./, "");
          if (!seenDirect[dom] && isValidDomain(dom) && !isSystemDomain(dom)) {
            seenDirect[dom] = true;
            out.directDomains.push(dom);
          }
        }
      }
    }
    return out;
  }

  function collectImages(root) {
    const list = [], seen = {};
    function add(url, priority, el) {
      if (!url || typeof url !== "string") return;
      let u = url.trim();
      if (!u || /^about:|^javascript:/i.test(u)) return;
      if (/^\/\//.test(u)) u = "https:" + u;
      else if (/^\//.test(u)) u = location.origin + u;
      if (!/^https?:\/\/|^data:image\/|^blob:/i.test(u)) return;
      if (/google|gstatic|recaptcha|logo|icon|avatar|favicon|banner|spinner|loading|\.svg(?:\?|$)/i.test(u)) return;
      if (seen[u]) { if (priority < seen[u].priority) seen[u].priority = priority; return; }
      const item = { url: u, priority, el: el || null };
      seen[u] = item;
      list.push(item);
    }

    if (root) {
      const imgs = root.querySelectorAll("img");
      for (let i = 0; i < imgs.length; i++) {
        const img = imgs[i];
        const src = img.currentSrc || img.src || img.getAttribute("data-src") || img.getAttribute("data-lazy-src") || img.getAttribute("data-original") || "";
        if (!src) continue;
        let prio = 20 + i;
        if (/\/uploads\/advertiser\//i.test(src) || /img\.link4m\./i.test(src)) prio = /\/1_[^\/]+\.[a-z]+$/i.test(src) ? 1 : 5 + i;
        let label = "";
        try {
          const parent = img.parentElement;
          const prev = img.previousElementSibling || (parent ? parent.previousElementSibling : null);
          if (prev) label = prev.textContent || "";
        } catch {}
        if (/Bước\s*3|website|trang\s*web/i.test(label)) prio = Math.min(prio, 2);
        add(src, prio, img);
      }
      const canvases = root.querySelectorAll("canvas");
      for (let i = 0; i < canvases.length; i++) {
        try {
          const cv = canvases[i];
          if (cv.width > 80 && cv.height > 25) {
            const data = cv.toDataURL("image/png");
            if (data && data.length > 200) add(data, 3 + i, null);
          }
        } catch {}
      }
      const all = root.querySelectorAll("*");
      for (let i = 0; i < all.length; i++) {
        try {
          const bg = window.getComputedStyle(all[i]).backgroundImage || "";
          const m = bg.match(/url\(["']?([^"')]+)["']?\)/i);
          if (m && m[1]) {
            const u = m[1];
            const prio = /\/1_[^\/]+\.[a-z]+$/i.test(u) ? 2 : 15 + i;
            add(u, prio, null);
          }
        } catch {}
      }
    }

    try {
      if (window.performance && typeof performance.getEntriesByType === "function") {
        const res = performance.getEntriesByType("resource") || [];
        for (let i = 0; i < res.length; i++) {
          const name = res[i] && res[i].name ? String(res[i].name) : "";
          if (!name) continue;
          if (/\/uploads\/advertiser\/|img\.link4m\./i.test(name) && /\.(?:jpe?g|png|webp|gif|bmp)(?:\?|$)/i.test(name)) {
            const prio = /\/1_[^\/]+\.[a-z]+(?:\?|$)/i.test(name) ? 1 : 8 + i;
            add(name, prio, null);
          }
        }
      }
    } catch {}
    list.sort((a, b) => a.priority - b.priority);
    return list;
  }

  async function waitForImages(root, timeout) {
    const start = Date.now();
    const limit = timeout || 6000;
    while (Date.now() - start < limit) {
      const container = document.getElementById("advertise-html-wrapper") || root;
      const imgs = collectImages(container);
      if (imgs.length > 0) return imgs;
      await waitWithCountdown(300);
    }
    return collectImages(document.getElementById("advertise-html-wrapper") || root);
  }

  /* ============================================================
   *  OCR
   * ============================================================ */
  function bufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let str = "";
    const chunk = 0x2000;
    for (let i = 0; i < bytes.length; i += chunk) {
      str += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(str);
  }

  async function loadImageAsDataUrl(img) {
    const src = img.url;
    if (/^data:image\//i.test(src)) return src;
    try {
      const res = await request(src, {
        method: "GET",
        responseType: "arraybuffer",
        timeout: 15000,
        headers: { accept: "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8", referer: location.href },
      });
      if (res && res.response && res.response.byteLength > 100) {
        let mime = "image/jpeg";
        if (/\.png(?:\?|$)/i.test(src)) mime = "image/png";
        else if (/\.webp(?:\?|$)/i.test(src)) mime = "image/webp";
        return "data:" + mime + ";base64," + bufferToBase64(res.response);
      }
    } catch {}
    if (img.el && img.el.complete && img.el.naturalWidth > 0) {
      try {
        const cv = document.createElement("canvas");
        cv.width = img.el.naturalWidth;
        cv.height = img.el.naturalHeight;
        cv.getContext("2d").drawImage(img.el, 0, 0);
        return cv.toDataURL("image/png");
      } catch {}
    }
    return null;
  }

  function makeVariants(dataUrl) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = function () {
        try {
          const w = img.naturalWidth || img.width || 600;
          const h = img.naturalHeight || img.height || 150;
          const out = [];
          const scale = w < 900 ? 2 : 1;
          const cv = document.createElement("canvas");
          cv.width = Math.round(w * scale);
          cv.height = Math.round(h * scale);
          const ctx = cv.getContext("2d");
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, cv.width, cv.height);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = "high";
          try { ctx.filter = "contrast(1.25) brightness(1.02)"; } catch {}
          ctx.drawImage(img, 0, 0, cv.width, cv.height);
          out.push(cv.toDataURL("image/jpeg", 0.92));
          if (h >= 70) {
            const cropH = Math.round(h * 0.6);
            const cv2 = document.createElement("canvas");
            cv2.width = Math.round(w * 2.5);
            cv2.height = Math.round(cropH * 2.5);
            const c2 = cv2.getContext("2d");
            c2.fillStyle = "#ffffff";
            c2.fillRect(0, 0, cv2.width, cv2.height);
            c2.imageSmoothingEnabled = true;
            c2.imageSmoothingQuality = "high";
            try { c2.filter = "contrast(1.35)"; } catch {}
            c2.drawImage(img, 0, 0, w, cropH, 0, 0, cv2.width, cv2.height);
            out.push(cv2.toDataURL("image/jpeg", 0.92));
          }
          out.push(dataUrl);
          resolve(out);
        } catch { resolve([dataUrl]); }
      };
      img.onerror = () => resolve([dataUrl]);
      img.src = dataUrl;
    });
  }

  async function ocrSpace(base64, engine, apikey) {
    const params = new URLSearchParams();
    params.set("base64Image", base64);
    params.set("language", "eng");
    params.set("isOverlayRequired", "false");
    params.set("scale", "true");
    params.set("OCREngine", String(engine || 2));
    params.set("detectOrientation", "false");
    const res = await request("https://api.ocr.space/parse/image", {
      method: "POST",
      timeout: 18000,
      headers: { apikey: apikey || "helloworld", "content-type": "application/x-www-form-urlencoded" },
      data: params.toString(),
    });
    if (!res || !res.responseText) return "";
    const j = JSON.parse(res.responseText);
    if (!j || !Array.isArray(j.ParsedResults)) return "";
    const parts = [];
    for (const r of j.ParsedResults) { if (r && r.ParsedText) parts.push(r.ParsedText); }
    return parts.join("\n").trim();
  }

  let tesseractPromise = null;
  function loadTesseract() {
    if (typeof window.Tesseract !== "undefined") return Promise.resolve(window.Tesseract);
    if (tesseractPromise) return tesseractPromise;
    tesseractPromise = new Promise((resolve) => {
      const s = document.createElement("script");
      s.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";
      s.onload = () => resolve(window.Tesseract || null);
      s.onerror = () => resolve(null);
      (document.head || document.documentElement).appendChild(s);
    });
    return tesseractPromise;
  }

  async function ocrTesseract(dataUrl) {
    try {
      const T = await loadTesseract();
      if (!T || typeof T.recognize !== "function") return "";
      const r = await T.recognize(dataUrl, "eng");
      return r && r.data && r.data.text ? String(r.data.text).trim() : "";
    } catch { return ""; }
  }

  function levenshtein(a, b) {
    a = String(a || "").toLowerCase();
    b = String(b || "").toLowerCase();
    const la = a.length, lb = b.length;
    const dp = [];
    for (let i = 0; i <= la; i++) {
      dp[i] = [i];
      for (let j = 1; j <= lb; j++) dp[i][j] = i === 0 ? j : 0;
    }
    for (let i = 1; i <= la; i++) {
      for (let j = 1; j <= lb; j++) {
        dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
      }
    }
    return dp[la][lb];
  }

  function pickDomainFromText(rawText, guide) {
    if (!rawText) return null;
    const masks = guide && guide.masks ? guide.masks : [];
    const text = String(rawText)
      .replace(/https?\s*:\s*\/\s*\//gi, "https://")
      .replace(/([a-z0-9])\s*[,\uff0c]\s*(com\.vn|net\.vn|edu\.vn|org\.vn|vn|com|net|org|io|info|co|me|xyz|app|dev|top|site|online|store|club|pro|tv|cc|gg|asia|biz)\b/gi, "$1.$2")
      .replace(/([a-z0-9])\s+\.\s+(com\.vn|net\.vn|edu\.vn|org\.vn|vn|com|net|org|io|info|co|me|xyz|app|dev|top|site|online|store|club|pro|tv|cc|gg|asia|biz)\b/gi, "$1.$2")
      .replace(/([a-z0-9])\.\s+(com\.vn|net\.vn|edu\.vn|org\.vn|vn|com|net|org|io|info|co|me|xyz|app|dev|top|site|online|store|club|pro|tv|cc|gg|asia|biz)\b/gi, "$1.$2")
      .replace(/([a-z0-9])\s+\.(com\.vn|net\.vn|edu\.vn|org\.vn|vn|com|net|org|io|info|co|me|xyz|app|dev|top|site|online|store|club|pro|tv|cc|gg|asia|biz)\b/gi, "$1.$2");

    const candidates = {};
    function addCandidate(raw, score) {
      if (!raw) return;
      const dom = String(raw).toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[\/›><"'(),;:\s].*$/, "").replace(/^\.+|\.+$/g, "");
      if (!dom || dom.length < 4) return;
      if (!isValidDomain(dom) || isSystemDomain(dom)) return;
      if (!candidates[dom]) candidates[dom] = { domain: dom, score: 0, count: 0 };
      candidates[dom].count++;
      candidates[dom].score += score || 10;
      for (const m of masks) {
        if (m.regex && m.regex.test(dom)) candidates[dom].score += 1000;
        else if (m.suffix && dom.slice(-m.suffix.length) === m.suffix) {
          candidates[dom].score += 60;
          if (m.prefix && dom.indexOf(m.prefix) === 0) candidates[dom].score += 500;
        }
      }
    }

    const urlRe = /https?:\/\/([a-z0-9][a-z0-9.\-]{1,61}\.[a-z]{2,}(?:\.[a-z]{2,})?)/gi;
    let m;
    while ((m = urlRe.exec(text)) !== null) addCandidate(m[1], 50);

    const lines = text.split(/\r?\n/);
    const domRe = /\b((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}(?:\.[a-z]{2,})?)\b/gi;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i], base = i < 3 ? 30 : 15;
      domRe.lastIndex = 0;
      while ((m = domRe.exec(line)) !== null) addCandidate(m[1], base);
    }

    for (const mask of masks) {
      const prefix = mask.prefix || "", suffix = mask.suffix || "";
      const suffixNoDot = suffix.replace(/^\./, "");
      for (const dom in candidates) {
        if (suffix && dom.slice(-suffix.length) === suffix && prefix.length >= 3) {
          const domPrefix = dom.slice(0, prefix.length);
          const dist = levenshtein(domPrefix, prefix);
          if (dist > 0 && dist <= 2) {
            addCandidate(prefix + dom.slice(prefix.length), 800);
          }
        }
      }
      if (prefix.length >= 3 && suffixNoDot.length >= 2) {
        const wordRe = /\b([a-z0-9-]{5,40})\b/gi;
        let w;
        while ((w = wordRe.exec(text)) !== null) {
          const word = w[1].toLowerCase();
          if (word.length > prefix.length + suffixNoDot.length && word.slice(-suffixNoDot.length) === suffixNoDot) {
            const wordPrefix = word.slice(0, prefix.length);
            if (wordPrefix === prefix || (prefix.length >= 4 && levenshtein(wordPrefix, prefix) <= 1)) {
              const mid = word.slice(prefix.length, word.length - suffixNoDot.length);
              if (/^[a-z0-9-]+$/.test(mid)) addCandidate(prefix + mid + "." + suffixNoDot, 700);
            }
          }
        }
      }
    }

    let best = null;
    for (const dom in candidates) {
      const c = candidates[dom];
      if (!best || c.score > best.score) best = c;
    }
    return best ? best.domain : null;
  }

  async function ocrImage(img, guide) {
    const dataUrl = await loadImageAsDataUrl(img);
    if (!dataUrl) return null;
    const variants = await makeVariants(dataUrl);
    const apiKeys = ["helloworld", "K89899142388957", "K81724188988957"];
    let allText = "";
    for (let i = 0; i < Math.min(variants.length, 2); i++) {
      for (let k = 0; k < apiKeys.length; k++) {
        try {
          const txt = await ocrSpace(variants[i], 2, apiKeys[k]);
          if (txt) {
            allText += "\n" + txt;
            const dom = pickDomainFromText(allText, guide);
            if (dom) return dom;
            break;
          }
        } catch {}
      }
    }
    try {
      const t2 = await ocrSpace(variants[0], 1, apiKeys[0]);
      if (t2) {
        allText += "\n" + t2;
        const d = pickDomainFromText(allText, guide);
        if (d) return d;
      }
    } catch {}
    setStatus("Đang OCR dự phòng (Tesseract)…", true, "info");
    const t3 = await ocrTesseract(variants[0]);
    if (t3) {
      allText += "\n" + t3;
      const d = pickDomainFromText(allText, guide);
      if (d) return d;
    }
    return null;
  }

  async function autoDetectDomain() {
    if (isRunning || isOcrRunning) return;
    isOcrRunning = true;
    refreshControls();
    try {
      const wrapper = document.getElementById("advertise-html-wrapper");
      const guide = extractFromGuide(wrapper);
      if (guide.directDomains.length > 0) {
        const dom = guide.directDomains[0];
        const url = "https://" + dom;
        ui.input.value = url;
        isOcrRunning = false;
        refreshControls();
        setStatus("✓ Đã lấy domain: " + dom, true, "ok");
        await startBypass(url);
        return;
      }
      setStatus("Đang lấy ảnh hướng dẫn…", true, "info");
      const imgs = await waitForImages(wrapper, 6000);
      if (!imgs || imgs.length === 0) {
        setStatus("⊘ Không tìm thấy ảnh hướng dẫn — hãy nhập URL", false, "warn");
        return;
      }
      let found = null;
      const maxImg = Math.min(imgs.length, 3);
      for (let i = 0; i < maxImg; i++) {
        setStatus("Đang OCR ảnh (" + (i + 1) + "/" + maxImg + ")…", true, "info");
        found = await ocrImage(imgs[i], guide);
        if (found) break;
      }
      if (!found) {
        setStatus("⊘ Không OCR được domain — hãy nhập tay", false, "warn");
        return;
      }
      const url = "https://" + found;
      ui.input.value = url;
      isOcrRunning = false;
      refreshControls();
      setStatus("✓ Đã OCR: " + found + " — bắt đầu giải…", true, "ok");
      await startBypass(url);
    } catch (e) {
      setStatus("⊘ Lỗi tự động OCR — hãy nhập URL tay", false, "warn");
    } finally {
      isOcrRunning = false;
      refreshControls();
    }
  }

  /* ============================================================
   *  LINK4M WIDGET BYPASS
   * ============================================================ */
  function findWidgets(html) {
    const re = /<script[^>]+src=["'](?:https?:)?\/\/([^\/"']+)\/widget\/(service(?:-v\d+)?\.js)\?([^"']*)["']/gi;
    const out = [];
    let m;
    while ((m = re.exec(html)) !== null) {
      const keyMatch = /(?:^|&)key=([^&"'\s]+)/.exec(m[3] || "");
      if (!keyMatch) continue;
      out.push({ host: m[1], key: keyMatch[1], file: m[2], link: "https://" + m[1] + "/widget/" + m[2] + "?key=" + keyMatch[1] });
    }
    return out;
  }

  function unescapeHex(s) {
    if (!s) return s;
    return s.replace(/\\x([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  }
  function extractVarString(html, name) {
    const m = html.match(new RegExp("var\\s+" + name + "\\s*=\\s*['\"]([^'\"]+)['\"]"));
    return m ? unescapeHex(m[1]) : null;
  }
  function extractVarNumber(html, name) {
    const m = html.match(new RegExp("var\\s+" + name + "\\s*=\\s*['\"]?(-?[0-9]+(?:\\.[0-9]+)?)['\"]?"));
    return m ? m[1] : null;
  }
  function hasGetCodeTrue(html) { return /var\s+get_code\s*=\s*true\s*;/i.test(html); }
  function extractRefDomains(html) {
    const re = /var\s+ref_domain_list\s*=\s*\[([^\]]*)\]/g;
    const out = [];
    let m;
    while ((m = re.exec(html)) !== null) {
      const q = /["']([^"']+)["']/g;
      let qm;
      while ((qm = q.exec(m[1])) !== null) out.push(qm[1]);
    }
    return out;
  }
  function extractEndpoints(html) {
    const re = /(?:get_code\.html|get_quest_code\.html)/g;
    const seen = {}, out = [];
    let m;
    while ((m = re.exec(html)) !== null) {
      if (!seen[m[0]]) { seen[m[0]] = true; out.push(m[0]); }
    }
    return out;
  }
  function extractRoles(html) {
    let key = null, code = null, session = null, domain = null, uuidName = null;
    const source = { key: "-", code: "-", session: "-", domain: "-" };
    uuidName = extractVarString(html, "uuid_name");
    domain = extractVarString(html, "traffic_domain");
    if (domain) source.domain = "traffic_domain";
    if (!domain) {
      const m = html.match(/["']https?:\/\/["']\s*\+\s*([A-Za-z_$][\w$]*)\s*\+\s*["']\/widget\//);
      if (m) { domain = extractVarString(html, m[1]); if (domain) source.domain = m[1]; }
    }
    const km = html.match(/[?&]key=["']\s*\+\s*([A-Za-z_$][\w$]*)/);
    if (km) { key = extractVarString(html, km[1]); if (key) source.key = km[1]; }
    if (!key) { key = extractVarString(html, "traffic_key"); if (key) source.key = "traffic_key"; }
    const cm = html.match(/[?&]code=["']\s*\+\s*([A-Za-z_$][\w$]*)/);
    if (cm) { code = extractVarString(html, cm[1]); if (code) source.code = cm[1]; }
    if (!code) { code = extractVarString(html, "traffic_id"); if (code) source.code = "traffic_id"; }
    const sm = html.match(/traffic_session=["']\s*\+\s*([A-Za-z_$][\w$]*)/);
    if (sm) { session = extractVarString(html, sm[1]); if (session) source.session = sm[1]; }
    if (!session) { session = extractVarString(html, "traffic_session"); if (session) source.session = "traffic_session"; }
    if (!session) {
      const m = html.match(/var\s+(v[a-f0-9]{5,})\s*=\s*['"]([^'"]+)['"]/i);
      if (m) { session = unescapeHex(m[2]); source.session = m[1]; }
    }
    if (!session) {
      const m = html.match(/var\s+([A-Za-z_$][\w$]*)\s*=\s*['"]([0-9a-f]{24})['"]/i);
      if (m) { session = m[2]; source.session = "hex24:" + m[1]; }
    }
    return { key, code, session, domain, uuidName, source };
  }

  const IGNORED_KEYS = {
    screen: 1, browser: 1, browserVersion: 1, browserMajorVersion: 1, mobile: 1,
    os: 1, osVersion: 1, cookies: 1, flashVersion: 1, lang: 1, client_id: 1,
    pathname: 1, href: 1, hostname: 1, request: 1, publisher_id: 1, slot_id: 1,
  };

  function extractScrollKeys(html) {
    if (!html) return [];
    const seen = {}, keys = [];
    function addKey(k) {
      k = unescapeHex(k || "").trim();
      if (!k || IGNORED_KEYS[k] || seen[k]) return;
      if (!/^[A-Za-z_$][\w$]*$/.test(k)) return;
      seen[k] = true;
      keys.push(k);
    }
    function scanBody(body) {
      if (!body) return;
      const re1 = /jscd\.hasOwnProperty\(\s*['"]([^'"]+)['"]\s*\)/g;
      let m;
      while ((m = re1.exec(body)) !== null) addKey(m[1]);
      const re2 = /\bjscd\.([A-Za-z_$][\w$]*)\s*(?:\+=|\+\+|=)/g;
      while ((m = re2.exec(body)) !== null) addKey(m[1]);
      const re3 = /\bjscd\[\s*['"]([^'"]+)['"]\s*\]\s*(?:\+=|\+\+|=)/g;
      while ((m = re3.exec(body)) !== null) addKey(m[1]);
    }
    const fnNames = ["mouseScroll"];
    const reListener = /addEventListener\(\s*['"](?:scroll|mousewheel|wheel|touchmove)['"]\s*,\s*([A-Za-z_$][\w$]*)/gi;
    let lm;
    while ((lm = reListener.exec(html)) !== null) {
      if (fnNames.indexOf(lm[1]) === -1) fnNames.push(lm[1]);
    }
    for (const fn of fnNames) {
      const esc = fn.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const reFn = new RegExp("(?:function\\s+" + esc + "\\s*\\\([^)]*\\\)|(?:var\\s+)?" + esc + "\\s*=\\s*function\\s*\\\([^)]*\\\))\\s*\\{([\\s\\S]{1,800}?)\\}", "g");
      let fm;
      while ((fm = reFn.exec(html)) !== null) scanBody(fm[1]);
    }
    if (keys.length === 0) {
      const re1 = /jscd\.hasOwnProperty\(\s*['"]([^'"]+)['"]\s*\)/g;
      let m;
      while ((m = re1.exec(html)) !== null) addKey(m[1]);
      const re2 = /\bjscd\.([A-Za-z_$][\w$]*)\s*(?:\+=|\+\+)/g;
      while ((m = re2.exec(html)) !== null) addKey(m[1]);
      const re3 = /\bjscd\[\s*['"]([^'"]+)['"]\s*\]\s*(?:\+=|\+\+|=)/g;
      while ((m = re3.exec(html)) !== null) addKey(m[1]);
    }
    return keys;
  }

  function evalInContext(expr, ctx) {
    if (!expr || !String(expr).trim()) return { ok: true, empty: true, value: undefined, jscd: ctx.jscd };
    try {
      const names = Object.keys(ctx || {});
      let prelude = "";
      for (const n of names) prelude += "var " + n + " = " + JSON.stringify(ctx[n]) + ";\n";
      const fn = new Function(prelude +
        "var __r = eval(" + JSON.stringify(expr) + ");\n" +
        "return { r: __r, jscd: (typeof jscd !== 'undefined' ? jscd : null) };");
      const r = fn.call(window);
      return { ok: true, value: r.r, jscd: r.jscd || ctx.jscd };
    } catch (e) {
      return { ok: false, err: e && e.message ? e.message : String(e), jscd: ctx.jscd };
    }
  }

  function parseBrowser() {
    const ua = navigator.userAgent, appVer = navigator.appVersion, appName = navigator.appName;
    let ver = "" + parseFloat(appVer), major = parseInt(appVer, 10), idx, name = appName, tmp;
    if ((idx = ua.indexOf("Opera")) !== -1) {
      name = "Opera"; ver = ua.substring(idx + 6);
      if ((idx = ua.indexOf("Version")) !== -1) ver = ua.substring(idx + 8);
    }
    if ((idx = ua.indexOf("OPR")) !== -1) { name = "Opera"; ver = ua.substring(idx + 4); }
    else if ((idx = ua.indexOf("MSIE")) !== -1) { name = "Microsoft Internet Explorer"; ver = ua.substring(idx + 5); }
    else if ((idx = ua.indexOf("Chrome")) !== -1) { name = "Chrome"; ver = ua.substring(idx + 7); }
    else if ((idx = ua.indexOf("Safari")) !== -1) {
      name = "Safari"; ver = ua.substring(idx + 7);
      if ((idx = ua.indexOf("Version")) !== -1) ver = ua.substring(idx + 8);
    } else if ((idx = ua.indexOf("Firefox")) !== -1) { name = "Firefox"; ver = ua.substring(idx + 8); }
    else if (ua.indexOf("Trident/") !== -1) { name = "Microsoft Internet Explorer"; ver = ua.substring(ua.indexOf("rv:") + 3); }
    else if ((tmp = ua.lastIndexOf(" ") + 1) < (idx = ua.lastIndexOf("/"))) {
      name = ua.substring(tmp, idx); ver = ua.substring(idx + 1);
      if (name.toLowerCase() === name.toUpperCase()) name = navigator.appName;
    }
    if ((tmp = ver.indexOf(";")) !== -1) ver = ver.substring(0, tmp);
    if ((tmp = ver.indexOf(" ")) !== -1) ver = ver.substring(0, tmp);
    if ((tmp = ver.indexOf(")")) !== -1) ver = ver.substring(0, tmp);
    major = parseInt("" + ver, 10);
    if (isNaN(major)) { ver = "" + parseFloat(appVer); major = parseInt(appVer, 10); }
    return { browser: name, browserVersion: ver, browserMajorVersion: major };
  }

  function parseOS() {
    const ua = navigator.userAgent;
    let os = "-", osVer = "-";
    const list = [
      { s: "Windows 10", r: /(Windows 10.0|Windows NT 10.0)/ }, { s: "Windows 8.1", r: /(Windows 8.1|Windows NT 6.3)/ },
      { s: "Windows 8", r: /(Windows 8|Windows NT 6.2)/ }, { s: "Windows 7", r: /(Windows 7|Windows NT 6.1)/ },
      { s: "Windows Vista", r: /Windows NT 6.0/ }, { s: "Windows Server 2003", r: /Windows NT 5.2/ },
      { s: "Windows XP", r: /(Windows NT 5.1|Windows XP)/ }, { s: "Windows 2000", r: /(Windows NT 5.0|Windows 2000)/ },
      { s: "Windows ME", r: /(Win 9x 4.90|Windows ME)/ }, { s: "Windows 98", r: /(Windows 98|Win98)/ },
      { s: "Windows 95", r: /(Windows 95|Win95|Windows_95)/ }, { s: "Windows NT 4.0", r: /(Windows NT 4.0|WinNT4.0|WinNT|Windows NT)/ },
      { s: "Windows CE", r: /Windows CE/ }, { s: "Windows 3.11", r: /Win16/ }, { s: "Android", r: /Android/ },
      { s: "Open BSD", r: /OpenBSD/ }, { s: "Sun OS", r: /SunOS/ }, { s: "Linux", r: /(Linux|X11)/ },
      { s: "iOS", r: /(iPhone|iPad|iPod)/ }, { s: "Mac OS X", r: /Mac OS X/ }, { s: "Mac OS", r: /(MacPPC|MacIntel|Mac_PowerPC|Macintosh)/ },
      { s: "QNX", r: /QNX/ }, { s: "UNIX", r: /UNIX/ }, { s: "BeOS", r: /BeOS/ }, { s: "OS/2", r: /OS\/2/ },
      { s: "Search Bot", r: /(nuhk|Googlebot|Yammybot|Openbot|Slurp|MSNBot|Ask Jeeves\/Teoma|ia_archiver)/ },
    ];
    for (const it of list) { if (it.r.test(ua)) { os = it.s; break; } }
    if (/Windows/.test(os)) {
      const m = /Windows (.*)/.exec(os); osVer = m ? m[1] : "-"; os = "Windows";
    }
    switch (os) {
      case "Mac OS X": { const m = /Mac OS X (10[\.\_\d]+)/.exec(ua); osVer = m ? m[1] : "-"; break; }
      case "Android": { const m = /Android ([\.\_\d]+)/.exec(ua); osVer = m ? m[1] : "-"; break; }
      case "iOS": {
        const m = /OS (\d+)_(\d+)_?(\d+)?/.exec(navigator.appVersion);
        if (m) osVer = m[1] + "." + m[2] + "." + (m[3] | 0);
        break;
      }
    }
    return { os, osVersion: osVer };
  }

  function generateUUID() {
    let t = new Date().getTime();
    if (window.performance && typeof window.performance.now === "function") t += performance.now();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
      const r = (t + Math.random() * 16) % 16 | 0;
      t = Math.floor(t / 16);
      return (c === "x" ? r : (r & 0x3 | 0x8)).toString(16);
    });
  }

  function getClientId(name) {
    const storeKey = "_traffic_cid_" + (name || "default");
    try {
      if (typeof GM_getValue === "function") {
        const v = GM_getValue(storeKey, null);
        if (v) return v;
      }
      const v = generateUUID();
      if (typeof GM_setValue === "function") GM_setValue(storeKey, v);
      return v;
    } catch { return generateUUID(); }
  }

  const browserInfo = parseBrowser();
  const osInfo = parseOS();
  const isMobile = /Mobile|mini|Fennec|Android|iP(ad|od|hone)/.test(navigator.appVersion);

  function buildFingerprint(uuidName) {
    const u = new URL(currentUrl);
    return {
      screen: screen.width + " x " + screen.height,
      browser: browserInfo.browser,
      browserVersion: browserInfo.browserVersion,
      browserMajorVersion: browserInfo.browserMajorVersion,
      mobile: isMobile,
      os: osInfo.os,
      osVersion: osInfo.osVersion,
      cookies: true,
      flashVersion: "no check",
      lang: "vi",
      client_id: getClientId(uuidName),
      pathname: u.pathname,
      href: u.href,
      hostname: u.hostname,
    };
  }

  function validateWidget(html) {
    if (!hasGetCodeTrue(html)) return { ok: false, reason: "get_code != true" };
    const refs = extractRefDomains(html);
    const filtered = wantGoogleRef
      ? refs.filter((r) => /google/i.test(r))
      : refs.filter((r) => !/google/i.test(r));
    if (wantGoogleRef && filtered.length === 0) return { ok: false, reason: "không có ref google (" + refs.length + ")" };
    if (!wantGoogleRef && refs.length !== 0) return { ok: false, reason: "có ref (" + refs.length + ")" };
    const endpoints = extractEndpoints(html);
    if (endpoints.length === 0) return { ok: false, reason: "không có endpoint" };
    const roles = extractRoles(html);
    if (!roles.key || !roles.code || !roles.session || !roles.domain) return { ok: false, reason: "thiếu key/code/session/domain" };
    const totalStep = endpoints[0] === "get_quest_code.html" ? "2" : "1";
    const scrollKeys = extractScrollKeys(html);
    return { ok: true, endpoints, roles, totalStep, scrollKeys };
  }

  async function loadWidget(widget) {
    try {
      const res = await request(widget.link, { method: "GET", headers: baseHeaders() });
      if (!res || res.status < 200 || res.status >= 400) return null;
      const html = res.responseText || "";
      const v = validateWidget(html);
      if (!v.ok) return null;
      return { body: html, v };
    } catch { return null; }
  }

  async function runWidget(widget, ctx) {
    let retry = 0, sessionId = null, lastJscd = null, usedKeys = [], totalStep = ctx.v.totalStep, currentStep = 1, pending = ctx, pendingStep2 = null, state = "page";
    function stepLabel() { return Math.min(currentStep, parseInt(totalStep, 10)) + "/" + totalStep; }

    while (true) {
      try {
        if (state === "page") {
          let body, v;
          if (pending) { body = pending.body; v = pending.v; pending = null; }
          else {
            const res = await request(widget.link, { method: "GET", headers: baseHeaders() });
            body = res.responseText || "";
            v = validateWidget(body);
            if (!v.ok) return;
          }
          totalStep = v.totalStep;
          const endpoint = v.endpoints[0];
          const roles = v.roles;
          const scrollKeys = v.scrollKeys || extractScrollKeys(body);
          const waitTime = extractVarNumber(body, "traffic_wait_time");
          const waitTime2 = totalStep === "2" ? extractVarNumber(body, "traffic_step_2_wait_time") : null;

          let payload;
          if (lastJscd) {
            payload = Object.assign({}, lastJscd);
            for (const k of usedKeys) delete payload[k];
            delete payload.request;
          } else {
            payload = buildFingerprint(roles.uuidName);
          }
          for (const k of scrollKeys) payload[k] = Math.floor(Math.random() * 25) + 15;

          const qs = new URLSearchParams(payload).toString();
          const postBody = "traffic_session=" + encodeURIComponent(roles.session) +
            "&key=" + encodeURIComponent(roles.key) + "&" + qs;
          const wt = lastJscd ? waitTime2 : waitTime;
          let waitSec = parseFloat(wt);
          if (isNaN(waitSec) || waitSec < 0) waitSec = 0;

          const clientRes = await request("https://" + roles.domain + "/widget/client.js", {
            method: "POST", data: postBody, headers: postHeaders(),
          });
          retry = 0;
          const clientJs = clientRes.responseText || "";
          const evalRes = evalInContext(clientJs, { jscd: payload });
          const newJscd = evalRes.jscd || payload;

          if (totalStep === "2" && !lastJscd && !pendingStep2) {
            pendingStep2 = request(widget.link, { method: "GET", headers: baseHeaders() })
              .then((r) => {
                const b = r.responseText || "";
                const vv = validateWidget(b);
                if (!vv.ok) return null;
                return { body: b, v: vv };
              }).catch(() => null);
          }

          await waitWithCountdown(Math.round(waitSec * 1000), "Chờ bước (" + stepLabel() + ")");

          for (const k of scrollKeys) {
            let vv = parseInt(newJscd[k], 10);
            if (isNaN(vv) || vv < 1) vv = Math.floor(Math.random() * 25) + 15;
            newJscd[k] = vv + Math.floor(Math.random() * 15) + 5;
          }

          if (currentStep < parseInt(totalStep, 10)) setStatus("Qua bước 2…", true);

          const params = new URLSearchParams();
          if (sessionId) params.set("id", sessionId);
          params.set("code", roles.code);
          params.set("traffic_session", roles.session);
          params.set("key", roles.key);
          Object.keys(newJscd).forEach((k) => {
            if (k === "id") return;
            params.append(k, newJscd[k]);
          });

          state = "endpoint";
          var endpointUrl = "https://" + roles.domain + "/widget/" + endpoint + "?" + params.toString();
        }

        if (state === "endpoint") {
          const res = await request(endpointUrl, { method: "GET", headers: baseHeaders() });
          retry = 0;
          state = "page";
          var endpointRes = res;
        }

        let parsed;
        try {
          const j = JSON.parse((endpointRes.responseText || "").trim());
          parsed = Array.isArray(j) ? j[0] : j;
        } catch { return; }
        if (!parsed) return;

        if (parsed.id) {
          sessionId = parsed.id;
          lastJscd = newJscd;
          usedKeys = scrollKeys;
          currentStep = Math.min(currentStep + 1, parseInt(totalStep, 10));
          setStatus("Qua bước 2…", true);
          if (pendingStep2) { pending = await pendingStep2; pendingStep2 = null; }
          continue;
        }

        const code = cleanHtml(parsed.html || "");
        setStatus("✓ Đã có mã", false, "ok");
        return code || null;
      } catch (e) {
        if (retry >= MAX_RETRY) return;
        retry++;
        const backoff = Math.min(1000 * Math.pow(2, retry - 1), 16000);
        if (typeof navigator !== "undefined" && !navigator.onLine) {
          setStatus("⚠ Mất mạng — chờ kết nối lại để tiếp tục bước " + stepLabel(), true, "warn");
          await waitForOnline(120000);
        }
        await waitWithCountdown(backoff);
        continue;
      }
    }
  }

  function cleanHtml(html) {
    if (!html) return "";
    html = String(html);
    if (/<[a-z][\s\S]*>/i.test(html)) {
      const d = document.createElement("div");
      d.innerHTML = html;
      return (d.textContent || "").replace(/\s+/g, " ").trim();
    }
    return html.trim();
  }

  async function bypassWidget(widget) {
    const ctx = await loadWidget(widget);
    if (!ctx) return;
    return runWidget(widget, ctx);
  }

  function inputValue(name) {
    let el = document.querySelector('input[name="' + name + '"]');
    if (!el) el = document.querySelector('textarea[name="' + name + '"]');
    return el && el.value ? String(el.value).trim() : "";
  }

  function findLink4mDomain() {
    try {
      const m = document.documentElement.innerHTML.match(/https:\/\/[a-z0-9-]+\.link4m\.app/gi);
      if (m && m[0]) return m[0];
    } catch {}
    return DEFAULT_DOMAIN;
  }

  function linkInfoHeaders() {
    return {
      accept: "*/*",
      "accept-language": "vi,en;q=0.9,en-US;q=0.8",
      "cache-control": "no-cache",
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      pragma: "no-cache",
      referer: location.href,
    };
  }

  function triggerRecaptcha() {
    try {
      const g = window.grecaptcha;
      if (!g) return false;
      if (typeof g.execute === "function") {
        const args = [undefined, 0, 1, 2];
        for (const a of args) {
          try {
            const p = a === undefined ? g.execute() : g.execute(a);
            if (p && typeof p.catch === "function") p.catch(() => {});
          } catch {}
        }
      }
    } catch {}
    return false;
  }

  function readRecaptcha() {
    const els = document.querySelectorAll('[name="g-recaptcha-response"], textarea#g-recaptcha-response');
    for (let i = 0; i < els.length; i++) {
      const v = (els[i].value || "").trim();
      if (v) return v;
    }
    try {
      const g = window.grecaptcha;
      if (g && typeof g.getResponse === "function") {
        for (let i = 0; i < 4; i++) {
          let v = "";
          try { v = (g.getResponse(i) || "").trim(); } catch {}
          if (v) return v;
        }
      }
    } catch {}
    return "";
  }

  async function waitRecaptcha() {
    const id = "recaptcha";
    countdowns[id] = { label: "", end: Date.now() + RECAPTCHA_WAIT, dur: RECAPTCHA_WAIT };
    setStatus("Đang chờ giải reCaptcha…", true);
    const start = Date.now();
    try {
      while (Date.now() - start < RECAPTCHA_WAIT) {
        const v = readRecaptcha();
        if (v) return v;
        await waitWithCountdown(500);
      }
    } finally { delete countdowns[id]; }
    return null;
  }

  async function fetchFinalLink(code) {
    const alias = inputValue("alias");
    const campaignId = inputValue("campaign_id");
    const displayId = inputValue("display_id");
    let prefix = inputValue("prefix");
    if (!alias || !campaignId || !displayId) {
      setStatus("⊘ Không tìm thấy form lấy mã", false, "warn");
      return;
    }
    if (!prefix) prefix = code;
    const password = code;
    const domain = findLink4mDomain();
    const hasCaptcha = !!document.querySelector('[name="g-recaptcha-response"], .g-recaptcha, iframe[src*="recaptcha"], iframe[src*="google.com/recaptcha"]');
    let captchaToken = "";
    if (hasCaptcha) {
      showNotice(); triggerRecaptcha();
      captchaToken = (await waitRecaptcha()) || "";
      hideNotice();
      if (!captchaToken) { setStatus("✗ Chờ reCaptcha quá 5 phút", false, "err"); return; }
    }
    setStatus("Đang lấy URL…", true);
    const body = "password=" + encodeURIComponent(password) +
      "&alias=" + encodeURIComponent(alias) +
      "&campaign_id=" + encodeURIComponent(campaignId) +
      "&display_id=" + encodeURIComponent(displayId) +
      "&prefix=" + encodeURIComponent(prefix) +
      "&g-recaptcha-response=" + encodeURIComponent(captchaToken);
    let res;
    try {
      res = await request(domain + "/links/get-link-info", {
        method: "POST", data: body, timeout: 30000, headers: linkInfoHeaders(),
      });
    } catch { setStatus("✗ Lấy URL thất bại", false, "err"); return; }
    let json = null;
    try { json = JSON.parse((res.responseText || "").trim()); } catch {}
    if (!json) { setStatus("✗ Lấy URL thất bại", false, "err"); return; }
    if (json.success && json.url) {
      showResult(json.url);
      setStatus("✓ Lấy URL thành công", false, "ok");
    } else {
      setStatus("✗ Lấy URL thất bại", false, "err");
      return;
    }
    try {
      const trackBody = "campaign_id=" + encodeURIComponent(campaignId) +
        "&display_id=" + encodeURIComponent(displayId) +
        "&code=" + encodeURIComponent(prefix);
      request(domain + "/widget/click.html", {
        method: "POST", data: trackBody, timeout: 30000, headers: linkInfoHeaders(),
      }).catch(() => {});
    } catch {}
  }

  async function startBypass(input) {
    if (isRunning) return;
    const parsed = parseTargetUrl(input);
    if (parsed.err === "link4m") { setStatus('✗ Đừng nhập URL "Link4m" — hãy nhập URL nhiệm vụ', false, "err"); return; }
    if (parsed.err === "empty") { setStatus("✗ Chưa nhập URL", false, "err"); return; }
    if (parsed.err) { setStatus("✗ URL không hợp lệ", false, "err"); return; }

    isRunning = true;
    hideResult(); hideNotice(); refreshControls();

    try {
      originalUrl = parsed.url;
      currentUrl = originalUrl;
      setStatus("Đang tải trang…", true);

      let page;
      try { page = await request(originalUrl, { method: "GET", headers: baseHeaders(), timeout: 30000 }); } catch {}
      if (!page || page.status < 200 || page.status >= 400) { setStatus("✗ Không truy cập được trang", false, "err"); return; }
      const finalUrl = page.finalUrl || page.responseURL;
      if (finalUrl && finalUrl !== originalUrl) currentUrl = finalUrl;

      const widgets = findWidgets(page.responseText || "");
      if (widgets.length === 0) { setStatus("✗ Không tìm thấy widget nào", false, "err"); return; }

      const valid = [];
      for (const w of widgets) {
        const ctx = await loadWidget(w);
        if (ctx) valid.push({ w, ctx });
      }
      if (valid.length === 0) { setStatus("⊘ Không có widget hợp lệ", false, "warn"); return; }

      setStatus("Đang chạy " + valid.length + " widget…", true);
      const results = await Promise.all(valid.map((x) => runWidget(x.w, x.ctx)));
      let code = null;
      for (const r of results) { if (r) { code = r; break; } }

      if (code) await fetchFinalLink(code);
      else setStatus("⊘ Không lấy được mã từ widget", false, "warn");
    } catch { setStatus("✗ Có lỗi xảy ra", false, "err"); }
    finally { isRunning = false; refreshControls(); }
  }

  /* ============================================================
   *  AUTO RUN
   * ============================================================ */
  function isCloudflareWaiting() {
    const t = (document.title || "").trim().toLowerCase().replace(/[.…]+/g, "");
    return t === "chờ một chút" || t === "just a moment";
  }
  async function waitCloudflare() {
    if (!isCloudflareWaiting()) return;
    setStatus("⏳ Chờ Cloudflare…", true);
    while (isCloudflareWaiting()) await waitWithCountdown(500);
  }
  function waitForPageLoad() {
    return new Promise((resolve) => {
      if (document.readyState === "complete") return resolve("already");
      let done = false;
      function fin(v) { if (done) return; done = true; clearInterval(itv); resolve(v); }
      const itv = setInterval(() => { if (document.readyState === "complete") fin("load"); }, 400);
      window.addEventListener("load", () => fin("load"), { once: true });
      setTimeout(() => fin("fallback"), WAIT_LOAD_MS);
    });
  }
  function hasCaptchaHint(root) {
    const h4 = (root || document).querySelectorAll("h4");
    for (let i = 0; i < h4.length; i++) {
      if (/check captcha để tiếp tục tới trang đích|check the captcha to continue to the landing page/i.test((h4[i].textContent || "").replace(/\s+/g, " "))) return true;
    }
    return false;
  }
  async function waitForGuideContent() {
    const id = "wrapper";
    countdowns[id] = { label: "Chờ nội dung trang", end: Date.now() + WAIT_GUIDE_MS };
    setStatus("Chờ nội dung hướng dẫn…", true);
    const start = Date.now();
    let wrapper = null, needCaptcha = false;
    try {
      while (Date.now() - start < WAIT_GUIDE_MS) {
        wrapper = document.getElementById("advertise-html-wrapper");
        if (wrapper && (wrapper.innerHTML || "").trim() !== "") {
          if (hasCaptchaHint(wrapper)) { needCaptcha = true; wrapper = null; break; }
          break;
        }
        wrapper = null;
        if (hasCaptchaHint(document)) { needCaptcha = true; break; }
        await waitWithCountdown(300);
      }
    } finally { delete countdowns[id]; }
    if (needCaptcha) {
      setStatus("Chưa có nhiệm vụ — hãy giải reCaptcha để tiếp tục", false, "warn");
      setInputVisible(false);
      return false;
    }
    if (!wrapper) { setStatus("⛔ Dừng — không có nội dung hướng dẫn", false, "err"); return false; }
    setStatus("Đang kiểm tra hướng dẫn…", true);

    let h4 = null;
    const t0 = Date.now();
    while (Date.now() - t0 < WAIT_H4_MS) {
      const el = document.getElementById("advertise-html-wrapper") || wrapper;
      const h = el ? el.querySelector("h4") : null;
      if (h && /HƯỚNG\s*DẪN\s*LẤY\s*MÃ/i.test(h.textContent || "")) { h4 = h; break; }
      await waitWithCountdown(250);
    }
    if (h4) {
      const el = document.getElementById("advertise-html-wrapper") || wrapper;
      const links = el.querySelectorAll("a[href]");
      let hasGoogle = false;
      for (let i = 0; i < links.length; i++) {
        if (/google\.com/i.test(links[i].getAttribute("href") || "")) { hasGoogle = true; break; }
      }
      wantGoogleRef = hasGoogle;
    } else wantGoogleRef = false;
    return true;
  }

  function initEntry() {
    if (/^\/go\/not-found/.test(location.pathname)) return;
    if (!document.body) { document.addEventListener("DOMContentLoaded", initEntry, { once: true }); return; }
    buildUI();
    (async function () {
      await waitCloudflare();
      await waitForPageLoad();
      const ok = await waitForGuideContent();
      if (!ok) return;
      isReady = true;
      refreshControls();
      setInputVisible(true);
      await autoDetectDomain();
    })();
  }

  /* ============================================================
   *  BUILD UI (GIAO DIỆN MỚI)
   * ============================================================ */
    /* ============================================================
   *  BUILD UI (GIAO DIỆN MỚI - NEON GLASS)
   * ============================================================ */
    /* ============================================================
   *  BUILD UI (NEON GLASS + DRAG)
   * ============================================================ */
  function buildUI() {
    if (ui.root) return;
    const root = document.createElement("div");
    root.id = "l4m-bypass-host";
    root.style.cssText = "position:fixed;left:50%;bottom:calc(16px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:2147483647;will-change:transform;";
    const shadow = root.attachShadow({ mode: "open" });

    const css = `
* { box-sizing: border-box; margin: 0; padding: 0; font-family: "Inter", "Segoe UI", system-ui, -apple-system, Roboto, sans-serif; }

/* ===== PANEL ===== */
.panel {
  position: relative;
  width: min(400px, calc(100vw - 20px));
  border-radius: 28px;
  overflow: hidden;
  color: #f0e8ff;
  line-height: 1.55;
  background:
    radial-gradient(ellipse at 20% 0%, rgba(160, 80, 255, 0.25), transparent 55%),
    radial-gradient(ellipse at 90% 100%, rgba(255, 80, 180, 0.18), transparent 55%),
    linear-gradient(160deg, rgba(24, 12, 40, 0.95), rgba(10, 6, 20, 0.98));
  backdrop-filter: blur(22px) saturate(1.5);
  -webkit-backdrop-filter: blur(22px) saturate(1.5);
  border: 1px solid rgba(200, 130, 255, 0.22);
  box-shadow:
    0 30px 60px rgba(0, 0, 0, 0.65),
    0 0 0 1px rgba(200, 130, 255, 0.06),
    0 0 40px rgba(160, 80, 255, 0.12),
    inset 0 1px 0 rgba(255, 255, 255, 0.08);
  animation: kp-in 0.35s cubic-bezier(0.2, 0.9, 0.3, 1.05);
}
.panel.dragging {
  animation: none !important;
  box-shadow:
    0 40px 80px rgba(0, 0, 0, 0.7),
    0 0 0 1px rgba(200, 130, 255, 0.15),
    0 0 60px rgba(217, 139, 255, 0.35);
}

/* ===== HEADER ===== */
.head {
  display: flex; align-items: center; gap: 10px;
  padding: 16px 18px 12px;
  cursor: move;
  user-select: none;
  -webkit-user-select: none;
  touch-action: none;
}
.head.dragging { cursor: grabbing; }
.logo {
  flex: none; width: 38px; height: 38px; border-radius: 12px;
  display: flex; align-items: center; justify-content: center;
  font-size: 18px; font-weight: 900;
  color: #0a0612;
  background: linear-gradient(135deg, #d98bff, #ff6ec7);
  box-shadow: 0 0 18px rgba(217, 139, 255, 0.55), inset 0 1px 0 rgba(255,255,255,0.4);
  pointer-events: none;
}
.titlewrap { flex: 1; min-width: 0; pointer-events: none; }
.title {
  font-size: 15px; font-weight: 800; letter-spacing: 0.2px;
  background: linear-gradient(135deg, #f5e8ff, #d98bff);
  -webkit-background-clip: text; background-clip: text;
  -webkit-text-fill-color: transparent;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.sub {
  font-size: 10.5px; font-weight: 600; letter-spacing: 0.5px;
  color: #8a7aa8; margin-top: 1px;
}
.ver {
  flex: none;
  font-size: 10px; font-weight: 800; letter-spacing: 0.5px;
  color: #d98bff;
  background: rgba(200, 130, 255, 0.12);
  border: 1px solid rgba(200, 130, 255, 0.35);
  padding: 3px 9px; border-radius: 999px;
}
.min {
  flex: none; width: 30px; height: 30px;
  display: flex; align-items: center; justify-content: center;
  background: rgba(255,255,255,0.04);
  border: 1px solid rgba(200, 130, 255, 0.15);
  border-radius: 50%;
  color: #b8a8d0; font-size: 17px; cursor: pointer;
  transition: all 0.15s ease;
}
.min:hover { background: rgba(200, 130, 255, 0.15); color: #f0e8ff; }

/* ===== STATUS ===== */
.status {
  position: relative;
  display: flex; align-items: center; gap: 10px;
  margin: 0 18px; padding: 12px 14px;
  min-height: 44px;
  background: rgba(0, 0, 0, 0.25);
  border: 1px solid rgba(200, 130, 255, 0.1);
  border-radius: 14px;
  font-size: 13px; color: #c8b8e0;
  overflow: hidden;
}
#statusText {
  flex: 1; min-width: 0;
  word-break: break-word; line-height: 1.5;
  font-weight: 600; letter-spacing: 0.1px;
}
.stx.ok { color: #6ee7a8; }
.stx.err { color: #ff7a9a; }
.stx.warn { color: #ffcf6e; }
.stx.info { color: #d98bff; }

.spin {
  display: none; width: 14px; height: 14px; flex: none;
  border: 2px solid rgba(200, 130, 255, 0.15);
  border-top-color: #d98bff;
  border-radius: 50%;
  animation: kp-rot 0.7s linear infinite;
}
.spin.on {
  display: inline-block;
  filter: drop-shadow(0 0 6px rgba(217, 139, 255, 0.7));
}
@keyframes kp-rot { to { transform: rotate(360deg) } }

.cdline {
  position: absolute; left: 0; right: 0; bottom: 0;
  height: 2px; background: rgba(255,255,255,0.03);
  pointer-events: none;
}
.cdline i {
  display: block; height: 100%; width: 0%;
  background: linear-gradient(90deg, #d98bff, #ff6ec7);
  box-shadow: 0 0 8px rgba(217, 139, 255, 0.6);
  transition: width 0.25s linear;
}
.cd {
  display: inline-flex; align-items: center; gap: 6px;
  margin-left: 8px; padding: 3px 11px 3px 9px;
  border-radius: 999px;
  font-size: 12px;
  background: linear-gradient(135deg, rgba(217, 139, 255, 0.22), rgba(255, 110, 199, 0.1));
  border: 1px solid rgba(217, 139, 255, 0.45);
  color: #f5e8ff;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-weight: 700; font-variant-numeric: tabular-nums;
}
.cd .cddot {
  display: inline-block; width: 6px; height: 6px; border-radius: 50%;
  background: #d98bff;
  box-shadow: 0 0 7px rgba(217, 139, 255, 0.9);
  animation: kp-pulse 1.1s ease-in-out infinite;
}
@keyframes kp-pulse {
  0%, 100% { opacity: 1; transform: scale(1) }
  50% { opacity: 0.5; transform: scale(0.75) }
}
.cd.urgent {
  background: linear-gradient(135deg, rgba(255, 90, 130, 0.22), rgba(255, 90, 130, 0.08));
  border-color: rgba(255, 90, 130, 0.55);
  color: #ffb8c8;
}
.cd.urgent .cddot { background: #ff5a82; box-shadow: 0 0 7px rgba(255, 90, 130, 0.9); }

/* ===== NOTICE ===== */
.notice {
  display: none; margin: 12px 18px 0; padding: 11px 14px;
  align-items: center; gap: 10px; border-radius: 14px;
  background: linear-gradient(135deg, rgba(217, 139, 255, 0.14), rgba(255, 110, 199, 0.06));
  border: 1px solid rgba(217, 139, 255, 0.35);
}
.notice.on { display: flex; animation: kp-slide 0.22s ease; }
.nico {
  flex: none; width: 28px; height: 28px;
  display: flex; align-items: center; justify-content: center;
  font-size: 15px; border-radius: 9px;
  background: rgba(217, 139, 255, 0.2);
}
.ntx {
  min-width: 0; font-size: 13px; font-weight: 700;
  color: #f0e0ff; letter-spacing: 0.2px;
}

/* ===== INPUT ===== */
.inputrow {
  display: flex; flex-direction: column; gap: 11px;
  padding: 14px 18px 16px;
}
.urlwrap {
  display: flex; align-items: center; gap: 9px;
  background: rgba(0, 0, 0, 0.35);
  border: 1px solid rgba(200, 130, 255, 0.18);
  border-radius: 14px; padding: 0 14px;
  transition: border-color 0.15s, box-shadow 0.15s;
}
.urlwrap:focus-within {
  border-color: #d98bff;
  box-shadow: 0 0 0 3px rgba(217, 139, 255, 0.18), 0 0 20px rgba(217, 139, 255, 0.15);
}
.uic { flex: none; font-size: 14px; opacity: 0.6; }
.url {
  flex: 1; min-width: 0;
  background: transparent; border: none; outline: none;
  color: #f0e8ff; padding: 13px 0; font-size: 14px;
}
.url::placeholder { color: #6a5a85; }
.url:disabled { opacity: 0.45; }

.go {
  width: 100%; min-height: 48px;
  border: none; border-radius: 14px; cursor: pointer;
  background: linear-gradient(135deg, #d98bff, #ff6ec7);
  color: #14061f; font-size: 15px; font-weight: 900; letter-spacing: 0.4px;
  box-shadow: 0 6px 22px rgba(217, 139, 255, 0.4), inset 0 1px 0 rgba(255,255,255,0.35);
  transition: transform 0.12s, filter 0.15s, box-shadow 0.15s, opacity 0.15s;
}
.go:hover:not(:disabled) {
  filter: brightness(1.1);
  box-shadow: 0 8px 28px rgba(217, 139, 255, 0.55), inset 0 1px 0 rgba(255,255,255,0.35);
}
.go:active:not(:disabled) { transform: scale(0.98); }
.go:disabled { opacity: 0.4; cursor: not-allowed; box-shadow: none; }

/* ===== RESULT ===== */
.result {
  margin: 0 18px 16px;
  display: none; border-radius: 16px; overflow: hidden;
  background: linear-gradient(160deg, rgba(110, 231, 168, 0.1), rgba(110, 231, 168, 0.02));
  border: 1px solid rgba(110, 231, 168, 0.28);
}
.result.on { display: block; animation: kp-slide 0.22s ease; }
.rtag {
  padding: 12px 14px 0;
  font-size: 10.5px; font-weight: 800; letter-spacing: 1.4px;
  text-transform: uppercase; color: #6ee7a8;
}
.rurl {
  margin: 9px 12px 0; padding: 11px 12px;
  background: rgba(0, 8, 4, 0.55);
  border: 1px solid rgba(110, 231, 168, 0.15);
  border-radius: 11px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px; line-height: 1.6; color: #b8f0ce;
  word-break: break-all;
  max-height: 82px; overflow-y: auto;
  scrollbar-width: thin; scrollbar-color: rgba(110, 231, 168, 0.35) transparent;
}
.rbtns { display: flex; gap: 9px; padding: 11px 12px 12px; }
.rbtn {
  flex: 1; min-height: 44px;
  border: none; border-radius: 12px; cursor: pointer;
  font-size: 13px; font-weight: 800; letter-spacing: 0.2px;
  transition: transform 0.12s, filter 0.15s, background 0.15s, box-shadow 0.15s;
}
.rbtn:active { transform: scale(0.97); }
.rbtn.copy {
  background: linear-gradient(135deg, #6ee7a8, #34b87a);
  color: #04140b;
  box-shadow: 0 4px 16px rgba(110, 231, 168, 0.35);
}
.rbtn.copy:hover { filter: brightness(1.08); }
.rbtn.open {
  background: rgba(110, 231, 168, 0.1);
  color: #a4e4c0;
  border: 1px solid rgba(110, 231, 168, 0.3);
}
.rbtn.open:hover { background: rgba(110, 231, 168, 0.18); }

/* ===== ANIMATIONS ===== */
@keyframes kp-slide { from { opacity: 0; transform: translateY(5px) } to { opacity: 1; transform: none } }
@keyframes kp-in { from { opacity: 0; transform: translateY(14px) scale(0.96) } to { opacity: 1; transform: none } }

/* ===== FAB ===== */
.fab {
  width: 60px; height: 60px; border-radius: 20px;
  cursor: pointer;
  border: 1px solid rgba(217, 139, 255, 0.45);
  background:
    radial-gradient(circle at 30% 20%, rgba(217, 139, 255, 0.4), transparent 60%),
    linear-gradient(160deg, #1e1030, #0a0612);
  box-shadow:
    0 12px 32px rgba(0, 0, 0, 0.6),
    0 0 24px rgba(217, 139, 255, 0.3),
    inset 0 1px 0 rgba(255, 255, 255, 0.1);
  animation: kp-in 0.22s ease;
  transition: transform 0.16s ease, box-shadow 0.16s ease, border-color 0.16s ease, filter 0.16s ease;
  position: relative;
}
.fab::after {
  content: "⚡";
  position: absolute; inset: 0;
  display: flex; align-items: center; justify-content: center;
  font-size: 24px; filter: drop-shadow(0 0 8px rgba(217, 139, 255, 0.9));
}
.fab:hover {
  border-color: rgba(255, 110, 199, 0.75);
  box-shadow:
    0 14px 36px rgba(0, 0, 0, 0.65),
    0 0 30px rgba(255, 110, 199, 0.45),
    inset 0 1px 0 rgba(255, 255, 255, 0.16);
  filter: brightness(1.15);
}
.fab:active { transform: scale(0.92); }

button:focus-visible { outline: 2px solid #d98bff; outline-offset: 2px; }

/* ===== RESPONSIVE ===== */
@media (max-width: 480px) {
  .panel { width: calc(100vw - 12px); border-radius: 24px; }
  .head { padding: 14px 16px 10px; gap: 9px; }
  .title { font-size: 14.5px; }
  .ver { display: none; }
  .status { margin: 0 16px; min-height: 42px; padding: 11px 13px; font-size: 13px; }
  .inputrow { padding: 13px 16px 15px; }
  .url { font-size: 16px; padding: 12px 0; }
  .go { min-height: 48px; font-size: 14.5px; }
  .notice { margin: 11px 16px 0; }
  .result { margin: 0 16px 14px; }
  .rbtn { min-height: 46px; }
}
@media (pointer: coarse) {
  .url { font-size: 16px; }
  .min { width: 34px; height: 34px; }
  .rbtn { min-height: 46px; }
}
@media (prefers-reduced-motion: reduce) {
  .panel, .fab, .result.on, .notice.on { animation: none; }
  .spin { animation-duration: 1.6s; }
  .cd .cddot { animation: none; }
  .cdline i { transition: none; }
}
`;

    let version = "";
    try {
      const info = typeof GM_info !== "undefined" ? GM_info : (typeof GM !== "undefined" && GM && GM.info ? GM.info : null);
      const v = info && info.script ? info.script.version : "";
      if (typeof v === "string" && v) version = v;
    } catch (e) { console.error("[Link4m] Lỗi đọc @version:", e); }

    const html = `
<style>${css}</style>
<div class="panel" id="panel">
  <div class="head" id="head">
    <div class="logo">K</div>
    <div class="titlewrap">
      <div class="title">KhangMods (Bypass link)</div>
      <div class="sub">NEON EDITION</div>
    </div>
    <span class="ver"${version ? "" : ' style="display:none"'}>v${version}</span>
    <button class="min" id="btnReset" title="Về vị trí mặc định">⟲</button>
    <button class="min" id="btnMin" title="Thu nhỏ">−</button>
  </div>
  <div class="status" id="status">
    <span class="spin on" id="spin"></span>
    <span id="statusText">Đang khởi tạo…</span>
    <span class="cdline" id="cdline"><i id="cdfill"></i></span>
  </div>
  <div class="notice" id="notice">
    <span class="nico">🔓</span>
    <span class="ntx">Ditme giải reCaptcha đê…</span>
  </div>
  <form class="inputrow" id="iform" novalidate>
    <div class="urlwrap" id="urlwrap">
      <span class="uic">🔗</span>
      <input class="url" id="url" type="url" inputmode="url" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Nhập URL (vd: example.com)" disabled>
    </div>
    <button class="go" id="go" type="submit" disabled>Bắt đầu</button>
  </form>
  <div class="result" id="result">
    <div class="rtag">✓ URL của bạn</div>
    <div class="rurl" id="rurl"></div>
    <div class="rbtns">
      <button class="rbtn copy" id="rCopy">⧉ Copy URL</button>
      <button class="rbtn open" id="rOpen">↗ Mở URL</button>
    </div>
  </div>
</div>
<button class="fab" id="fab" title="Mở KhangMods (Bypass link)" aria-label="Mở KhangMods (Bypass link)"></button>
`;

    shadow.innerHTML = html;
    (document.body || document.documentElement).appendChild(root);

    ui.root = root;
    ui.panel = shadow.getElementById("panel");
    ui.fab = shadow.getElementById("fab");
    ui.status = shadow.getElementById("status");
    ui.statusText = shadow.getElementById("statusText");
    ui.spin = shadow.getElementById("spin");
    ui.input = shadow.getElementById("url");
    ui.go = shadow.getElementById("go");
    ui.urlwrap = shadow.getElementById("urlwrap");
    ui.result = shadow.getElementById("result");
    ui.cdFill = shadow.getElementById("cdfill");
    ui.notice = shadow.getElementById("notice");
    ui.rurl = shadow.getElementById("rurl");
    ui.rCopy = shadow.getElementById("rCopy");
    ui.rOpen = shadow.getElementById("rOpen");
    ui.iform = shadow.getElementById("iform");

    shadow.getElementById("btnMin").addEventListener("click", () => togglePanel(false));
    ui.fab.addEventListener("click", () => togglePanel(true));

    ui.iform.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!ui.input.value.trim() && !isRunning && !isOcrRunning) { autoDetectDomain(); return; }
      startBypass(ui.input.value);
    });
    ui.input.addEventListener("keydown", (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key !== "Enter" && e.keyCode !== 13) return;
      e.preventDefault();
      startBypass(ui.input.value);
    });
    ui.rCopy.addEventListener("click", () => { if (ui.rurl.textContent) copyToClipboard(ui.rurl.textContent); });
    ui.rOpen.addEventListener("click", () => {
      const u = ui.rurl.textContent;
      if (!u) return;
      try { window.open(u, "_blank", "noopener"); } catch {}
    });

    /* ===== DRAG PANEL ===== */
    (function setupDrag() {
      const STORE_KEY = "_khangmods_gui_pos";
      const panel = ui.panel;
      const head = shadow.getElementById("head");
      if (!panel || !head) return;

      let dragging = false;
      let startX = 0, startY = 0;
      let origLeft = 0, origTop = 0;
      let ptrId = null;

      function applyPosition(left, top) {
        root.style.left = "0";
        root.style.top = "0";
        root.style.bottom = "auto";
        root.style.transform = "none";
        const maxL = Math.max(0, window.innerWidth - 80);
        const maxT = Math.max(0, window.innerHeight - 80);
        left = Math.max(0, Math.min(left, maxL));
        top = Math.max(0, Math.min(top, maxT));
        root.style.left = left + "px";
        root.style.top = top + "px";
      }

      function savePosition() {
        try {
          if (typeof GM_setValue === "function") {
            const r = root.getBoundingClientRect();
            GM_setValue(STORE_KEY, { left: Math.round(r.left), top: Math.round(r.top) });
          }
        } catch {}
      }

      function resetPosition() {
        try { if (typeof GM_setValue === "function") GM_setValue(STORE_KEY, null); } catch {}
        root.style.left = "50%";
        root.style.top = "";
        root.style.bottom = "calc(16px + env(safe-area-inset-bottom))";
        root.style.transform = "translateX(-50%)";
      }

      // Khôi phục vị trí đã lưu
      try {
        if (typeof GM_getValue === "function") {
          const saved = GM_getValue(STORE_KEY, null);
          if (saved && typeof saved === "object" && isFinite(saved.left) && isFinite(saved.top)) {
            applyPosition(saved.left, saved.top);
          }
        }
      } catch {}

      function onDown(e) {
        if (e.target && e.target.closest && e.target.closest("button")) return;
        if (e.button !== undefined && e.button !== 0) return;
        dragging = true;
        ptrId = e.pointerId;
        startX = e.clientX;
        startY = e.clientY;
        const r = root.getBoundingClientRect();
        origLeft = r.left;
        origTop = r.top;
        panel.classList.add("dragging");
        head.classList.add("dragging");
        try { head.setPointerCapture(ptrId); } catch {}
        e.preventDefault();
      }
      function onMove(e) {
        if (!dragging || (ptrId !== null && e.pointerId !== ptrId)) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        applyPosition(origLeft + dx, origTop + dy);
        e.preventDefault();
      }
      function onUp(e) {
        if (!dragging) return;
        if (ptrId !== null && e.pointerId !== undefined && e.pointerId !== ptrId) return;
        dragging = false;
        try { head.releasePointerCapture(ptrId); } catch {}
        ptrId = null;
        panel.classList.remove("dragging");
        head.classList.remove("dragging");
        savePosition();
      }

      head.addEventListener("pointerdown", onDown);
      window.addEventListener("pointermove", onMove, { passive: false });
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);

      window.addEventListener("resize", () => {
        const r = root.getBoundingClientRect();
        if (r.right > window.innerWidth || r.bottom > window.innerHeight) {
          applyPosition(r.left, r.top);
        }
      });

      const btnReset = shadow.getElementById("btnReset");
      if (btnReset) btnReset.addEventListener("click", resetPosition);
    })();

    setInterval(renderStatus, 250);
    togglePanel(true);
  }

  /* ============================================================
   *  KHỞI CHẠY
   * ============================================================ */
  initEntry();
})();
