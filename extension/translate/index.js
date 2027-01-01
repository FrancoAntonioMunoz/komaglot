// Traducción enchufable, con memoria de lo ya traducido.

import { BuiltIn } from "./builtin.js";
import { NetworkError, OpenAiTranslator } from "./openai.js";

/** `onProgress(modelo, recibidos, total)`: avance de las descargas del traductor incluido. */
export function build(cfg, onProgress) {
  return cfg.backend === "openai" ? new OpenAiTranslator(cfg.openai || {}) : new BuiltIn({ onProgress });
}

const MAX_CACHE = 5000;
/** Fallos seguidos de visión antes de quedarse solo con texto por un rato. */
const MAX_VISION_FAILURES = 3;
const VISION_PAUSE = 60_000;

export class Cached {
  constructor(inner, now = Date.now) {
    this.inner = inner;
    this.now = now;
    this.cache = new Map();
    this.failures = 0;
    this.pausedUntil = 0;
  }

  get vision() {
    return this.inner.vision && this.now() >= this.pausedUntil;
  }

  key(t, src, dst) {
    return `${src}\0${dst}\0${t}`;
  }

  forget(texts, src, dst) {
    for (const t of texts) this.cache.delete(this.key(t, src, dst));
  }

  async translateBatch(texts, src, dst) {
    const got = new Map();
    for (const t of texts) {
      const hit = this.cache.get(this.key(t, src, dst));
      if (hit !== undefined) got.set(t, hit);
    }
    const missing = [...new Set(texts.filter((t) => !got.has(t)))];
    if (missing.length) {
      const done = await this.inner.translateBatch(missing, src, dst);
      missing.forEach((t, i) => {
        got.set(t, done[i]);
        this.cache.set(this.key(t, src, dst), done[i]);
      });
      // Un Map recuerda el orden de llegada: salen los más antiguos.
      for (const k of this.cache.keys()) {
        if (this.cache.size <= MAX_CACHE) break;
        this.cache.delete(k);
      }
    }
    return texts.map((t) => got.get(t));
  }

  async translateCrops(...args) {
    try {
      const r = await this.inner.translateCrops(...args);
      this.failures = 0;
      return r;
    } catch (e) {
      if (!(e instanceof NetworkError) && ++this.failures >= MAX_VISION_FAILURES) {
        this.pausedUntil = this.now() + VISION_PAUSE;
      }
      throw e;
    }
  }
}
