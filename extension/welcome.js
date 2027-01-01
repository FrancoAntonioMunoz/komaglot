// Preparación inicial: idiomas, con qué se traduce, y descarga de lo necesario.

import { errorText, langName, t, translatePage } from "./i18n.js";
import { LANGS, packFor } from "./ocr/languages.js";
import { MODELS, isDownloaded, modelBytes } from "./ocr/models.js";
import { canTranslate } from "./translate/chrome.js";
import { directionFiles, directionSize, hasDirection, routeOf } from "./translate/firefox.js";

const $ = (id) => document.getElementById(id);
const ui = chrome.i18n.getUILanguage().split("-")[0];
// Los más leídos en cómics van primero.
const ORDER = ["ja", "ko", "zh", "en", "es", "pt", "fr", "de", "it", "ru"].filter((l) => l in LANGS);

const form = $("form").elements;
const sources = () => [...document.querySelectorAll("#srcs input:checked")].map((i) => i.value).filter((l) => l !== $("dst").value);
let engine = null;
let busy = false;
const finished = new Set(); // descargas ya hechas en esta visita

/**
 * Lo que falta bajar para lo elegido: modelos de lectura y, sin modelo propio,
 * pares de idiomas de Chrome o direcciones del traductor incluido.
 */
async function plan() {
  const srcs = sources();
  const packs = [...new Set(srcs.map(packFor))];
  const models = [];
  for (const m of ["detector", "finder", ...packs]) if (!(await isDownloaded(m))) models.push(m);
  const pairs = [];
  const directions = new Set();
  if (form.backend.value === "chrome") {
    const dst = $("dst").value;
    for (const src of srcs) {
      if (await canTranslate(globalThis.Translator, src, dst)) {
        const state = await Translator.availability({ sourceLanguage: src, targetLanguage: dst });
        if (state !== "available" && !finished.has(`${src}>${dst}`)) pairs.push({ src, dst });
      } else {
        for (const d of routeOf(src, dst)) if (!(await hasDirection(d))) directions.add(d);
      }
    }
  }
  return { models, pairs, directions: [...directions] };
}

let current = { models: [], pairs: [], directions: [] };
let refreshId = 0;
async function refresh() {
  const id = ++refreshId;
  for (const chip of document.querySelectorAll("#srcs input")) chip.parentElement.hidden = chip.value === $("dst").value;
  const own = form.backend.value === "openai";
  $("own").hidden = !own;
  $("ownState").textContent = engine?.openai?.model ? t("wOwnReady", engine.openai.model) : t("wOwnPending");
  if (busy) return;
  $("go").disabled = true; // hasta saber qué falta: lo que se baja debe partir del clic
  const next = await plan();
  if (id !== refreshId) return;
  current = next;
  const sizes = [...current.models.map((m) => MODELS[m].bytes), ...current.directions.map(directionSize)];
  const mb = Math.round(sizes.reduce((a, b) => a + b, 0) / 1e6);
  const none = !sources().length;
  $("go").disabled = none || (own && !engine?.openai?.model);
  $("go").textContent = none ? t("wPickOne") : mb ? t("wPrepare", mb) : t("wPrepareNone");
}

function addJob(label) {
  const li = document.createElement("li");
  li.innerHTML = '<div class="top"><span class="name"></span><span class="state"></span></div><progress max="1"></progress>';
  li.querySelector(".name").textContent = label;
  const [state, bar] = [li.querySelector(".state"), li.querySelector("progress")];
  state.textContent = t("wPreparing");
  $("jobs").append(li);
  return {
    progress(v) {
      bar.value = v;
      state.textContent = v >= 1 ? t("wPreparing") : `${Math.floor(v * 100)} %`;
    },
    end(ok, text, title = "") {
      li.className = ok ? "ok" : "err";
      state.textContent = text;
      li.title = title;
      bar.hidden = true;
    },
  };
}

async function run(job, work) {
  try {
    await work((v) => job.progress(v));
    job.end(true, t("wDone"));
    return true;
  } catch (e) {
    job.end(false, e.name === "NotAllowedError" ? t("wAgain") : t("wFailed"), errorText(e));
    return false;
  }
}

/**
 * Cada clic autoriza a Chrome una sola descarga: la primera parte al tiro y las
 * demás van después, porque suelen compartir piezas (ja → es incluye en → es) y
 * quedar listas solas. Si no, se pide otro clic.
 */
async function downloadPairs(pairs) {
  const jobs = pairs.map((p) => ({ ...p, job: addJob(t("wPair", langName(p.src), langName(p.dst))) }));
  let ok = true;
  for (const { src, dst, job } of jobs) {
    const done = await run(job, async (progress) => {
      const tr = await Translator.create({
        sourceLanguage: src, targetLanguage: dst,
        monitor: (m) => m.addEventListener("downloadprogress", (e) => progress(e.loaded)),
      });
      tr.destroy();
      finished.add(`${src}>${dst}`);
    });
    ok &&= done;
  }
  return ok;
}

function downloadDirection(direction) {
  return run(addJob(t("wPair", ...direction.split("-").map(langName))),
    (progress) => directionFiles(direction, (got, total) => progress(got / total)));
}

function downloadModel(name) {
  const langs = Object.keys(LANGS).filter((l) => LANGS[l] === name && sources().includes(l)).map(langName).join(", ");
  const label = name === "detector" ? t("wDetector") : name === "finder" ? t("wFinder") : t("wReaderOf", langs);
  return run(addJob(label),
    (progress) => modelBytes(name, (got, total) => progress(got / total)));
}

async function save() {
  const srcs = sources();
  await Promise.all([
    chrome.storage.sync.set({ dst: $("dst").value, imgSrc: srcs.length === 1 ? srcs[0] : "auto" }),
    chrome.storage.local.set({ engine: { ...engine, backend: form.backend.value } }),
  ]);
}

async function showReady() {
  const key = (await chrome.commands.getAll()).find((c) => c.name === "toggle")?.shortcut;
  $("how").textContent = key ? t("wReady2", key) : t("wReady2NoKey");
  $("ready").hidden = false;
  $("ready").focus();
}

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (busy) return;
  busy = true;
  $("go").disabled = true;
  $("jobs").replaceChildren();
  $("ready").hidden = true;
  const jobs = [downloadPairs(current.pairs), ...current.models.map(downloadModel), ...current.directions.map(downloadDirection), save().then(() => true)];
  const ok = (await Promise.all(jobs)).every(Boolean);
  busy = false;
  await refresh();
  if (ok) await showReady();
  else $("go").textContent = t("wRetry");
});

$("form").addEventListener("change", () => {
  $("ready").hidden = true;
  refresh();
});
$("ownSetup").addEventListener("click", () => chrome.runtime.openOptionsPage());

async function loadEngine() {
  engine = (await chrome.storage.local.get({ engine: { backend: "chrome" } })).engine;
}
// Al volver de las opciones, se refleja el modelo configurado.
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== "local" || !changes.engine || busy) return;
  await loadEngine();
  form.backend.value = engine.backend;
  refresh();
});

async function main() {
  translatePage();
  $("dst").replaceChildren(...ORDER.map((l) => new Option(langName(l), l)).sort((a, b) => a.text.localeCompare(b.text, t("lang"))));
  $("srcs").replaceChildren(...ORDER.map((l) => {
    const label = document.createElement("label");
    label.className = "chip";
    label.innerHTML = '<input type="checkbox"><span></span>';
    label.firstChild.value = l;
    label.lastChild.textContent = langName(l);
    return label;
  }));
  const saved = await chrome.storage.sync.get({ dst: ui in LANGS ? ui : "en", imgSrc: "auto" });
  $("dst").value = saved.dst;
  for (const i of document.querySelectorAll("#srcs input")) {
    i.checked = saved.imgSrc === "auto" ? i.value === (saved.dst === "en" ? "ja" : "en") : i.value === saved.imgSrc;
  }
  await loadEngine();
  if (!(await canTranslate())) {
    $("chromeName").textContent = t("wIncluded");
    $("chromeHint").textContent = t("wIncludedHint");
  }
  form.backend.value = engine.backend;
  await refresh();
}

main();
