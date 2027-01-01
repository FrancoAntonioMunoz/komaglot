// Texto vertical (manga): separa columnas que quedaron en una sola caja, quita
// el furigana (las letras chicas que indican cómo se lee un kanji) y recupera
// las letras chicas que se pierden al leer la columna girada.

/** Una letra sola o una línea horizontal no cuentan como columna. */
export const isColumn = (l) => l.h > l.w * 1.5;

const SMALL = 0.62;

/** Tramos con tinta de un perfil: [[desde, hasta), …]. */
export function inkRuns(profile) {
  const runs = [];
  let start = -1;
  for (let i = 0; i <= profile.length; i++) {
    if (profile[i] > 0 && start < 0) start = i;
    if (!(profile[i] > 0) && start >= 0) {
      runs.push([start, i]);
      start = -1;
    }
  }
  return runs;
}

/** Cuánta tinta hay en cada columna y en cada fila de píxeles (distinto del fondo, el gris más común). */
export function inkProfiles(rgba, w, h) {
  const luma = new Uint8Array(w * h);
  const hist = new Uint32Array(16);
  for (let i = 0; i < luma.length; i++) {
    luma[i] = (rgba[i * 4] * 299 + rgba[i * 4 + 1] * 587 + rgba[i * 4 + 2] * 114) / 1000;
    hist[luma[i] >> 4]++;
  }
  const bg = hist.indexOf(Math.max(...hist)) * 16 + 8;
  const cols = new Uint32Array(w);
  const rows = new Uint32Array(h);
  for (let i = 0; i < luma.length; i++) {
    if (Math.abs(luma[i] - bg) <= 70) continue;
    cols[i % w]++;
    rows[Math.floor(i / w)]++;
  }
  return { cols, rows };
}

/** Tramos que son columnas de verdad: sin restos finos ni furigana. */
export function mainColumns(runs, h) {
  const widest = Math.max(0, ...runs.map(([a, b]) => b - a));
  // En una columna corta, un hueco puede ser parte de la letra (い, ハ, 川).
  if (runs.length < 2 || h < widest * 3) return null;
  const main = runs.filter(([a, b]) => b - a >= widest * SMALL);
  return main.length ? main : null;
}

/** Parte una caja en sus columnas. Si no hay nada que separar devuelve la misma. */
export function splitColumns(img, l) {
  const [w, h] = [Math.round(l.w), Math.round(l.h)];
  if (w < 4 || h < 24) return [l];
  const ctx = new OffscreenCanvas(w, h).getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, l.x, l.y, l.w, l.h, 0, 0, w, h);
  const ink = inkProfiles(ctx.getImageData(0, 0, w, h).data, w, h);
  // Varias columnas cortas pueden formar una caja más ancha que alta: se reconocen
  // porque hay al menos tres letras una debajo de otra.
  if (!isColumn(l) && inkRuns(ink.rows).length < 3) return [l];
  const cols = mainColumns(inkRuns(ink.cols), h);
  if (!cols) return [l];
  return cols.map(([a, b]) => {
    const x0 = Math.max(0, a - 2);
    return { ...l, x: l.x + x0, w: Math.min(w, b + 2) - x0 };
  });
}

/**
 * Quita las cajas de furigana: chicas y pegadas a la derecha de una columna. En
 * horizontal no se toca: una línea chica sobre una grande suele ser parte del diálogo.
 */
export function dropFurigana(lines) {
  const overlap = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0);
  return lines.filter((s) => !lines.some((l) => {
    if (l === s || !isColumn(l)) return false;
    const gap = s.x - (l.x + l.w);
    return s.w < l.w * SMALL && gap < l.w * 0.3 && gap > -l.w * 0.5
      && overlap(s.y, s.y + s.h, l.y, l.y + l.h) > s.h * 0.7;
  }));
}

/** Letras sueltas apiladas → una columna. Lo demás queda igual. */
export function stackColumns(lines) {
  const single = (l) => l.w < l.h * 1.5 && l.h < l.w * 1.5;
  const stacks = [];
  const rest = lines.filter((l) => !single(l));
  for (const l of lines.filter(single).sort((a, b) => a.y - b.y)) {
    const s = stacks.find((s) => {
      const p = s.at(-1);
      const size = Math.min(p.w, l.w);
      const gap = l.y - (p.y + p.h);
      return Math.abs(l.x + l.w / 2 - (p.x + p.w / 2)) < size * 0.4 && gap < size * 0.7 && gap > -size * 0.5
        && Math.max(p.w, l.w) < size * 1.8;
    });
    s ? s.push(l) : stacks.push([l]);
  }
  for (const s of stacks) {
    const x = Math.min(...s.map((l) => l.x));
    const y = Math.min(...s.map((l) => l.y));
    const box = { ...s[0], x, y, w: Math.max(...s.map((l) => l.x + l.w)) - x, h: Math.max(...s.map((l) => l.y + l.h)) - y };
    if (isColumn(box)) rest.push(box);
    else rest.push(...s);
  }
  return rest;
}

/**
 * Dónde cortar una columna en letras: pasos parejos (las letras japonesas ocupan
 * casi siempre lo mismo) por las filas con menos tinta. Devuelve los cortes.
 */
export function letterCuts(rows, w) {
  const h = rows.length;
  const max = Math.max(1, ...rows);
  let best = null;
  for (let f = 0.8; f <= 1.25; f += 0.05) {
    const pitch = w * f;
    const [lo, hi] = [Math.max(1, Math.round(pitch * 0.75)), Math.round(pitch * 1.3)];
    const cost = new Float64Array(h + 1).fill(Infinity);
    const from = new Int32Array(h + 1);
    cost[0] = 0;
    for (let y = lo; y <= h; y++) {
      for (let d = lo; d <= hi && d <= y; d++) {
        const off = (d - pitch) / pitch;
        const c = cost[y - d] + (y < h ? rows[y] / max : 0) + off * off * 4;
        if (c < cost[y]) [cost[y], from[y]] = [c, y - d];
      }
    }
    if (cost[h] === Infinity) continue;
    const cuts = [h];
    for (let y = h; y > 0; y = from[y]) cuts.unshift(from[y]);
    const mean = cost[h] / (cuts.length - 1);
    if (!best || mean < best.mean) best = { mean, cuts };
  }
  return best?.cuts || null;
}

/** La columna como una línea horizontal, con cada letra derecha. null si no se puede cortar. */
export function uprightLine(img, l, height) {
  const [w, h] = [Math.round(l.w), Math.round(l.h)];
  if (w < 8) return null;
  const src = new OffscreenCanvas(w, h);
  const sctx = src.getContext("2d", { willReadFrequently: true });
  sctx.drawImage(img, l.x, l.y, l.w, l.h, 0, 0, w, h);
  const px = sctx.getImageData(0, 0, w, h).data;
  const { rows } = inkProfiles(px, w, h);
  const top = rows.findIndex((v) => v > 0);
  if (top < 0) return null;
  let end = h;
  while (!rows[end - 1]) end--;
  const cuts = letterCuts(rows.slice(top, end), w);
  if (!cuts) return null;
  const n = cuts.length - 1;
  const out = new OffscreenCanvas(n * height, height);
  const ctx = out.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = `rgb(${px[0]},${px[1]},${px[2]})`;
  ctx.fillRect(0, 0, out.width, height);
  for (let i = 0; i < n; i++) {
    const [a, b] = [top + cuts[i], top + cuts[i + 1]];
    const ink = inkProfiles(px.subarray(a * w * 4, b * w * 4), w, b - a);
    const first = ink.cols.findIndex((v) => v > 0);
    const wide = first < 0 ? 0 : ink.cols.findLastIndex((v) => v > 0) - first + 1;
    const tall = ink.rows.filter((v) => v > 0).length;
    const k = Math.min(height / (b - a), height / w);
    ctx.save();
    ctx.translate((i + 0.5) * height, height / 2);
    // La raya larga (ー) se escribe vertical: se acuesta.
    if (wide && wide < w * 0.35 && tall > (b - a) * 0.55) ctx.rotate(-Math.PI / 2);
    ctx.drawImage(src, 0, a, w, b - a, (-w * k) / 2, (-(b - a) * k) / 2, w * k, (b - a) * k);
    ctx.restore();
  }
  return out;
}

const KANA = /^[\p{Script=Hiragana}\p{Script=Katakana}ー]$/u;

/**
 * Añade a la lectura girada el kana que solo vio la lectura derecha (思たのに →
 * 思ったのに). Solo si ambas se parecen y coinciden justo a los dos lados.
 */
export function restoreKana(turned, upright) {
  const [a, b] = [[...turned], [...upright]];
  const n = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) n[i][j] = a[i] === b[j] ? n[i + 1][j + 1] + 1 : Math.max(n[i + 1][j], n[i][j + 1]);
  }
  if (a.length < 2 || n[0][0] < a.length * 0.7) return turned;
  const pairs = [];
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] === b[j]) pairs.push([i++, j++]);
    else if (n[i + 1][j] >= n[i][j + 1]) i++;
    else j++;
  }
  const extra = new Map(); // tras qué letra va
  for (let p = 1; p < pairs.length; p++) {
    const [[i0, j0], [i1, j1]] = [pairs[p - 1], pairs[p]];
    if (i1 !== i0 + 1 || j1 !== j0 + 2) continue;
    // Una つ normal se lee bien girada: si faltaba, era la chica.
    const c = b[j0 + 1] === "つ" ? "っ" : b[j0 + 1] === "ツ" ? "ッ" : b[j0 + 1];
    if (KANA.test(c)) extra.set(i0, c);
  }
  return a.map((c, i) => c + (extra.get(i) || "")).join("");
}

const TWINS = { 工: "エ", 口: "ロ", 力: "カ", 夕: "タ", 二: "ニ", 八: "ハ", 卜: "ト" };

/** Kanji idénticos a una letra katakana, dentro de una palabra en katakana (クロ工 → クロエ). */
export function fixTwins(text) {
  return text
    .replace(/(?<=[ァ-ヺー])[工口力夕二八卜]{2}(?!\p{Script=Han})/gu, (two) => [...two].map((c) => TWINS[c]).join(""))
    .replace(/(?<=[ァ-ヺー]{2})[工口力夕二八卜](?!\p{Script=Han})|(?<=[ァ-ヺー])[工口力夕二八卜](?=[ァ-ヺー])/gu, (c) => TWINS[c])
    .replace(/(?<=[ァ-ヺ])[一—-](?=[ァ-ヺ])/g, "ー");
}
