// Lectura completa de una imagen: globos, líneas, idioma y texto.

import { buildBlocks, inside, splitAcross, toBlock, unreadBubbles } from "./blocks.js";
import { NOISE, choosePack, nameLanguage, packFor } from "./languages.js";
import { dropFurigana, fixTwins, isColumn, splitColumns, stackColumns } from "./vertical.js";

/** Líneas que se leen para reconocer el idioma. */
const SAMPLE = 6;

export class PageReader {
  /**
   * `detector` y `finder`: modelos comunes a todos los idiomas.
   * `getReader(pack)`: lector de un paquete (lo descarga si falta).
   * `hasReader(pack)`: si ya está listo para usar.
   * `detect(texto)`: detector de idioma del navegador.
   */
  constructor({ detector, finder, getReader, hasReader = () => false, detect }) {
    Object.assign(this, { detector, finder, getReader, hasReader, detect });
  }

  /**
   * → {lang, sure, blocks, unread}. `unread`: globos que no se pudieron leer.
   * `lang`: idioma elegido (si la página resulta ser de otro, se usa ese), o "auto". `hint`: idioma probable (el último del sitio, el de la página).
   */
  async read(img, { lang = "auto", hint } = {}) {
    const dets = await this.detector.detect(img);
    const regions = dets.filter((d) => d.kind !== "bubble");
    const lines = splitAcross(await this.finder.find(img), regions);
    lines.push(...(await this.findMissed(img, regions, lines)));
    const page = await this.finish(img, lines, regions, { lang, hint }, (read, spaces) => buildBlocks(dets, read, { spaces, found: lines }));
    return { ...page, unread: unreadBubbles(dets, page.blocks, lines) };
  }

  /** Zona elegida por el usuario: todo su texto se junta en un solo bloque. */
  async readZone(img, { lang = "auto", hint } = {}) {
    const side = Math.min(960, Math.max(320, Math.max(img.width, img.height) * 2));
    const lines = await this.finder.findWindow(img, { y: 0, h: img.height }, side);
    const page = await this.finish(img, lines, [], { lang, hint, zone: true }, (read, spaces) => {
      const good = read.filter((l) => l.text && l.score >= 0.4);
      return good.length ? [toBlock(good, "zone", spaces)] : [];
    });
    const all = { kind: "text_bubble", x: 0, y: 0, w: img.width, h: img.height };
    return { ...page, unread: page.blocks.length ? [] : unreadBubbles([all], [], lines) };
  }

  /** Reconoce el idioma, lee las líneas y arma los bloques con `toBlocks`. */
  async finish(img, lines, regions, { lang, hint, zone }, toBlocks) {
    const fixed = packFor(lang);
    const nothing = { lang: fixed ? lang : null, sure: false, blocks: [] };
    if (!lines.length) return nothing;
    const sample = this.sample(lines, regions);
    // Sin globos suele ser solo dibujo u onomatopeyas: no se descarga otro lector por eso.
    // El ruso va último: para llegar a él hace falta más que un globo que no se entiende.
    const bubbles = regions.filter((d) => d.kind === "text_bubble").length;
    const allowed = (p) => zone || bubbles >= (p === "cyrillic" ? 2 : 1) || this.hasReader(p);
    let { pack, sure, score } = await choosePack((p) => this.readAll(img, sample, p), fixed ? lang : hint, allowed);
    if (fixed && !sure) pack = fixed; // en la duda manda lo elegido
    else if (score < NOISE) return nothing;
    if (pack === "cjk") lines = stackColumns(dropFurigana(lines)).flatMap((l) => splitColumns(img, l));
    const read = await this.readAll(img, lines, pack);
    const blocks = toBlocks(read, pack !== "cjk");
    // El idioma se nombra con todo el texto: con pocas líneas se confunden los parecidos.
    if (pack === "cjk") for (const b of blocks) b.text = fixTwins(b.text);
    const text = blocks.map((b) => b.text).join(" ");
    // Entre idiomas del mismo alfabeto manda lo elegido, salvo japonés y chino, que no se confunden.
    const name = fixed === pack && pack !== "cjk" ? lang : await nameLanguage(pack, text, this.detect, fixed ? lang : hint);
    return { lang: name, sure, blocks };
  }

  async readAll(img, lines, pack) {
    const reader = await this.getReader(pack);
    const out = [];
    for (const l of lines) {
      out.push({ ...l, ...(await reader.read(img, l, pack === "cjk" && isColumn(l))) });
    }
    return out;
  }

  /** Las líneas más grandes de los globos: las que mejor se leen. */
  sample(lines, regions) {
    const area = (l) => l.w * l.h;
    const long = (l) => Math.max(l.w / l.h, l.h / l.w) > 1.8;
    const inBubble = lines.filter((l) => regions.some((d) => d.kind === "text_bubble" && inside(l, d)));
    const pool = [inBubble.filter(long), lines.filter(long), lines].find((p) => p.length >= 2) || lines;
    return [...pool].sort((a, b) => area(b) - area(a)).slice(0, SAMPLE);
  }

  /** Textos que marcó el detector pero sin líneas: se busca de nuevo, ampliado. */
  async findMissed(img, regions, lines) {
    const out = [];
    for (const d of regions) {
      if (lines.some((l) => inside(l, d))) continue;
      const pad = Math.min(d.w, d.h) * 0.25;
      const x = Math.max(0, d.x - pad);
      const y = Math.max(0, d.y - pad);
      const [w, h] = [Math.min(img.width, d.x + d.w + pad) - x, Math.min(img.height, d.y + d.h + pad) - y];
      const canvas = new OffscreenCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
      canvas.getContext("2d").drawImage(img, x, y, w, h, 0, 0, canvas.width, canvas.height);
      const side = Math.min(640, Math.max(160, Math.max(w, h) * 2));
      const found = await this.finder.findWindow(canvas, { y: 0, h: canvas.height }, side);
      out.push(...found.map((l) => ({ ...l, x: l.x + x, y: l.y + y })));
    }
    return out;
  }
}
