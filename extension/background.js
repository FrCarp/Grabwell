// Hands browser downloads, links and video pages to the Grabwell app on 127.0.0.1.
// words come from _locales, in the browser's language
const T = (key, ...values) => chrome.i18n.getMessage(key, values.map(String));
const DEFAULTS = { enabled: true, port: 9614 };
let appCache = { info: null, at: 0 };
const letBrowserHandle = new Set(); // URLs we gave back to the browser

// Sites where "download the video / playlist on this page" makes sense.
const VIDEO_SITES = [
  "*://*.youtube.com/*", "*://youtu.be/*", "*://*.youtube-nocookie.com/*",
  "*://*.vimeo.com/*", "*://*.dailymotion.com/*", "*://dai.ly/*", "*://*.soundcloud.com/*",
  "*://*.twitch.tv/*", "*://*.tiktok.com/*", "*://*.bilibili.com/*", "*://*.rumble.com/*",
  "*://*.bandcamp.com/*",
];

// For download links whose address has no file extension (download.php?id=...).
const MIME_EXT = {
  "application/zip": "zip", "application/x-zip-compressed": "zip", "application/x-7z-compressed": "7z",
  "application/vnd.rar": "rar", "application/x-rar-compressed": "rar", "application/gzip": "gz",
  "application/x-msdownload": "exe", "application/x-msi": "msi", "application/x-iso9660-image": "iso",
  "application/vnd.android.package-archive": "apk", "application/pdf": "pdf",
  "video/mp4": "mp4", "video/x-matroska": "mkv", "video/webm": "webm", "video/quicktime": "mov",
  "audio/mpeg": "mp3", "audio/flac": "flac", "audio/wav": "wav", "audio/mp4": "m4a",
};

async function settings() {
  return chrome.storage.local.get(DEFAULTS);
}

// ---- talking to Grabwell: every request carries the token Grabwell gave us when the user approved pairing
async function request(path, body, timeoutMs) {
  const { port, token } = await chrome.storage.local.get({ port: 9614, token: "" });
  const init = { method: body ? "POST" : "GET", headers: { "X-Grabwell": "1" } };
  if (token) init.headers["X-Grabwell-Token"] = token;
  if (body) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { ...init, signal: ctrl.signal });
    if (r.status === 401) {
      const e = new Error("not paired");
      e.notPaired = true;
      throw e;
    }
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally {
    clearTimeout(timer);
  }
}

let pairing = null; // one pairing question at a time
function pair() {
  if (!pairing) {
    const browser = (navigator.userAgentData && navigator.userAgentData.brands
      ? navigator.userAgentData.brands.map((b) => b.brand).filter((b) => !/not.?a.?brand|chromium/i.test(b))[0]
      : "") || "Chrome";
    pairing = request("/pair", { browser }, 130000) // the user has two minutes to click Allow
      .then(async (r) => {
        await chrome.storage.local.set({ token: r.token || "" });
        appCache.at = 0;
        return !!r.token;
      })
      .catch(() => false)
      .finally(() => setTimeout(() => (pairing = null), 1000));
  }
  return pairing;
}

// A request; if Grabwell says we're not paired (first use, or "Disconnect all"), pair and try once more.
async function api(path, body, timeoutMs = 1500) {
  try {
    return await request(path, body, timeoutMs);
  } catch (e) {
    if (!e.notPaired) throw e;
    await chrome.storage.local.remove("token");
    if (!(await pair())) throw new Error("Grabwell did not allow this browser to connect.");
    return await request(path, body, timeoutMs);
  }
}

async function appInfo(force = false) {
  if (!force && Date.now() - appCache.at < 20000) return appCache.info;
  try {
    appCache.info = await api("/ping");
  } catch {
    appCache.info = null;
  }
  appCache.at = Date.now();
  await updateBadge();
  return appCache.info;
}

// Badge: nothing when all is well, "off" when the app is not running,
// a dash when capturing is switched off in the popup.
async function updateBadge() {
  const { enabled } = await settings();
  if (!appCache.info) {
    chrome.action.setBadgeText({ text: T("off") });
    chrome.action.setBadgeBackgroundColor({ color: "#c62828" });
    chrome.action.setTitle({ title: T("notRunning") });
  } else if (!enabled) {
    chrome.action.setBadgeText({ text: "–" });
    chrome.action.setBadgeBackgroundColor({ color: "#7b8794" });
    chrome.action.setTitle({ title: T("captureOff") });
  } else {
    chrome.action.setBadgeText({ text: "" });
    chrome.action.setTitle({ title: "Grabwell" });
  }
}

// "example.co.uk" for "cdn.media.example.co.uk": close enough to the browser's "site" for cookie rules.
function baseDomain(host) {
  const parts = (host || "").toLowerCase().split(".").filter(Boolean);
  if (parts.length <= 2 || /^\d+$/.test(parts[parts.length - 1])) return parts.join(".");
  const sld = parts[parts.length - 2];
  const short = parts[parts.length - 1].length === 2 && /^(co|com|org|net|gov|ac|edu|or|ne|go)$/.test(sld);
  return parts.slice(short ? -3 : -2).join(".");
}

function sameSite(a, b) {
  try {
    return baseDomain(new URL(a).hostname) === baseDomain(new URL(b).hostname);
  } catch {
    return false;
  }
}

// Only the cookies the browser itself would send with this request: when the file is on
// another site than the page, browsers only send cookies marked SameSite=None.
async function cookieHeader(url, pageUrl) {
  try {
    const cookies = await chrome.cookies.getAll({ url });
    const first = !pageUrl || sameSite(url, pageUrl);
    return cookies
      .filter((c) => first || c.sameSite === "no_restriction")
      .map((c) => `${c.name}=${c.value}`)
      .join("; ");
  } catch {
    return "";
  }
}

async function sendToApp(url, referer, filename, media = false) {
  const cookies = media ? "" : await cookieHeader(url, referer);
  await api("/add", { url, referer: referer || "", cookies, filename: filename || "", media });
}

function extFromName(name) {
  const m = /\.([a-z0-9]{1,10})$/i.exec(name || "");
  return m ? m[1].toLowerCase() : "";
}

function extFromUrl(url) {
  try {
    const path = decodeURIComponent(new URL(url).pathname);
    return extFromName(path.split("/").pop());
  } catch {
    return "";
  }
}

function baseName(path) {
  return (path || "").split(/[\\/]/).pop();
}

function createMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: "sg-link", title: T("menuLink"), contexts: ["link"] });
    chrome.contextMenus.create({
      id: "sg-media",
      title: T("menuFile"),
      contexts: ["image", "video", "audio"],
      targetUrlPatterns: ["http://*/*", "https://*/*"], // not for blob: streams
    });
    chrome.contextMenus.create({
      id: "sg-page",
      title: T("menuPage"),
      contexts: ["page", "video", "frame"],
      documentUrlPatterns: VIDEO_SITES,
    });
  });
}

chrome.runtime.onInstalled.addListener(() => {
  createMenus();
  appInfo(true);
});
chrome.runtime.onStartup.addListener(() => appInfo(true));
chrome.storage.onChanged.addListener(() => {
  appCache.at = 0;
  appInfo(true);
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const page = info.menuItemId === "sg-page";
  const url = page ? info.pageUrl || (tab && tab.url) : info.linkUrl || info.srcUrl;
  if (!url || !/^https?:/i.test(url)) return;
  try {
    await sendToApp(url, page ? "" : info.pageUrl || (tab && tab.url), "", page);
  } catch (e) {
    console.warn("Grabwell is not running:", e);
    appCache.info = null;
    updateBadge();
  }
});

// Decide once the browser knows the real file name (it may come from the
// server's Content-Disposition header, not the address).
chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  suggest(); // keep the browser's own name; we only decide whether to take over
  maybeCapture(item);
});

async function maybeCapture(item) {
  const url = item.finalUrl || item.url;
  if (letBrowserHandle.delete(url)) return;
  if (!/^https?:/i.test(url) || item.state !== "in_progress") return;
  const { enabled } = await settings();
  if (!enabled) return;
  let info = await appInfo();
  if (!info) return;
  if (!info.paired) {
    if (!(await pair())) return; // not approved: the browser keeps the download
    info = await appInfo(true);
    if (!info || !info.paired) return;
  }
  const mime = (item.mime || "").split(";")[0].trim().toLowerCase();
  const ext = extFromName(baseName(item.filename)) || extFromUrl(url) || MIME_EXT[mime] || "";
  if (!(info.capture_extensions || []).includes(ext)) return;
  try {
    await chrome.downloads.cancel(item.id);
    await chrome.downloads.erase({ id: item.id });
  } catch {
    return; // already finished or gone
  }
  try {
    await sendToApp(url, item.referrer, baseName(item.filename));
  } catch (e) {
    console.warn("Grabwell did not accept the download, giving it back to the browser:", e);
    appCache.at = 0;
    letBrowserHandle.add(url);
    chrome.downloads.download({ url });
  }
}

const NOT_RUNNING = T("notRunningTry");

// ---- stream detection: what each tab's video players load ----
// HLS (.m3u8) and DASH (.mpd) playlists, and plain audio/video files over 2 MB.
const SUPPORTED_ELSEWHERE = /(^|\.)(googlevideo\.com|youtube\.com|ytimg\.com)$/i; // handled by the page link
function streamKind(url, headers) {
  let path = "";
  let host = "";
  try {
    const u = new URL(url);
    path = u.pathname.toLowerCase();
    host = u.hostname;
  } catch {
    return null;
  }
  if (SUPPORTED_ELSEWHERE.test(host)) return null;
  const ct = (headers["content-type"] || "").split(";")[0].trim().toLowerCase();
  if (/\.m3u8$/.test(path) || /mpegurl/.test(ct)) return { kind: "hls" };
  if (/\.mpd$/.test(path) || ct === "application/dash+xml") return { kind: "dash" };
  if (/^(video|audio)\//.test(ct) && !/mp2t|mp4a-latm/.test(ct) && !/\.(ts|m4s|aac|m4f|cmfv|cmfa)$/.test(path)) {
    const total = (headers["content-range"] || "").split("/")[1];
    const size = +(total && total !== "*" ? total : headers["content-length"] || 0);
    if (size && size < 2 * 1024 * 1024) return null; // thumbnails, previews, fragments
    return { kind: "file", size: size || null, type: ct };
  }
  return null;
}

const sniffKey = (tabId) => `sniff:${tabId}`;

async function remember(tabId, item) {
  const key = sniffKey(tabId);
  const list = (await chrome.storage.session.get(key))[key] || [];
  if (list.some((x) => x.url === item.url)) return;
  list.push(item);
  await chrome.storage.session.set({ [key]: list.slice(-40) });
}

chrome.webRequest.onHeadersReceived.addListener(
  (d) => {
    if (d.tabId < 0 || d.statusCode >= 400) return;
    const headers = {};
    for (const h of d.responseHeaders || []) headers[h.name.toLowerCase()] = h.value || "";
    const found = streamKind(d.url, headers);
    if (!found) return;
    remember(d.tabId, {
      url: d.url,
      ...found,
      frameUrl: d.documentUrl || d.initiator || "",
      frameId: d.frameId,
      time: Date.now(),
    });
  },
  { urls: ["http://*/*", "https://*/*"], types: ["xmlhttprequest", "media", "other"] },
  ["responseHeaders"]
);
// a new page in the tab: forget the old page's streams
// The page or its player moved on (next episode): forget what the old one played.
async function forgetFrame(tabId, frameId) {
  if (frameId === 0) return chrome.storage.session.remove(sniffKey(tabId));
  const key = sniffKey(tabId);
  const list = (await chrome.storage.session.get(key))[key] || [];
  await chrome.storage.session.set({ [key]: list.filter((s) => s.frameId !== frameId) });
}
chrome.webNavigation.onCommitted.addListener((d) => forgetFrame(d.tabId, d.frameId)); // page or player reloaded
chrome.webNavigation.onHistoryStateUpdated.addListener((d) => forgetFrame(d.tabId, d.frameId)); // changed without reload
chrome.tabs.onRemoved.addListener((tabId) => chrome.storage.session.remove(sniffKey(tabId)));

// Best candidates first: what the player loaded most recently (the video playing now). Within that
// latest burst, master playlists before their quality playlists, then files (biggest first).
const BURST_MS = 20000;
async function sniffedFor(tabId) {
  const list = (await chrome.storage.session.get(sniffKey(tabId)))[sniffKey(tabId)] || [];
  if (!list.length) return [];
  const newest = Math.max(...list.map((s) => s.time));
  const rank = (s) =>
    s.kind === "file" ? 3 : /master|playlist|manifest/i.test(s.url) ? 0 : s.kind === "hls" ? 1 : 2;
  const recent = (s) => newest - s.time <= BURST_MS;
  return list
    .map((s) => ({ ...s, recent: recent(s) }))
    .sort((a, b) =>
      (recent(b) - recent(a)) ||                     // the current video's streams first
      (recent(a) ? rank(a) - rank(b) : 0) ||          // among those: master, playlists, files
      (a.kind === "file" && b.kind === "file" ? (b.size || 0) - (a.size || 0) : 0) ||
      b.time - a.time);                               // then newest first
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg) return;
  if (msg.type === "pair") {
    pair().then((ok) => appInfo(true).then((info) => reply({ ok, info })));
    return true;
  }
  if (msg.type === "status") {
    appInfo(true).then((info) => reply({ info }));
    return true;
  }
  // from the on-video menu (content.js)
  if (msg.type === "sniffed") {
    sniffedFor(sender.tab ? sender.tab.id : -1).then((list) => reply({ list }));
    return true;
  }
  if (msg.type === "formats" && msg.stream) {
    cookieHeader(msg.url, msg.referer).then((cookies) =>
      api("/formats", { url: msg.url, stream: true, referer: msg.referer || "", cookies,
                        user_agent: navigator.userAgent, title: (sender.tab && sender.tab.title) || "" }, 90000)
        .then(reply)
        .catch(() => reply({ ok: false, error: NOT_RUNNING }))
    );
    return true;
  }
  if (msg.type === "formats") {
    api("/formats", { url: msg.url }, 90000)
      .then(reply)
      .catch(() => reply({ ok: false, error: NOT_RUNNING }));
    return true;
  }
  if (msg.type === "download") {
    const own = msg.stream || msg.engine === "native"; // Grabwell fetches it like the page's player
    const extra = own ? cookieHeader(msg.url, msg.referer) : Promise.resolve("");
    extra.then((cookies) => api("/add", { url: msg.url, media: true, quality: msg.quality,
                  title: msg.title || (own && sender.tab && sender.tab.title) || "",
                  referer: msg.referer || "", stream: !!msg.stream, cookies,
                  engine: msg.engine || "", file: !!msg.file,
                  user_agent: own ? navigator.userAgent : "" }))
      .then(() => reply({ ok: true }))
      .catch(() => reply({ ok: false, error: NOT_RUNNING }));
    return true;
  }
  if (msg.type === "open") {
    const referer = msg.referer || (sender.tab && sender.tab.url) || "";
    sendToApp(msg.url, msg.media ? "" : referer, "", !!msg.media)
      .then(() => reply({ ok: true }))
      .catch(() => reply({ ok: false, error: NOT_RUNNING }));
    return true;
  }
});
