// Documento invisible donde viven los modelos de lectura y el traductor de
// Chrome (el service worker no puede tenerlos). Recibe los pedidos por un port.

import { Host } from "./engine/host.js";
import { createEngine } from "./ocr/engine.js";
import * as ort from "./vendor/ort/ort.wasm.min.mjs";

/** Sin pedidos por este rato se cierra, para devolver la memoria. */
const IDLE = 5 * 60_000;

ort.env.wasm.wasmPaths = chrome.runtime.getURL("vendor/ort/");
ort.env.wasm.numThreads = globalThis.crossOriginIsolated ? Math.min(4, Math.max(1, navigator.hardwareConcurrency >> 1)) : 1;

let port = null;
let active = 0;
let idleTimer = 0;
const post = (m) => port?.postMessage(m);

// chrome.i18n no existe acá: lo consulta el service worker.
const detect = (text) => chrome.runtime.sendMessage({ type: "detect", text: text.slice(0, 5000) });

const shown = new Map();
function onProgress(model, got, total) {
  const pct = Math.floor((got / total) * 100);
  if (pct === shown.get(model)) return;
  shown.set(model, pct);
  post({ kind: "download", model, pct });
}

let engine = null;
function getEngine() {
  if (!engine) {
    engine = createEngine({ ort, detect, onProgress });
    engine.catch(() => (engine = null)); // p. ej. sin conexión: se reintenta con el próximo pedido
  }
  return engine;
}

const host = new Host({ getEngine, detect, onProgress, send: post });

function connect() {
  if (port) return;
  port = chrome.runtime.connect({ name: "engine" });
  port.onDisconnect.addListener(() => (port = null));
  port.onMessage.addListener(async (msg) => {
    if (msg.type === "prio") return host.setPrio(msg.items);
    active++;
    clearTimeout(idleTimer);
    try {
      await host.handle(msg);
    } finally {
      if (--active === 0) idleTimer = setTimeout(() => window.close(), IDLE);
    }
  });
}

// El service worker se apaga solo y al volver pide el port de nuevo.
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === "engine-connect") connect();
});
// Mientras hay trabajo no debe apagarse: cada mensaje reinicia su cuenta.
setInterval(() => active && post({ kind: "alive" }), 20_000);
connect();
idleTimer = setTimeout(() => window.close(), IDLE);
