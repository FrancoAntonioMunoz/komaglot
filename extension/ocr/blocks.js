// Junta lo que da el detector de globos con las líneas leídas: un bloque por
// globo (o por texto suelto), con su texto en orden de lectura.

import { isColumn } from "./vertical.js";

const alnum = (s) => (s.match(/[\p{L}\p{N}]/gu) || []).length;

export function inside(l, d) {
  const [cx, cy] = [l.x + l.w / 2, l.y + l.h / 2];
  return cx >= d.x && cx <= d.x + d.w && cy >= d.y && cy <= d.y + d.h;
}

/**
 * Una línea que cruza dos textos vecinos (globos muy juntos) se parte entre
 * ellos, para que no se mezclen.
 */
export function splitAcross(lines, regions) {
  return lines.flatMap((l) => {
    if (isColumn(l)) return [l];
    const cy = l.y + l.h / 2;
    const hit = regions
      .filter((d) => cy > d.y && cy < d.y + d.h)
      .filter((d) => Math.min(l.x + l.w, d.x + d.w) - Math.max(l.x, d.x) > l.h)
      .sort((a, b) => a.x - b.x);
    const cuts = [];
    for (let i = 1; i < hit.length; i++) {
      const [end, start] = [hit[i - 1].x + hit[i - 1].w, hit[i].x];
      if (Math.abs(start - end) > l.h * 2 && start < end) return [l]; // uno encima del otro: no son vecinos
      cuts.push((end + start) / 2);
    }
    const edges = [l.x, ...cuts, l.x + l.w];
    return edges.slice(1).map((x1, i) => ({ ...l, x: edges[i], w: x1 - edges[i] }));
  });
}

/** Texto vertical: columnas de derecha a izquierda. */
function columnOrder(lines) {
  const cols = [];
  for (const l of [...lines].sort((a, b) => b.x + b.w / 2 - (a.x + a.w / 2))) {
    const col = cols.at(-1);
    const c = l.x + l.w / 2;
    if (col && Math.abs(c - col.c) < Math.min(l.w, col.w) * 0.5) col.items.push(l);
    else cols.push({ c, w: l.w, items: [l] });
  }
  return cols.flatMap((r) => r.items.sort((a, b) => a.y - b.y));
}

/** Orden de lectura: por filas de izquierda a derecha, o por columnas si es vertical. */
export function readingOrder(lines, vertical = false) {
  if (vertical) return columnOrder(lines);
  const rows = [];
  for (const l of [...lines].sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2))) {
    const row = rows.at(-1);
    const c = l.y + l.h / 2;
    if (row && Math.abs(c - row.c) < Math.min(l.h, row.h) * 0.5) row.items.push(l);
    else rows.push({ c, h: l.h, items: [l] });
  }
  return rows.flatMap((r) => r.items.sort((a, b) => a.x - b.x));
}

function union(boxes) {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return {
    x, y,
    w: Math.max(...boxes.map((b) => b.x + b.w)) - x,
    h: Math.max(...boxes.map((b) => b.y + b.h)) - y,
  };
}

/** La palabra cortada con guion al final de una línea se vuelve a unir. */
export function joinLines(texts, spaces = true) {
  if (!spaces) {
    // Chino y japonés no llevan espacios, salvo entre dos palabras latinas.
    return texts.reduce((a, b) => (/[A-Za-z0-9]$/.test(a) && /^[A-Za-z0-9]/.test(b) ? `${a} ${b}` : a + b));
  }
  return texts.reduce((a, b) => (/\p{L}-$/u.test(a) && /^\p{Ll}/u.test(b) ? a.slice(0, -1) + b : `${a} ${b}`));
}

/**
 * La traducción puede ocupar algo más que el original sin salirse del globo,
 * que se toma como una elipse. El texto vertical es angosto: su traducción,
 * horizontal, usa todo el ancho disponible.
 */
export function growInBubble(d, bubbles, vertical) {
  const [cx, cy] = [d.x + d.w / 2, d.y + d.h / 2];
  const b = bubbles.find((b) => cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h);
  if (!b) return { x: d.x, y: d.y, w: d.w, h: d.h };
  const [kx, ky] = vertical ? [3, 0] : [0.12, 0.12];
  const y0 = Math.min(d.y, Math.max(d.y - d.h * ky, b.y + b.h * 0.12));
  const y1 = Math.max(d.y + d.h, Math.min(d.y + d.h * (1 + ky), b.y + b.h * 0.88));
  // Ancho de la elipse a la altura de la esquina más alejada del centro.
  const [bx, by] = [b.x + b.w / 2, b.y + b.h / 2];
  const t = Math.min(1, Math.max(by - y0, y1 - by) / (b.h / 2));
  const half = (b.w / 2) * Math.sqrt(1 - t * t) * 0.96;
  const x0 = Math.min(d.x, Math.max(d.x - d.w * kx, bx - half));
  const x1 = Math.max(d.x + d.w, Math.min(d.x + d.w * (1 + kx), bx + half));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function toBlock(lines, kind, spaces, rect) {
  const area = (ls) => ls.reduce((n, l) => n + l.w * l.h, 0);
  const vertical = !spaces && area(lines.filter(isColumn)) > area(lines) / 2;
  const own = readingOrder(lines, vertical);
  return { kind, vertical, ...(rect || union(own)), text: joinLines(own.map((l) => l.text), spaces), lines: own };
}

/** Lecturas menos confiables que esto se descartan. */
const MIN_SCORE = 0.6;
/** Fuera de globos se exige más: suelen ser letras del dibujo (onomatopeyas, carteles). */
const MIN_SCORE_FREE = 0.8;

const meanScore = (b) => b.lines.reduce((s, l) => s + l.score * l.text.length, 0) / b.lines.reduce((n, l) => n + l.text.length, 0);
const worthy = (b) => b.kind === "text_bubble" || (alnum(b.text) >= 3 && meanScore(b) >= MIN_SCORE_FREE);

/** Una línea por debajo de esto suele tener alguna letra mal leída. */
const SURE_SCORE = 0.9;

/** Si conviene que un modelo con visión mire el globo. `read`: todas sus líneas, también las descartadas. */
export const isDoubtful = (read) => read.some((l) => (!l.text || alnum(l.text) > 0) && l.score < SURE_SCORE);

/** Globos con texto que no quedaron en ningún bloque: no se pudieron leer. */
export function unreadBubbles(dets, blocks, found) {
  const bubbles = dets.filter((d) => d.kind === "bubble");
  return dets.filter((d) => d.kind === "text_bubble").filter((d) => {
    const taken = (b) => inside(b.cover || b, d) || inside(d, b.cover || b);
    return !blocks.some(taken);
  }).map((d) => {
    const own = found.filter((l) => inside(l, d));
    const cover = own.length ? union(own) : { x: d.x, y: d.y, w: d.w, h: d.h };
    // Sin líneas no se sabe el tamaño de la letra: se supone un globo de tres renglones.
    const lines = own.length ? own : [{ ...cover, h: cover.h / 3 }];
    return { kind: d.kind, vertical: false, text: "", lines, cover, doubt: true, ...growInBubble(cover, bubbles, false) };
  });
}

/**
 * `dets`: cajas del detector. `lines`: líneas con `text` y `score`. `found`: todo
 * lo que se encontró antes de descartar furigana, para taparlo también.
 */
export function buildBlocks(dets, lines, { spaces = true, found = lines } = {}) {
  const good = lines.filter((l) => l.text && l.score >= MIN_SCORE);
  const regions = dets.filter((d) => d.kind !== "bubble");
  const bubbles = dets.filter((d) => d.kind === "bubble");
  const own = new Map(regions.map((d) => [d, []]));
  const loose = [];
  for (const l of good) {
    // Si cae en varias zonas, la más chica es la más precisa.
    const home = regions.filter((d) => inside(l, d)).sort((a, b) => a.w * a.h - b.w * b.h)[0];
    (home ? own.get(home) : loose).push(l);
  }
  const blocks = [];
  for (const [d, ls] of own) {
    if (!ls.length) continue;
    // Fuera de globos el texto va sobre el dibujo: se tapan solo sus líneas.
    const b = toBlock(ls, d.kind, spaces);
    if (d.kind === "text_bubble") {
      // Se tapa todo el texto del globo, también lo que no se pudo leer. La
      // caja del detector no sirve: suele ser más grande y se asoma por las esquinas.
      b.cover = union([...ls, ...found.filter((l) => inside(l, d))]);
      Object.assign(b, growInBubble(b.cover, bubbles, b.vertical));
    }
    b.doubt = isDoubtful(lines.filter((l) => inside(l, d)));
    if (worthy(b)) blocks.push(b);
  }
  // Lo que el detector no vio: líneas seguidas y alineadas forman un párrafo.
  const groups = [];
  for (const l of loose.sort((a, b) => a.y - b.y)) {
    const g = groups.find((g) => {
      const p = g.at(-1);
      const overlap = Math.min(p.x + p.w, l.x + l.w) - Math.max(p.x, l.x);
      return l.y - (p.y + p.h) < Math.max(p.h, l.h) * 0.7 && overlap > Math.min(p.w, l.w) * 0.5;
    });
    g ? g.push(l) : groups.push([l]);
  }
  for (const g of groups) {
    const b = toBlock(g, "text_free", spaces);
    b.doubt = isDoubtful(g);
    if (worthy(b)) blocks.push(b);
  }
  return blocks.sort((a, b) => a.y - b.y);
}
