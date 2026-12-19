const $ = (id) => document.getElementById(id);
// words come from _locales, in the browser's language
const T = (key, ...values) => chrome.i18n.getMessage(key, values.map(String));
for (const e of document.querySelectorAll("[data-t]")) e.textContent = T(e.dataset.t);

async function refresh() {
  const { info } = await chrome.runtime.sendMessage({ type: "status" });
  const box = $("status");
  const paired = info && info.paired;
  box.className = paired ? "ok" : "bad";
  $("statusText").textContent = !info ? T("notRunning")
    : paired ? T("connected", info.version) : T("notConnected");
  $("pair").hidden = !info || paired;
  const n = info && info.capture_extensions ? info.capture_extensions.length : 0;
  $("types").textContent = info && !paired
    ? T("pairHelp")
    : info
    ? T("types", n)
    : T("startFirst");
}

(async () => {
  const s = await chrome.storage.local.get({ enabled: true, port: 9614, overlay: true });
  $("overlay").checked = s.overlay;
  $("overlay").addEventListener("change", (e) => chrome.storage.local.set({ overlay: e.target.checked }));
  $("enabled").checked = s.enabled;
  $("port").value = s.port;
  $("enabled").addEventListener("change", (e) => chrome.storage.local.set({ enabled: e.target.checked }));
  $("port").addEventListener("change", async (e) => {
    const port = parseInt(e.target.value, 10);
    if (port >= 1024 && port <= 65535) {
      await chrome.storage.local.set({ port });
      refresh();
    }
  });
  $("pair").addEventListener("click", async () => {
    $("pair").disabled = true;
    $("pair").textContent = T("clickAllow");
    await chrome.runtime.sendMessage({ type: "pair" });
    $("pair").disabled = false;
    $("pair").textContent = T("connect");
    refresh();
  });
  refresh();
})();
