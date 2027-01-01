// Traductor integrado de Chrome: funciona en el equipo, gratis y sin configurar.
// La primera vez hay que descargar cada par de idiomas, y Chrome exige que eso
// parta de un clic del usuario: se hace desde el menú de la extensión.

import { Fail } from "../fail.js";

/** Falta descargar un par de idiomas. `pair` = [origen, destino]. */
export class NeedsDownload extends Fail {
  constructor(src, dst) {
    super("errNeedsPair", src, dst);
    this.pair = [src, dst];
  }
}

/**
 * Si el navegador de verdad traduce. No basta con que exista la API: Opera la
 * trae, pero responde que no tiene ningún par de idiomas.
 */
export async function canTranslate(api = globalThis.Translator, sourceLanguage = "en", targetLanguage = "es") {
  if (!api) return false;
  return (await api.availability({ sourceLanguage, targetLanguage }).catch(() => "unavailable")) !== "unavailable";
}

export class ChromeTranslator {
  constructor(api = globalThis.Translator) {
    this.api = api;
    this.sessions = new Map(); // "src>dst" → promesa
  }

  session(src, dst) {
    const key = `${src}>${dst}`;
    if (!this.sessions.has(key)) {
      const p = this.open(src, dst);
      p.catch(() => this.sessions.delete(key));
      this.sessions.set(key, p);
    }
    return this.sessions.get(key);
  }

  async open(sourceLanguage, targetLanguage) {
    try {
      return await this.api.create({ sourceLanguage, targetLanguage });
    } catch (e) {
      if (e.name === "NotAllowedError") throw new NeedsDownload(sourceLanguage, targetLanguage);
      throw e;
    }
  }

  async translateBatch(texts, src, dst) {
    const out = [];
    for (const t of texts) out.push(await this.translate(t, src, dst));
    return out;
  }

  async translate(text, src, dst) {
    const opened = this.session(src, dst);
    const tr = await opened;
    try {
      return await tr.translate(text);
    } catch {
      // A veces una sesión queda dañada: se abre otra y se prueba una vez más.
      const key = `${src}>${dst}`;
      if (this.sessions.get(key) === opened) {
        this.sessions.delete(key);
        tr.destroy?.();
      }
      return (await this.session(src, dst)).translate(text);
    }
  }
}
