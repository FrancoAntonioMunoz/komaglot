import { t, translatePage } from "./i18n.js";
import { canTranslate } from "./translate/chrome.js";

const $ = (id) => document.getElementById(id);
const TEXT = ["baseUrl", "model", "apiKey"];
const CHECKS = ["vision"];
const OTHER = "\0"; // «Escribir otro nombre…»
let saved = { backend: "chrome", openai: { baseUrl: "http://localhost:8080/v1" } };

const backend = () => $("form").elements.backend.value;
const showOwn = () => ($("own").hidden = backend() !== "openai");

function result(cls, text) {
  $("result").className = cls;
  $("result").textContent = text;
}

/** Muestra los modelos del servidor; si no los da, queda el nombre para escribirlo. */
let search = 0;
async function listModels() {
  const base = $("baseUrl").value.trim().replace(/\/+$/, "");
  const n = ++search;
  if (backend() !== "openai" || !base) return;
  found("", t("oFinding"));
  const key = $("apiKey").value.trim();
  let list = [];
  let error = "";
  try {
    const r = await fetch(`${base}/models`, { headers: key ? { Authorization: `Bearer ${key}` } : {}, credentials: "omit", signal: AbortSignal.timeout(8000) });
    if (r.ok) list = (await r.json()).data || [];
    else error = t("errStatus", base, r.status, (await r.text()).slice(0, 200));
  } catch {
    error = t("errConnect", base);
  }
  if (n !== search) return; // ya se buscó en otra dirección
  const sel = $("models");
  sel.replaceChildren(
    Object.assign(new Option(t("oPick"), ""), { disabled: true }),
    ...list.map((m) => new Option(m.status?.value === "loaded" ? t("oLoaded", m.id) : m.id, m.id)),
    new Option(t("oOther"), OTHER),
  );
  sel.hidden = !list.length;
  const model = $("model").value.trim();
  sel.value = !model ? "" : list.some((m) => m.id === model) ? model : OTHER;
  $("model").hidden = !!list.length && sel.value !== OTHER;
  found(error ? "err" : "", error || t("oFound", list.length));
}

function found(cls, text) {
  $("found").className = `muted ${cls}`;
  $("found").textContent = text;
}

async function main() {
  translatePage();
  document.getElementById("version").textContent = chrome.runtime.getManifest().version;
  saved = (await chrome.storage.local.get({ engine: saved })).engine;
  if (!(await canTranslate())) {
    $("chromeName").textContent = t("wIncluded");
    $("chromeHint").textContent = t("wIncludedHint");
  }
  $("form").elements.backend.value = saved.backend;
  for (const k of TEXT) $(k).value = saved.openai?.[k] || "";
  for (const k of CHECKS) $(k).checked = !!saved.openai?.[k];
  $("thinking").value = saved.openai?.thinking || "off";
  showOwn();
  listModels();
}

$("form").addEventListener("change", (e) => {
  if (e.target.name === "backend") showOwn();
  if (e.target.name === "backend" || e.target.id === "baseUrl" || e.target.id === "apiKey") listModels();
  if (e.target.id === "models") {
    const other = $("models").value === OTHER;
    $("model").hidden = !other;
    $("model").value = other ? "" : $("models").value;
    if (other) $("model").focus();
  }
});
$("find").addEventListener("click", listModels);

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const openai = { ...saved.openai };
  for (const k of TEXT) openai[k] = $(k).value.trim();
  for (const k of CHECKS) openai[k] = $(k).checked;
  openai.thinking = $("thinking").value;
  delete openai.disableThinking; // como se guardaba antes
  saved = { backend: backend(), openai };
  await chrome.storage.local.set({ engine: saved });
  result("", t("oTesting"));
  const r = await chrome.runtime.sendMessage({ type: "ping" });
  if (r?.kind !== "result") return result("err", t("oFail", r?.error || t("errNoReply")));
  const ok = t(r.info === "cold" ? "oOkCold" : "oOk", r.backend);
  if (saved.backend !== "openai") return result("ok", ok);
  result("", r.info === "cold" ? ok : t("oTesting"));
  const { dst } = await chrome.storage.sync.get({ dst: "es" });
  const [src, text] = dst === "en" ? ["es", "¿Dónde está mi gato?"] : ["en", "Where is my cat?"];
  const t0 = performance.now();
  const tried = await chrome.runtime.sendMessage({ type: "try", text, src, dst });
  const tr = tried?.texts?.[0]?.trim();
  if (tr && tr !== text) {
    const secs = ((performance.now() - t0) / 1000).toFixed(1);
    result("ok", `${t("oOk", r.backend)} ${text} → ${tr} · ${t(tried.reasoned ? "oReasoned" : "oDirect", secs)}`);
  }
  else result("err", t("oFail", tried?.error || `${text} → ${tr || "?"}`));
});

main();
