import { langName, t, translatePage } from "./i18n.js";
import { LANGS } from "./ocr/languages.js";

const $ = (id) => document.getElementById(id);
const defaults = { imgSrc: "auto", dst: "es", autoSites: [], shots: true };

function setStatus(color, text) {
  $("dot").style.background = `var(--${color})`;
  $("status-text").textContent = text;
}

const languages = () => Object.keys(LANGS).map((l) => new Option(langName(l), l))
  .sort((a, b) => a.text.localeCompare(b.text, t("lang")));

// El traductor de Chrome descarga cada par de idiomas una vez, y solo a partir
// de un clic: acá se ofrecen los que faltan.
async function showPacks() {
  const box = $("packs");
  const { engine } = await chrome.storage.local.get("engine");
  if (!globalThis.Translator || engine?.backend === "openai") return void (box.hidden = true);
  const { imgSrc, dst } = await chrome.storage.sync.get(defaults);
  const { needPairs } = await chrome.storage.session.get({ needPairs: [] });
  const wanted = new Map(needPairs.map((p) => [p.join(">"), p]));
  if (imgSrc !== "auto") wanted.set(`${imgSrc}>${dst}`, [imgSrc, dst]);
  const missing = [];
  for (const [src, to] of wanted.values()) {
    if (src === to) continue;
    const state = await Translator.availability({ sourceLanguage: src, targetLanguage: to }).catch(() => "unavailable");
    if (state === "downloadable" || state === "downloading") missing.push([src, to]);
  }
  box.replaceChildren(...missing.map(([src, to]) => {
    const b = document.createElement("button");
    const pair = [langName(src), langName(to)];
    b.textContent = t("pGet", ...pair);
    b.onclick = async () => {
      b.disabled = true;
      b.textContent = t("pGetting", ...pair, "");
      try {
        const tr = await Translator.create({
          sourceLanguage: src, targetLanguage: to,
          monitor: (m) => m.addEventListener("downloadprogress", (e) => {
            b.textContent = t("pGetting", ...pair, `${Math.round(e.loaded * 100)} %`);
          }),
        });
        tr.destroy();
        const { needPairs } = await chrome.storage.session.get({ needPairs: [] });
        await chrome.storage.session.set({ needPairs: needPairs.filter(([s, d]) => s !== src || d !== to) });
        await showPacks();
      } catch (e) {
        b.disabled = false;
        b.textContent = t("pGetRetry", ...pair);
        b.title = e.message;
      }
    };
    return b;
  }));
  box.hidden = !missing.length;
}

async function main() {
  translatePage();
  $("imgSrc").replaceChildren(new Option(t("pAuto"), "auto"), ...languages());
  $("dst").replaceChildren(...languages());
  chrome.commands.getAll().then((all) => {
    const key = all.find((c) => c.name === "toggle")?.shortcut;
    if (key) $("shortcut").textContent = t("pShortcut", key);
  });
  const settings = await chrome.storage.sync.get(defaults);
  $("imgSrc").value = settings.imgSrc;
  $("dst").value = settings.dst;
  $("imgSrc").onchange = () => chrome.storage.sync.set({ imgSrc: $("imgSrc").value }).then(showPacks);
  $("dst").onchange = () => chrome.storage.sync.set({ dst: $("dst").value }).then(showPacks);
  $("shots").checked = settings.shots;
  $("shots").onchange = () => chrome.storage.sync.set({ shots: $("shots").checked });
  $("settings").onclick = () => chrome.runtime.openOptionsPage();
  $("files").onclick = () => chrome.tabs.create({ url: "files.html" });
  showPacks();

  chrome.runtime.sendMessage({ type: "ping" }, (r) => {
    if (!r || r.kind === "error") {
      const err = r?.error || chrome.runtime.lastError?.message || t("errNoReply");
      setStatus("err", t("pOffline"));
      $("status").title = err;
      return;
    }
    const cold = r.info === "cold";
    setStatus(cold ? "warn" : "ok", cold ? t("pCold", r.backend) : r.backend);
    $("status").title = $("status-text").textContent;
  });

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let host = "";
  try { host = new URL(tab.url).hostname; } catch {}
  $("auto").checked = settings.autoSites.includes(host);
  $("auto").onchange = async () => {
    const s = await chrome.storage.sync.get(defaults);
    const sites = new Set(s.autoSites);
    $("auto").checked ? sites.add(host) : sites.delete(host);
    await chrome.storage.sync.set({ autoSites: [...sites] });
    if ($("auto").checked) send({ type: "set", enabled: true });
  };

  const render = (r) => {
    if (!r) {
      $("toggle").disabled = true;
      $("toggle").textContent = t("pUnavailable");
      return;
    }
    $("toggle").disabled = false;
    $("toggle").classList.toggle("on", r.enabled);
    $("toggle").textContent = t(r.enabled ? "pOriginal" : "pTranslate");
  };
  const send = (msg) => chrome.tabs.sendMessage(tab.id, msg).then(render).catch(() => render(null));
  $("toggle").onclick = () => send({ type: "toggle" });
  send({ type: "get_state" });
}

main();
