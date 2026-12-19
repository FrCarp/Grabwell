// Grabwell: a "Download" button at the top-right corner of videos, with a
// menu of the video's real qualities. One click hands the download to Grabwell.
(() => {
  if (window.__grabwellOverlay) return;
  window.__grabwellOverlay = true;

  // words come from _locales, in the browser's language
  const T = (key, ...values) => {
    try {
      return chrome.i18n.getMessage(key, values.map(String));
    } catch {
      return ""; // the extension was reloaded: this page can't ask it any more (RELOADED says so)
    }
  };
  const MIN_W = 280;
  const MIN_H = 150;
  // Pages whose address *is* the video (so Grabwell can read it with yt-dlp).
  const VIDEO_PAGE =
    /^https?:\/\/(?:[a-z0-9-]+\.)*(?:youtube\.com\/(?:watch|shorts\/|live\/|embed\/)|youtube-nocookie\.com\/embed\/|youtu\.be\/|vimeo\.com\/\d|player\.vimeo\.com\/video\/|dailymotion\.com\/(?:video|embed)\/|twitch\.tv\/|tiktok\.com\/@[^/]+\/video\/|bilibili\.com\/video\/|rumble\.com\/|soundcloud\.com\/)/i;
  // Feed pages of those sites play previews that are not "the" video.
  const FEED_SITE = /(^|\.)(youtube\.com|youtube-nocookie\.com)$/i;

  let enabled = true;
  let current = null; // the video the button belongs to
  let pinned = false; // menu open: keep the button where it is
  let mouse = { x: -1, y: -1 };
  let introUntil = 0; // show the button briefly when a video first appears
  const seen = new WeakSet();
  const cache = new Map(); // page url -> {at, result}: short-lived (the next episode may keep the url)

  // ---- UI (in a closed shadow root so page styles cannot touch it) ----
  const host = document.createElement("div");
  host.style.cssText = "all:initial;position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;";
  const root = host.attachShadow({ mode: "closed" });
  root.innerHTML = `
<style>
  :host { all: initial; }
  * { box-sizing: border-box; font-family: "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; }
  .wrap { position: fixed; display: none; flex-direction: column; align-items: flex-end; gap: 6px; }
  .wrap.show { display: flex; }
  .btn { display: flex; align-items: center; gap: 7px; height: 32px; padding: 0 13px 0 10px;
         border: 1px solid rgba(255,255,255,.18); border-radius: 8px; cursor: pointer;
         background: rgba(20, 24, 31, .82); color: #fff; font-size: 13px; font-weight: 600;
         backdrop-filter: blur(8px); box-shadow: 0 4px 14px rgba(0,0,0,.35);
         transition: background .15s, transform .1s; }
  .btn:hover { background: rgba(0, 95, 184, .95); }
  .btn:active { transform: scale(.97); }
  .btn svg { width: 16px; height: 16px; }
  .panel { width: 300px; max-height: 380px; overflow: auto; border-radius: 10px;
           background: #fbfbfd; color: #1b1f24; border: 1px solid rgba(0,0,0,.12);
           box-shadow: 0 12px 32px rgba(0,0,0,.35); padding: 6px; display: none; }
  .panel.show { display: block; }
  .title { font-size: 12px; color: #5b6573; padding: 6px 8px 8px; line-height: 1.35;
           border-bottom: 1px solid #e6e8ec; margin-bottom: 4px; overflow: hidden;
           display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .row { display: grid; grid-template-columns: 84px 1fr auto; align-items: center; gap: 8px;
         width: 100%; padding: 7px 8px; border: 0; border-radius: 6px; background: none;
         font-size: 13px; color: inherit; text-align: left; cursor: pointer; }
  .row:hover { background: #e8f1fc; }
  .row .q { font-weight: 600; }
  .row .d { color: #6b7685; font-size: 12px; }
  .row .s { color: #3d4652; font-size: 12px; font-variant-numeric: tabular-nums; }
  .row.pick .q::after { content: " \\2022"; color: #0067c0; }
  .note { font-size: 11px; color: #0067c0; padding: 0 8px 6px; }
  .note.muted { color: #6b7685; }
  .sep { height: 1px; background: #e6e8ec; margin: 4px 2px; }
  .link { display: block; width: 100%; padding: 7px 8px; border: 0; border-radius: 6px; background: none;
          text-align: left; font-size: 13px; color: #0067c0; cursor: pointer; }
  .link:hover { background: #e8f1fc; }
  .msg { padding: 12px 10px; font-size: 13px; color: #3d4652; line-height: 1.4; }
  .msg.err { color: #b42318; }
  .spin { display: inline-block; width: 12px; height: 12px; margin-right: 8px; vertical-align: -1px;
          border: 2px solid #c7d4e5; border-top-color: #0067c0; border-radius: 50%;
          animation: r .8s linear infinite; }
  @keyframes r { to { transform: rotate(360deg); } }
  @media (prefers-color-scheme: dark) {
    .panel { background: #2b2b2f; color: #f1f1f3; border-color: rgba(255,255,255,.1); }
    .title { color: #a9b0bb; border-color: #3a3a40; }
    .row:hover, .link:hover { background: #3a3f4a; }
    .row .d { color: #a0a8b4; } .row .s { color: #d4d8de; }
    .note { color: #6cb6ff; }
    .sep { background: #3a3a40; } .msg { color: #d4d8de; } .link { color: #6cb6ff; }
  }
</style>
<div class="wrap">
  <button class="btn">
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"
         stroke-linejoin="round"><path d="M8 2v8M4.5 6.8 8 10.3l3.5-3.5M3 13.5h10"/></svg>
    <span></span>
  </button>
  <div class="panel"></div>
</div>`;
  const wrap = root.querySelector(".wrap");
  const btn = root.querySelector(".btn");
  btn.title = T("menuLink");
  btn.querySelector("span").textContent = T("download");
  const panel = root.querySelector(".panel");
  (document.body || document.documentElement).appendChild(host);

  // ---- which video, and where ----
  function usable(v) {
    if (!v.isConnected) return null;
    const r = v.getBoundingClientRect();
    if (r.width < MIN_W || r.height < MIN_H) return null;
    if (r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) return null;
    const cs = getComputedStyle(v);
    if (cs.visibility === "hidden" || cs.display === "none" || +cs.opacity === 0) return null;
    return r;
  }

  function target(video) {
    const page = location.href;
    if (VIDEO_PAGE.test(page)) return { url: page, media: true };
    if (FEED_SITE.test(location.hostname)) return null; // home/feed previews
    const src = video.currentSrc || video.src || "";
    if (/^https?:/i.test(src)) return { url: src, media: false };
    return { url: page, media: true }; // a stream: let Grabwell look at the page
  }

  function inside(r, x, y) {
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  }

  function update() {
    if (!enabled || document.fullscreenElement) {
      wrap.classList.remove("show");
      return;
    }
    if (!pinned) {
      let best = null;
      for (const v of document.querySelectorAll("video")) {
        const r = usable(v);
        if (!r || !target(v)) continue;
        if (!seen.has(v)) {
          seen.add(v);
          introUntil = Date.now() + 3500;
        }
        if (inside(r, mouse.x, mouse.y)) {
          best = { v, r };
          break;
        }
        if (!best || r.width * r.height > best.r.width * best.r.height) best = { v, r };
      }
      const hovering = best && inside(best.r, mouse.x, mouse.y);
      current = best && (hovering || Date.now() < introUntil) ? best : null;
    } else if (current) {
      current.r = current.v.getBoundingClientRect();
    }
    if (!current) {
      wrap.classList.remove("show");
      return;
    }
    // pick a free corner once per video (re-checked when the video moves or resizes)
    const r = current.r;
    const key = `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)}x${Math.round(r.height)}`;
    if (current.v !== spot.video || key !== spot.key) {
      wrap.classList.add("show"); // so the button has a size to measure
      spot = { video: current.v, key, ...chooseSpot(current.v, r) };
    }
    // anchor the side the menu grows away from
    if (spot.alignLeft) {
      wrap.style.left = `${Math.round(spot.x)}px`;
      wrap.style.right = "auto";
    } else {
      wrap.style.left = "auto";
      wrap.style.right = `${Math.round(innerWidth - spot.x - (btn.offsetWidth || 110))}px`;
    }
    wrap.style.top = `${Math.round(spot.y)}px`;
    wrap.style.alignItems = spot.alignLeft ? "flex-start" : "flex-end";
    wrap.classList.add("show");
  }

  // ---- placement: stay off the player's own buttons ----
  let spot = { video: null, key: "" };

  // Is something of the page (a button, a label...) drawn over this part of the video?
  function occupied(video, vr, x, y, w, h) {
    const pts = [[x + 3, y + 3], [x + w - 3, y + 3], [x + 3, y + h - 3], [x + w - 3, y + h - 3], [x + w / 2, y + h / 2]];
    const big = vr.width * vr.height * 0.6;
    for (const [px, py] of pts) {
      if (px < 0 || py < 0 || px >= innerWidth || py >= innerHeight) return true;
      for (const el of document.elementsFromPoint(px, py)) {
        if (el === host) continue; // our own button
        if (el === video || el.contains(video)) break; // reached the video: nothing on top here
        const er = el.getBoundingClientRect();
        if (er.width * er.height >= big) continue; // a see-through layer over the whole player
        const cs = getComputedStyle(el);
        if (cs.visibility === "hidden" || +cs.opacity < 0.1 || cs.pointerEvents === "none") continue;
        return true;
      }
    }
    return false;
  }

  function chooseSpot(video, vr) {
    const bw = btn.offsetWidth || 110;
    const bh = btn.offsetHeight || 32;
    const m = 12;
    const right = vr.right - bw - m;
    const left = vr.left + m;
    const candidates = [
      { x: right, y: vr.top + m },                    // top-right (usual)
      { x: left, y: vr.top + m, alignLeft: true },     // top-left
      { x: right, y: vr.top + m + bh + 14 },          // just under the top-right controls
      { x: left, y: vr.top + m + bh + 14, alignLeft: true },
      { x: vr.left + (vr.width - bw) / 2, y: vr.top + m }, // top-center
    ];
    for (const c of candidates) {
      if (!occupied(video, vr, c.x, c.y, bw, bh)) return clamp(c, bw, bh);
    }
    return clamp(candidates[0], bw, bh);
  }

  function clamp(c, bw, bh) {
    return { ...c, x: Math.min(Math.max(8, c.x), innerWidth - bw - 8), y: Math.min(Math.max(8, c.y), innerHeight - bh - 8) };
  }

  let raf = 0;
  const schedule = () => {
    if (!raf) raf = requestAnimationFrame(() => ((raf = 0), update()));
  };
  document.addEventListener(
    "mousemove",
    (e) => {
      mouse = { x: e.clientX, y: e.clientY };
      schedule();
    },
    { passive: true, capture: true }
  );
  addEventListener("scroll", schedule, { passive: true, capture: true });
  addEventListener("resize", schedule, { passive: true });
  document.addEventListener("fullscreenchange", () => {
    closeMenu();
    schedule();
  });
  setInterval(schedule, 700); // players swap videos without events (YouTube navigation)

  // ---- the menu ----
  function fmtSize(n) {
    if (!n) return "";
    const u = ["B", "KB", "MB", "GB"];
    let i = 0;
    while (n >= 1024 && i < u.length - 1) {
      n /= 1024;
      i++;
    }
    return `${n.toFixed(i >= 2 ? 1 : 0)} ${u[i]}`;
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function message(text, err = false, spin = false) {
    panel.replaceChildren();
    const m = el("div", err ? "msg err" : "msg");
    if (spin) m.append(el("span", "spin"));
    m.append(text);
    panel.append(m);
  }

  const RELOADED = T("reloaded"); // read now: after a reload this page can't ask for it
  function send(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (r) => resolve(chrome.runtime.lastError ? { ok: false, error: RELOADED } : r));
      } catch {
        resolve({ ok: false, error: RELOADED });
      }
    });
  }

  async function sendAndClose(msg, done) {
    const r = await send(msg);
    if (r && r.ok) {
      message(done);
      setTimeout(closeMenu, 1400);
    } else {
      message((r && r.error) || T("noAnswer"), true);
    }
  }

  function render(info, t) {
    panel.replaceChildren();
    if (info.title) panel.append(el("div", "title", info.title));
    if (info.engine === "native") panel.append(el("div", "note", T(info.stream ? "foundPlayer" : "found")));
    else if (info.engine === "ytdlp") panel.append(el("div", "note muted", T("readYtdlp")));
    const page = location.href;
    if (info.kind === "playlist") {
      panel.append(el("div", "msg", T("playlist", info.playlist_title, info.playlist_count)));
    }
    for (const q of info.qualities || []) {
      const row = el("button", "row" + (q.key === info.default ? " pick" : ""));
      row.append(el("span", "q", q.label), el("span", "d", q.detail), el("span", "s", fmtSize(q.size)));
      row.title = `${T("download")}: ${q.label} ${q.detail}`;
      row.addEventListener("click", () =>
        sendAndClose(
          { type: "download", url: info.url, quality: q.key, title: info.title, referer: info.referer || page,
            stream: !!info.stream, engine: info.engine || "", file: !!info.file },
          T("downloading", q.label)
        )
      );
      panel.append(row);
    }
    panel.append(el("div", "sep"));
    if (info.kind === "both" || info.kind === "playlist") {
      const all = el("button", "link", info.playlist_count ? T("wholeCount", info.playlist_count) : T("whole"));
      all.addEventListener("click", () =>
        sendAndClose({ type: "open", url: t.url, media: true }, T("opened"))
      );
      panel.append(all);
    }
    if (info.engine === "native") return; // found with this page's headers: no desktop dialog needed
    const more = el("button", "link", T("more"));
    more.addEventListener("click", () =>
      sendAndClose({ type: "open", url: info.kind === "both" ? info.url : t.url, media: true }, T("opened"))
    );
    panel.append(more);
  }

  function renderFiles(files) {
    panel.replaceChildren();
    panel.append(el("div", "title", document.title || "Video"),
                 el("div", "note", T("filesFound")));
    for (const f of files.slice(0, 6)) {
      const name = decodeURIComponent(f.url.split("?")[0].split("/").pop() || "video").slice(0, 40);
      const row = el("button", "row");
      row.append(el("span", "q", ((f.type || "video/mp4").split("/")[1] || "video").toUpperCase()),
                 el("span", "d", name), el("span", "s", fmtSize(f.size)));
      row.addEventListener("click", () =>
        sendAndClose({ type: "open", url: f.url, media: false, referer: f.frameUrl || location.href }, T("sent"))
      );
      panel.append(row);
    }
  }

  // ---- finding the video: Grabwell's own grabber first, yt-dlp only as an extra ----
  const streamCache = new Map(); // stream url -> Promise of Grabwell's answer
  function streamLookup(s) {
    if (!streamCache.has(s.url)) {
      streamCache.set(s.url, send({ type: "formats", url: s.url, stream: true, referer: s.frameUrl || location.href }));
    }
    return streamCache.get(s.url);
  }
  function pageLookup(url) {
    const hit = cache.get(url);
    if (!hit || hit.at < Date.now() - 20000) cache.set(url, { at: Date.now(), result: send({ type: "formats", url }) });
    return cache.get(url).result;
  }

  // 1) streams the player loaded  2) the page address  3) plain video files the player loaded
  async function resolve(t) {
    const answer = await send({ type: "sniffed" });
    const list = (answer && answer.list) || [];
    // A player loads several playlists at once: the main one, a quality, and often a separate audio
    // one. Ask about the latest burst together and take the best: with video, most qualities.
    const streams = list.filter((x) => x.kind !== "file");
    const withResult = (s, r) => ({ ...r, referer: r.referer || s.frameUrl || location.href });
    const usable = (r) => r && r.ok && (r.qualities || []).length;
    const score = (r) => (r.has_video === false ? 0 : 1000) + (r.video_count || 0);
    let last = null;
    let audioOnly = null; // kept as the last resort
    // one at a time (fewer requests to the site); stop once the main playlist (2+ qualities) turns up
    const burst = streams.filter((x) => x.recent).slice(0, 6);
    const answers = [];
    for (const s of burst) {
      const r = await streamLookup(s);
      answers.push({ s, r });
      if (r && !r.ok && !r.unsupported) streamCache.delete(s.url); // passing problem: retry next time
      if (r && r.drm) return r; // copy-protected: the page's other streams will be too
      last = r || last;
      if (usable(r) && (r.video_count || 0) >= 2) break;
    }
    const good = answers.filter((a) => usable(a.r)).sort((a, b) => score(b.r) - score(a.r));
    if (good.length && good[0].r.has_video !== false) return withResult(good[0].s, good[0].r);
    if (good.length) audioOnly = withResult(good[0].s, good[0].r);
    for (const s of streams.filter((x) => !x.recent).slice(0, 4)) { // older streams, newest first
      const r = await streamLookup(s);
      if (r && r.drm) return r;
      if (usable(r) && r.has_video !== false) return withResult(s, r);
      if (usable(r) && !audioOnly) audioOnly = withResult(s, r);
      if (r && !r.ok && !r.unsupported) streamCache.delete(s.url);
      last = r || last;
    }
    const r = await pageLookup(t.url);
    if (r && r.ok && (r.has_video !== false || !audioOnly)) return r;
    if (r && r.needs_addon && !audioOnly) return r; // YouTube & co. with the add-on off
    if (r && !r.unsupported) cache.delete(t.url);
    if (r && r.drm) return r;
    if (audioOnly) return audioOnly; // sound is all this page's player gave us
    const files = list.filter((x) => x.kind === "file");
    if (files.length) return { ok: true, filesOnly: true, files };
    return { ...(last && !last.ok ? last : r || {}), ok: false, nothingCaught: !list.length,
             try_addon: !!(r && r.try_addon) };
  }

  let pending = null; // the lookup started when the mouse reached the button
  // Which video is playing: a new episode in the same player gets a new source and length.
  function videoKey(t) {
    const v = current && current.v;
    return `${t.url}|${v ? v.currentSrc || v.src : ""}|${v && isFinite(v.duration) ? Math.round(v.duration) : ""}`;
  }
  function lookup(t) {
    const key = videoKey(t);
    if (!pending || pending.key !== key || pending.at < Date.now() - 15000) {
      pending = { key, at: Date.now(), result: resolve(t) };
    }
    return pending.result;
  }

  async function openMenu() {
    if (!current) return;
    const t = target(current.v);
    if (!t) return;
    pinned = true;
    panel.classList.add("show");
    if (!t.media) {
      // a plain video file: hand it over like any download
      panel.replaceChildren();
      const row = el("button", "row");
      row.append(el("span", "q", T("videoFile")), el("span", "d", t.url.split("/").pop().split("?")[0].slice(0, 40)), el("span", "s", ""));
      row.addEventListener("click", () =>
        sendAndClose({ type: "open", url: t.url, media: false, referer: location.href }, T("sent"))
      );
      panel.append(el("div", "title", document.title), row);
      return;
    }
    let waiting = true;
    setTimeout(() => waiting && pinned && message(T("looking"), false, true), 120);
    const info = await lookup(t);
    waiting = false;
    pending = null; // the next click looks again (the player may have loaded more by then)
    if (!pinned) return;
    if (info.filesOnly) return renderFiles(info.files);
    if (info.ok) return render(info, t);
    const addonLink = (label) => {
      const a = el("button", "link", label); // Grabwell explains the add-on and asks there, not in the page
      a.addEventListener("click", () => sendAndClose({ type: "open", url: t.url, media: true }, T("opened")));
      panel.append(a);
    };
    if (info.needs_addon) {
      message(info.error);
      return addonLink(T("turnOn"));
    }
    let text = info.error || T("noAnswer");
    if (info.nothingCaught && !info.drm) {
      text += " " + T("playFirst");
    }
    message(text, !info.nothingCaught);
    if (info.try_addon) addonLink(T("tryAddon"));
  }

  function closeMenu() {
    pinned = false;
    panel.classList.remove("show");
    panel.replaceChildren();
    schedule();
  }

  btn.addEventListener("mouseenter", () => {
    const t = current && target(current.v);
    if (t && t.media) lookup(t);
  });
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    e.preventDefault();
    if (panel.classList.contains("show")) closeMenu();
    else openMenu();
  });
  // keep clicks on our UI away from the player (no pause/play)
  for (const ev of ["mousedown", "mouseup", "pointerdown", "pointerup", "dblclick"]) {
    wrap.addEventListener(ev, (e) => e.stopPropagation());
  }
  document.addEventListener(
    "mousedown",
    (e) => {
      if (pinned && !e.composedPath().includes(host)) closeMenu();
    },
    true
  );
  document.addEventListener("keydown", (e) => {
    if (pinned && e.key === "Escape") closeMenu();
  });

  // the popup's "Download button on videos" switch (read last: everything above exists now)
  chrome.storage.local.get({ overlay: true }, (s) => {
    enabled = s.overlay;
    schedule();
  });
  chrome.storage.onChanged.addListener((c) => {
    if (c.overlay) {
      enabled = c.overlay.newValue;
      if (!enabled) closeMenu();
      schedule();
    }
  });
})();
