// El traductor que no hay que configurar: el de Chrome donde exista y, si no,
// el incluido (modelos de Firefox).

import { canTranslate, ChromeTranslator } from "./chrome.js";
import { FirefoxTranslator } from "./firefox.js";

export class BuiltIn {
  constructor({ api = globalThis.Translator, onProgress, firefox = new FirefoxTranslator({ onProgress }) } = {}) {
    this.api = api;
    this.chrome = new ChromeTranslator(api);
    this.firefox = firefox;
    this.vision = false;
  }

  /** Clave del nombre para la interfaz. */
  async nameKey() {
    return (await canTranslate(this.api)) ? "wChrome" : "wIncluded";
  }

  async translateBatch(texts, src, dst) {
    const t = (await canTranslate(this.api, src, dst)) ? this.chrome : this.firefox;
    return t.translateBatch(texts, src, dst);
  }

  async ping() {
    return "ready";
  }
}
