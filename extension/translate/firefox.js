// Traductor incluido, para los navegadores sin traductor propio (Opera, Brave):
// los modelos abiertos de Firefox, corriendo en el equipo.

import { Fail } from "../fail.js";
import { fetchModel, isStored } from "../ocr/models.js";
import { BASE, DIRECTIONS } from "./firefox-models.js";

/** Modelos abiertos a la vez. Un idioma más usa dos: a inglés y desde inglés. */
const MAX_OPEN = 3;

/** Direcciones que hay que recorrer, pasando por el inglés. null si no se puede. */
export function routeOf(src, dst) {
  const r = src === "en" || dst === "en" ? [`${src}-${dst}`] : [`${src}-en`, `en-${dst}`];
  return r.every((d) => d in DIRECTIONS) ? r : null;
}

const files = (direction) =>
  Object.entries(DIRECTIONS[direction]).map(([type, [name, sha256, bytes]]) => [type, { url: BASE + name, sha256, bytes, gzip: true }]);

export const directionSize = (direction) => files(direction).reduce((n, [, f]) => n + f.bytes, 0);

export async function hasDirection(direction) {
  return (await Promise.all(files(direction).map(([, f]) => isStored(f)))).every(Boolean);
}

/** Archivos del modelo. `onProgress(recibidos, total)` solo se llama si hay que descargar. */
export async function directionFiles(direction, onProgress) {
  const total = directionSize(direction);
  const got = {};
  return Object.fromEntries(await Promise.all(files(direction).map(async ([type, f]) => {
    const data = await fetchModel(f, (n) => {
      got[type] = n;
      onProgress?.(Object.values(got).reduce((a, b) => a + b, 0), total);
    });
    return [type, data];
  })));
}

const spawnWorker = () => new Worker(new URL("./firefox.worker.js", import.meta.url));

export class FirefoxTranslator {
  /** `onProgress(modelo, recibidos, total)`: avance de las descargas. */
  constructor({ onProgress, spawn = spawnWorker, getFiles = directionFiles } = {}) {
    Object.assign(this, { onProgress, spawn, getFiles });
    this.worker = null;
    this.nextId = 1;
    this.queue = Promise.resolve();
  }

  start() {
    const worker = this.spawn();
    const waiting = new Map();
    this.worker = worker;
    this.waiting = waiting;
    this.open = new Set();
    worker.onmessage = ({ data }) => {
      const w = waiting.get(data.id);
      waiting.delete(data.id);
      if (!data.error) return w?.resolve(data.result);
      w?.reject(new Error(data.error));
      if (this.worker === worker) this.stop(); // tras un fallo la memoria puede quedar mal
    };
    worker.onerror = (e) => {
      for (const w of waiting.values()) w.reject(new Error(e.message || "el motor de traducción se cerró"));
      if (this.worker === worker) this.stop();
    };
  }

  stop() {
    this.worker?.terminate();
    this.worker = null;
  }

  ask(msg, transfer) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.waiting.set(id, { resolve, reject });
      this.worker.postMessage({ ...msg, id }, transfer);
    });
  }

  /** De a un pedido: el motor no hace más, y así los modelos no cambian a medio camino. */
  translateBatch(texts, src, dst) {
    const job = this.queue.then(() => this.run(texts, src, dst));
    this.queue = job.catch(() => {});
    return job;
  }

  async run(texts, src, dst) {
    const route = routeOf(src, dst);
    if (!route) throw new Fail("errNoPair", src, dst);
    // La memoria del motor crece y no se devuelve: para cambiar de idiomas se reinicia.
    if (this.worker && new Set([...this.open, ...route]).size > MAX_OPEN) this.stop();
    if (!this.worker) this.start();
    for (const direction of route) {
      if (this.open.has(direction)) continue;
      const data = await this.getFiles(direction, (got, total) => this.onProgress?.(`tr:${direction}`, got, total));
      await this.ask({ direction, files: data }, Object.values(data).map((d) => d.buffer));
      this.open.add(direction);
    }
    return this.ask({ route, texts });
  }
}
