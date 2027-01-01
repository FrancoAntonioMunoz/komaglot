// Traduce archivos del usuario (PDF, CBZ, imágenes) y los guarda en un PDF.
// Lee y traduce el mismo motor que en las páginas web.

import { drawTranslated } from "./files/draw.js";
import { openFiles } from "./files/open.js";
import { buildPdf } from "./files/pdf.js";
import { errorText, langName, t, translatePage } from "./i18n.js";
import { LANGS } from "./ocr/languages.js";

/** Páginas a la vez: mientras una se traduce, se lee la siguiente. */
const AT_ONCE = 2;

const $ = (id) => document.getElementById(id);
let files = [];
let name = "";
let job = null; // {dst, src, site, pages: [{read, out, url, failed, pairs, error}], stop}

// ── Motor ───────────────────────────────────────────────────────────────────
let port = null;
let nextRid = 1;
const handlers = new Map();

function connect() {
  if (port) return port;
  port = chrome.runtime.connect({ name: "komaglot" });
  port.onMessage.addListener((m) => {
    if (m.kind === "download") {
      if (m.pct < 100) setState(`${t(m.model.startsWith("tr:") ? "cPillGetTr" : "cPillGet")} ${m.pct} %`);
      return;
    }
    handlers.get(m.rid)?.(m);
  });
  port.onDisconnect.addListener(() => {
    port = null;
    for (const h of [...handlers.values()]) h({ kind: "error", error: t("errNoReply") });
  });
  return port;
}

/** Lee y traduce una imagen → {blocks, pairs, error}; los que fallaron quedan sin `tr`. */
function translateImage(data, { src, dst, site }, prio) {
  return new Promise((resolve) => {
    const rid = nextRid++;
    const got = { blocks: [], pairs: [], error: "" };
    handlers.set(rid, (m) => {
      if (m.kind === "ocr") got.blocks = m.blocks;
      else if (m.kind === "tr") {
        m.texts.forEach((tr, i) => {
          const b = got.blocks[m.start + i];
          b.done = true;
          if (tr?.trim() && tr.trim() !== "-") b.tr = tr;
        });
      } else if (m.kind === "tr_error" || m.kind === "error") {
        got.error = m.error;
        if (m.pair) got.pairs.push(m.pair);
      }
      if (m.kind !== "done" && m.kind !== "error") return;
      handlers.delete(rid);
      resolve(got);
    });
    connect().postMessage({ type: "image", rid, data, src, dst, site, prio });
  });
}

const toBase64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result.slice(r.result.indexOf(",") + 1));
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

// ── Trabajo ─────────────────────────────────────────────────────────────────
async function doPage(run, page, n) {
  page.pairs = [];
  page.error = "";
  const { blob, pt } = await page.read();
  const got = await translateImage(await toBase64(blob), run, n);
  if (run.stop) return;
  page.pairs = got.pairs;
  page.error = got.error;
  page.failed = !!got.error || got.blocks.some((b) => !b.done);
  page.out = { ...await drawTranslated(blob, got.blocks), pt };
}

async function runPages(run, todo) {
  let next = 0;
  let done = 0;
  const step = () => setState(t("fProgress", Math.min(done + 1, todo.length), todo.length));
  $("bar").max = todo.length;
  $("bar").value = 0;
  step();
  const worker = async () => {
    while (next < todo.length && !run.stop) {
      const n = next++;
      const page = todo[n];
      try {
        await doPage(run, page, n);
      } catch (e) {
        console.warn("[Komaglot] página:", e);
        page.failed = true;
        page.error = errorText(e);
      }
      if (run.stop) return;
      show(page);
      $("bar").value = ++done;
      if (done < todo.length) step();
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
}

function show(page) {
  if (page.url) URL.revokeObjectURL(page.url);
  page.url = page.out && URL.createObjectURL(page.out.blob);
  page.el.classList.toggle("err", page.failed);
  page.el.title = page.error;
  if (!page.url) return;
  page.el.href = page.url;
  page.el.replaceChildren(Object.assign(new Image(), { src: page.url, alt: "" }));
}

function setState(text, kind = "") {
  $("state").textContent = text;
  $("state").className = kind;
}

function busy(on) {
  for (const id of ["file", "src", "dst"]) $(id).disabled = on;
  $("go").hidden = on || !!job;
  $("cancel").hidden = $("bar").hidden = !on;
  $("save").hidden = $("retry").hidden = true;
  $("packs").replaceChildren();
}

function reset() {
  for (const p of job?.pages || []) if (p.url) URL.revokeObjectURL(p.url);
  job = null;
  $("pages").replaceChildren();
  setState("");
  busy(false);
  $("go").disabled = !files.length;
}

async function start() {
  const run = { src: $("src").value, dst: $("dst").value, site: `file:${crypto.randomUUID()}`, pages: [] };
  job = run;
  busy(true);
  $("bar").removeAttribute("value");
  try {
    run.pages = await openFiles(files);
  } catch (e) {
    if (run.stop) return;
    reset();
    return setState(errorText(e), "err");
  }
  if (run.stop) return;
  for (const p of run.pages) {
    p.el = Object.assign(document.createElement("a"), { target: "_blank" });
    $("pages").append(p.el);
  }
  await work(run, run.pages);
}

async function work(run, todo) {
  busy(true);
  await runPages(run, todo);
  if (run.stop) return;
  busy(false);
  const failed = run.pages.filter((p) => p.failed);
  // Una página que ni siquiera se pudo abrir no puede faltar en silencio.
  $("save").hidden = run.pages.some((p) => !p.out);
  $("retry").hidden = !failed.length;
  if (failed.length) setState(`${t("fPartial", failed.length)} ${failed.find((p) => p.error)?.error || ""}`, "err");
  else setState(t("fDone", run.pages.length), "ok");
  offerPairs(failed);
}

const retry = () => work(job, job.pages.filter((p) => p.failed));

// Chrome solo descarga un par de idiomas a partir de un clic.
function offerPairs(failed) {
  if (!globalThis.Translator) return;
  const pairs = new Map(failed.flatMap((p) => p.pairs).map((p) => [p.join(">"), p]));
  $("packs").replaceChildren(...[...pairs.values()].map(([src, to]) => {
    const names = [langName(src), langName(to)];
    const b = Object.assign(document.createElement("button"), { type: "button", textContent: t("pGet", ...names) });
    b.onclick = async () => {
      b.disabled = true;
      try {
        const tr = await Translator.create({
          sourceLanguage: src, targetLanguage: to,
          monitor: (m) => m.addEventListener("downloadprogress", (e) => {
            b.textContent = t("pGetting", ...names, `${Math.round(e.loaded * 100)} %`);
          }),
        });
        tr.destroy();
        b.remove();
        if (!$("packs").children.length) await retry();
      } catch (e) {
        b.disabled = false;
        b.textContent = t("pGetRetry", ...names);
        b.title = e.message;
      }
    };
    return b;
  }));
}

function save() {
  const url = URL.createObjectURL(buildPdf(job.pages.map((p) => p.out)));
  Object.assign(document.createElement("a"), { href: url, download: `${name} (${job.dst}).pdf` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function choose(list) {
  if (!list.length) return;
  files = [...list];
  name = files[0].name.replace(/\.[^.]+$/, "");
  $("chosen").textContent = files.length > 1 ? `${files[0].name} + ${files.length - 1}` : files[0].name;
  reset();
}

// ── Página ──────────────────────────────────────────────────────────────────
translatePage();
const languages = () => Object.keys(LANGS).map((l) => new Option(langName(l), l))
  .sort((a, b) => a.text.localeCompare(b.text, t("lang")));
$("src").replaceChildren(new Option(t("pAuto"), "auto"), ...languages());
$("dst").replaceChildren(...languages());
const settings = await chrome.storage.sync.get({ imgSrc: "auto", dst: "es" });
$("src").value = settings.imgSrc;
$("dst").value = settings.dst;
$("src").onchange = $("dst").onchange = reset;
$("file").onchange = (e) => choose(e.target.files);
$("go").onclick = start;
$("retry").onclick = retry;
$("save").onclick = save;
$("cancel").onclick = () => {
  job.stop = true;
  reset();
};
addEventListener("dragover", (e) => {
  e.preventDefault();
  $("drop").classList.add("over");
});
addEventListener("dragleave", () => $("drop").classList.remove("over"));
addEventListener("drop", (e) => {
  e.preventDefault();
  $("drop").classList.remove("over");
  if (!$("file").disabled) choose(e.dataTransfer.files);
});
addEventListener("beforeunload", (e) => {
  if (!$("cancel").hidden) e.preventDefault();
});
