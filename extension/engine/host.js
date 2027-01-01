// Atiende los pedidos de las páginas. Cada pedido trae un `id` y cada respuesta
// lo repite con un `kind`:
//   result | error                 → respuesta final de un pedido simple
//   ocr → tr* / tr_error* → done   → pedido de imagen (progresivo)

import { LANGS, packFor } from "../ocr/languages.js";
import { Cached, build as buildTranslator } from "../translate/index.js";
import { clampRect, contrast, cropSheet, fromBase64, isBlurry, median, sampleBackground } from "./image.js";
import { Priorities, Slots } from "./slots.js";

/** Pedidos de traducción a la vez: más solo hacen cola en un servidor casero. */
const TRANSLATE_SLOTS = 2;
/** Textos de una imagen por pedido de traducción. */
const IMAGE_CHUNK = 6;

/** Letras desde las que se confía en cualquier idioma que diga el detector. */
const ENOUGH_LETTERS = 120;

const base = (l) => (l || "").toLowerCase().split(/[-_]/)[0];

export class Host {
  /**
   * `getEngine()`: promesa del lector de páginas. `detect(texto)`: detector de
   * idioma del navegador. `send(msg)`: respuesta al pedido.
   */
  constructor({ getEngine, detect, send, onProgress, build = buildTranslator }) {
    Object.assign(this, { getEngine, detect, send, onProgress, build });
    this.prio = new Priorities();
    this.ocr = new Slots(1, this.prio);
    this.translate = new Slots(TRANSLATE_SLOTS, this.prio);
    this.siteLang = new Map(); // sitio → último idioma leído en sus imágenes
    this.current = null;
  }

  /** Traductor de la configuración; se rehace si cambió. */
  translator(cfg) {
    const key = JSON.stringify(cfg);
    if (this.current?.key !== key) this.current = { key, tr: new Cached(this.build(cfg, this.onProgress)) };
    return this.current.tr;
  }

  setPrio(items) {
    for (const [id, p] of items) if (this.prio.map.has(id)) this.prio.set(id, p);
  }

  async handle(req) {
    this.prio.set(req.id, req.prio ?? 50);
    try {
      if (req.type === "ping") {
        const t = this.translator(req.cfg);
        this.send({
          id: req.id, kind: "result", info: await t.inner.ping(),
          backend: t.inner.name, backendKey: await t.inner.nameKey?.(),
        });
      } else if (req.type === "texts") {
        const texts = await this.texts(req);
        this.send({ id: req.id, kind: "result", texts, reasoned: !!this.translator(req.cfg).inner.reasoned });
      } else if (req.type === "image") {
        await this.image(req);
        this.send({ id: req.id, kind: "done" });
      } else {
        throw new Error(`tipo de pedido desconocido: ${req.type}`);
      }
    } catch (e) {
      this.send({ id: req.id, kind: "error", error: e.message || String(e), key: e.key, args: e.args, pair: e.pair });
    } finally {
      this.prio.forget(req.id);
    }
  }

  /**
   * Idioma de unos textos de la página, probando primero todo junto. Con poco
   * texto el detector inventa (gaélico por «TOP UP»): ahí solo se le cree un
   * idioma de los habituales o el que declara la página.
   */
  async sourceOf(texts, hint) {
    const all = texts.join("\n");
    const enough = (all.match(/\p{L}/gu) || []).length >= ENOUGH_LETTERS;
    const best = ((await this.detect(all).catch(() => [])) || [])
      .map((l) => ({ lang: base(l.language), pct: l.percentage }))
      .filter((l) => l.lang && l.lang !== "und" && (enough || l.lang in LANGS || l.lang === base(hint)))
      .sort((a, b) => b.pct - a.pct)[0];
    return best?.lang || base(hint) || "en";
  }

  async texts(req) {
    const { texts, cfg, id } = req;
    const dst = base(req.dst);
    const auto = !req.src || req.src === "auto";
    const src = auto ? await this.sourceOf(texts, req.hint) : base(req.src);
    if (src === dst) return texts;
    const t = this.translator(cfg);
    if (req.fresh) t.forget(texts, src, dst);
    return this.translate.run(id, () => t.translateBatch(texts, src, dst));
  }

  async image(req) {
    const { id, cfg, site } = req;
    const dst = base(req.dst);
    const full = await createImageBitmap(new Blob([fromBase64(req.data)]));
    const crop = req.crop ? clampRect(req.crop, full.width, full.height) : { x: 0, y: 0, w: full.width, h: full.height };
    const img = req.crop ? await createImageBitmap(full, crop.x, crop.y, crop.w, crop.h) : full;
    try {
      const engine = await this.getEngine();
      const opts = { lang: packFor(req.src) ? base(req.src) : "auto", hint: this.siteLang.get(site) || req.hint };
      const page = await this.ocr.run(id, () => (req.single ? engine.readZone(img, opts) : engine.read(img, opts)));
      if (page.sure && page.lang && site) this.siteLang.set(site, page.lang);
      // Un modelo con visión puede leer lo que acá no se pudo, si es legible. Una
      // zona elegida a mano es para mejorar algo: se mira siempre.
      const { vision } = this.translator(cfg);
      const clear = (b) => !isBlurry(img, b);
      const blocks = !vision ? page.blocks : [
        ...page.blocks.map((b) => ({ ...b, doubt: (b.doubt || !!req.single) && clear(b) })),
        ...page.unread.filter(clear),
      ];
      this.send({
        id, kind: "ocr", w: full.width, h: full.height, lang: page.lang,
        blocks: blocks.map((b) => this.describe(img, b, crop)),
      });
      if (blocks.length) await this.translateBlocks(req, cfg, img, blocks, page, dst, vision);
    } finally {
      img.close();
      full.close();
    }
  }

  /** Bloque como lo dibuja la página, en píxeles de la imagen completa. */
  describe(img, b, { x: ox, y: oy }) {
    const cover = b.cover || b;
    const bg = sampleBackground(img, cover);
    const parts = (b.cover ? [b.cover] : b.lines).map((p) => {
      const m = Math.min(6, Math.max(2, p.h * 0.05));
      return [p.x + ox - m, p.y + oy - m, p.w + 2 * m, p.h + 2 * m];
    });
    return {
      parts, x: b.x + ox - 1, y: b.y + oy - 1, w: b.w + 2, h: b.h + 2, text: b.text, bg, fg: contrast(bg),
      // La caja de cada línea es algo más alta que sus letras.
      line_h: Math.max(8, median(b.lines.map((l) => (b.vertical ? l.w : l.h))) * 0.85),
    };
  }

  /**
   * Lo que se leyó bien se traduce como texto. Con visión, de lo dudoso va
   * además el recorte, para que el modelo lo lea él (la imagen es lo que más tarda).
   */
  async translateBlocks({ id, fresh }, cfg, img, blocks, { lang: src, sure }, dst, vision) {
    const t = this.translator(cfg);
    const all = blocks.map((b, i) => ({ ...b, i }));
    const look = vision ? all.filter((b) => b.doubt) : [];
    const plain = all.filter((b) => !look.includes(b));
    const send = (list, texts) => list.forEach((b, n) => this.send({ id, kind: "tr", start: b.i, texts: [texts[n]] }));
    // Ya está en el idioma del usuario: se deja el original.
    const keep = (list) => send(list, list.map(() => "-"));
    const chunks = (list) => Array.from({ length: Math.ceil(list.length / IMAGE_CHUNK) }, (_, n) => list.slice(n * IMAGE_CHUNK, (n + 1) * IMAGE_CHUNK));
    const same = src === dst;
    if (same && sure) return keep(all);
    if (fresh) t.forget(blocks.map((b) => b.text), src, dst);

    const asText = (list) => {
      keep(list.filter((b) => !b.text));
      const own = list.filter((b) => b.text);
      if (same) return keep(own);
      return Promise.all(chunks(own).map(async (part) => {
        try {
          send(part, await this.translate.run(id, () => t.translateBatch(part.map((b) => b.text), src, dst)));
        } catch (e) {
          for (const b of part) this.send({ id, kind: "tr_error", start: b.i, count: 1, error: e.message, key: e.key, args: e.args, pair: e.pair });
        }
      }));
    };
    const context = plain.map((b) => b.text);
    const asImage = async (part) => {
      try {
        const { jpeg, ys } = await cropSheet(img, part, t.inner.imageMaxPx);
        const segs = part.map((b, n) => ({ text: b.text, y: ys[n] }));
        // Si no se reconoció el idioma, que lo vea el modelo.
        send(part, await this.translate.run(id, () => t.translateCrops(jpeg, segs, sure ? src : "auto", dst, context)));
      } catch (e) {
        console.warn("[Komaglot] visión falló, se usa solo texto:", e.message);
        await asText(part);
      }
    };
    await Promise.all([asText(plain), ...chunks(look).map(asImage)]);
  }
}
