// Puente entre las páginas y el motor (offscreen.js), que lee y traduce.
// También descarga las imágenes y hace las capturas.

import { errorText, t } from "./i18n.js";
import { LANGS } from "./ocr/languages.js";

const FINAL = new Set(["result", "error", "done"]);
const ENGINE_DEFAULTS = {
  backend: "chrome", // "chrome": el que no se configura (ver translate/builtin.js) | "openai"
  openai: { baseUrl: "http://localhost:8080/v1", apiKey: "", model: "", vision: false, thinking: "off", imageMaxPx: 1280 },
};

// Las opciones pueden tener una clave: que las páginas no las puedan leer.
chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });

let engineCfg = null;
async function engineConfig() {
  engineCfg ||= (await chrome.storage.local.get({ engine: ENGINE_DEFAULTS })).engine;
  return engineCfg;
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.engine) engineCfg = null;
});

// ── Motor ───────────────────────────────────────────────────────────────────
let engine = null;         // port con offscreen.js
let starting = null;       // promesa mientras se abre
let onEngine = null;       // se llama cuando el motor se conecta
let nextId = Date.now();   // sigue creciendo aunque el service worker se reinicie
const pending = new Map(); // id → callback(msg)
const pages = new Set();   // ports de las páginas

function enginePort() {
  if (engine) return Promise.resolve(engine);
  starting ||= (async () => {
    const connected = new Promise((resolve, reject) => {
      onEngine = resolve;
      setTimeout(() => reject(new Error(t("errEngineStart"))), 15_000);
    });
    connected.catch(() => {});
    const open = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
    if (open.length) {
      chrome.runtime.sendMessage({ type: "engine-connect" }).catch(() => {});
    } else {
      await chrome.offscreen.createDocument({
        url: "offscreen.html",
        reasons: ["WORKERS"],
        justification: "Leer el texto de las imágenes con modelos locales (WebAssembly) y traducirlo.",
      });
    }
    return connected;
  })().finally(() => (starting = null));
  return starting;
}

function onEngineConnect(port) {
  engine = port;
  port.onMessage.addListener((msg) => {
    if (msg.kind === "alive") return;
    if (msg.kind === "download") {
      for (const p of pages) p.postMessage(msg);
      return;
    }
    if (msg.pair) rememberPair(msg.pair);
    // El motor no tiene chrome.i18n: sus errores se redactan acá.
    if (msg.key) msg.error = errorText(msg);
    if (msg.backendKey) msg.backend = t(msg.backendKey);
    const cb = pending.get(msg.id);
    if (!cb) return;
    if (FINAL.has(msg.kind)) pending.delete(msg.id);
    cb(msg);
  });
  port.onDisconnect.addListener(() => {
    if (engine === port) engine = null;
    for (const [id, cb] of pending) cb({ id, kind: "error", error: t("errEngineClosed") });
    pending.clear();
  });
  onEngine?.(port);
}

function callEngine(req, cb) {
  const id = nextId++;
  pending.set(id, cb);
  Promise.all([enginePort(), engineConfig()])
    .then(([port, cfg]) => port.postMessage({ ...req, id, cfg }))
    .catch((e) => {
      pending.delete(id);
      cb({ id, kind: "error", error: e.message || String(e) });
    });
  return id;
}

// Pares de idiomas que faltan en el traductor de Chrome: el menú ofrece descargarlos.
let pairQueue = Promise.resolve();
function rememberPair([src, dst]) {
  pairQueue = pairQueue.then(async () => {
    const { needPairs } = await chrome.storage.session.get({ needPairs: [] });
    if (needPairs.some(([s, d]) => s === src && d === dst)) return;
    await chrome.storage.session.set({ needPairs: [...needPairs, [src, dst]] });
  });
}

function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

// Cada sitio protege sus imágenes distinto: unos solo las entregan con el
// Referer de su propia página y otros (p. ej. CDNs de lectores de manga) las
// rechazan justamente con ese Referer. Se prueba primero sin Referer y luego
// con el de la pestaña, y se recuerda qué funcionó para cada servidor.
const refererRules = new Map(); // host → id de regla
const hostMode = new Map();     // host → "plain" | "referer"
let nextRuleId = 1;

async function setReferer(host, referer) {
  const id = refererRules.get(host) ?? nextRuleId++;
  refererRules.set(host, id);
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [id],
    addRules: referer ? [{
      id,
      priority: 1,
      action: {
        type: "modifyHeaders",
        requestHeaders: [{ header: "referer", operation: "set", value: referer }],
      },
      condition: { requestDomains: [host], tabIds: [chrome.tabs.TAB_ID_NONE], resourceTypes: ["xmlhttprequest"] },
    }] : [],
  });
}

async function fetchImage(url, pageUrl) {
  const host = new URL(url).hostname;
  const tries = hostMode.get(host) === "referer" ? ["referer", "plain"] : ["plain", "referer"];
  let last = t("errNoReply");
  for (const mode of tries) {
    if (mode === "referer" && !pageUrl) continue;
    await setReferer(host, mode === "referer" ? new URL(pageUrl).origin + "/" : null).catch(() => {});
    const r = await fetch(url, {
      credentials: mode === "referer" ? "include" : "omit",
      referrerPolicy: "no-referrer",
    }).catch((e) => ({ ok: false, status: e.message }));
    if (r.ok) {
      hostMode.set(host, mode);
      return toBase64(await r.arrayBuffer());
    }
    last = `HTTP ${r.status}`;
  }
  throw new Error(last);
}

function logWarn(msg) {
  console.warn("[Komaglot]", msg);
}

// Respaldo para imágenes que no se pueden descargar: UNA captura de la pestaña
// (algunos navegadores, como Opera, oscurecen la página al capturar) recortada
// a cada rectángulo pedido (px CSS del viewport).
async function captureRects(tab, rects, viewportWidth) {
  const url = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
  const bmp = await createImageBitmap(await (await fetch(url)).blob());
  const scale = bmp.width / viewportWidth;
  const out = [];
  for (const rect of rects) {
    const sx = Math.max(0, Math.round(rect.x * scale));
    const sy = Math.max(0, Math.round(rect.y * scale));
    const sw = Math.min(bmp.width - sx, Math.round(rect.w * scale));
    const sh = Math.min(bmp.height - sy, Math.round(rect.h * scale));
    if (sw < 8 || sh < 8) {
      out.push({ error: t("errNotVisible") });
      continue;
    }
    const canvas = new OffscreenCanvas(sw, sh);
    canvas.getContext("2d").drawImage(bmp, sx, sy, sw, sh, 0, 0, sw, sh);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    out.push({ data: toBase64(await blob.arrayBuffer()), scale });
  }
  return out;
}

// Páginas → nosotros: un port por pestaña, respuestas con el `rid` de la página.
chrome.runtime.onConnect.addListener((port) => {
  if (port.name === "engine") return onEngineConnect(port);
  if (port.name !== "komaglot") return;
  pages.add(port);
  const pageUrl = port.sender?.tab?.url;
  let alive = true;
  const ids = new Map(); // rid de la página → id del pedido al motor
  port.onDisconnect.addListener(() => {
    alive = false;
    pages.delete(port);
  });

  port.onMessage.addListener(async (msg) => {
    // Prioridades (scroll): se cambian los rid de la página por los ids del motor.
    if (msg.type === "prio") {
      const items = msg.items.filter(([rid]) => ids.has(rid)).map(([rid, p]) => [ids.get(rid), p]);
      if (items.length && engine) engine.postMessage({ type: "prio", items });
      return;
    }
    const { rid, ...req } = msg;
    const reply = (m) => {
      if (alive) port.postMessage({ ...m, rid });
    };
    if (req.type === "image" && req.url) {
      try {
        req.data = await fetchImage(req.url, pageUrl);
        delete req.url;
      } catch (e) {
        logWarn(`descarga falló (${e.message}): ${req.url.slice(0, 200)}`);
        reply({ kind: "error", stage: "download", error: t("errImage", e.message) });
        return;
      }
    }
    const id = callEngine(req, (m) => {
      if (FINAL.has(m.kind)) ids.delete(rid);
      reply(m);
    });
    ids.set(rid, id);
  });
});

// Clic derecho sobre una imagen: elegir una zona (viñeta o globo) para leerla de nuevo.
chrome.runtime.onInstalled.addListener(async ({ reason, previousVersion }) => {
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({
    id: "trd-zone",
    title: t("menuZone"),
    contexts: ["image"],
  });
  if (reason === "install") {
    const ui = chrome.i18n.getUILanguage().split("-")[0];
    const { dst } = await chrome.storage.sync.get("dst");
    if (!dst) await chrome.storage.sync.set({ dst: ui in LANGS ? ui : "en" });
  }
  // La 0.1 dependía de un programa aparte: a quien viene de ahí también le toca prepararla.
  if (reason === "install" || (reason === "update" && previousVersion?.startsWith("0.1."))) {
    chrome.tabs.create({ url: "welcome.html" });
  }
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== "trd-zone" || !tab?.id) return;
  chrome.tabs.sendMessage(tab.id, { type: "zone", srcUrl: info.srcUrl }, { frameId: info.frameId }).catch(() => {});
});

// Popup → nosotros: pedidos simples.
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === "ping") {
    callEngine({ type: "ping" }, sendResponse);
    return true;
  }
  // Opciones: traducir algo de verdad, que el modelo esté en la lista no alcanza.
  if (msg.type === "try") {
    callEngine({ type: "texts", texts: [msg.text], src: msg.src, dst: msg.dst, fresh: true, prio: 0 }, sendResponse);
    return true;
  }
  if (msg.type === "detect") {
    chrome.i18n.detectLanguage(msg.text).then((r) => sendResponse(r.languages), () => sendResponse([]));
    return true;
  }
  if (msg.type === "shot" && _sender.tab) {
    const rects = msg.rects || [msg.rect];
    captureRects(_sender.tab, rects, msg.vw).then((shots) => sendResponse(msg.rects ? { shots } : shots[0]), (e) => {
      logWarn(`captura falló: ${e.message}`);
      sendResponse({ error: e.message });
    });
    return true;
  }
  if (msg.type === "log") {
    logWarn(msg.msg);
    return;
  }
  if (msg.type === "state" && _sender.tab) {
    // Mientras traduce: cuántas cosas faltan (ámbar); al terminar: ✓ (verde).
    const pending = msg.pending || 0;
    const text = !msg.enabled ? "" : pending ? (pending > 999 ? "999+" : String(pending)) : "✓";
    chrome.action.setBadgeText({ tabId: _sender.tab.id, text });
    chrome.action.setBadgeBackgroundColor({ tabId: _sender.tab.id, color: pending ? "#d97706" : "#16a34a" });
  }
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "toggle") return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) chrome.tabs.sendMessage(tab.id, { type: "toggle" }).catch(() => {});
});
