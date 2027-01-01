// Utilidades de imagen: base64, recortes, color de fondo y trozos de página.

export function fromBase64(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Rectángulo pedido, en enteros y dentro de la imagen. */
export function clampRect(c, w, h) {
  const x = Math.min(Math.max(0, Math.floor(c.x || 0)), w - 1);
  const y = Math.min(Math.max(0, Math.floor(c.y || 0)), h - 1);
  return { x, y, w: Math.min(Math.max(1, Math.floor(c.w || 0)), w - x), h: Math.min(Math.max(1, Math.floor(c.h || 0)), h - y) };
}

const median = (v) => v.sort((a, b) => a - b)[v.length >> 1] ?? 0;
export { median };

/** Fondo del texto: mediana del color en un anillo justo afuera de la caja. */
export function sampleBackground(img, b) {
  const r = clampRect({ x: b.x - 3, y: b.y - 3, w: b.w + 6, h: b.h + 6 }, img.width, img.height);
  const ctx = new OffscreenCanvas(r.w, r.h).getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
  const edges = [[0, 0, r.w, 1], [0, r.h - 1, r.w, 1], [0, 0, 1, r.h], [r.w - 1, 0, 1, r.h]]
    .map((e) => ctx.getImageData(...e).data);
  return [0, 1, 2].map((c) => median(edges.flatMap((d) => Array.from({ length: d.length / 4 }, (_, i) => d[i * 4 + c]))));
}

export function contrast([r, g, b]) {
  return (r * 299 + g * 587 + b * 114) / 1000 > 140 ? [20, 20, 20] : [245, 245, 245];
}

/**
 * Ancho de los bordes, en píxeles: cuánto tarda en pasar del papel a la tinta.
 * Nítido ≈ 2; crece con el desenfoque. `data`: RGBA.
 */
export function edgeWidth(data, w, h) {
  const gray = new Float32Array(w * h);
  for (let i = 0; i < gray.length; i++) gray[i] = data[i * 4] * 0.3 + data[i * 4 + 1] * 0.59 + data[i * 4 + 2] * 0.11;
  const steps = new Float32Array(w * h);
  for (let y = 0; y < h - 1; y++) {
    for (let x = 0; x < w - 1; x++) {
      const i = y * w + x;
      steps[i] = Math.max(Math.abs(gray[i + 1] - gray[i]), Math.abs(gray[i + w] - gray[i]));
    }
  }
  const at = (v, p) => v.sort()[Math.min(v.length - 1, Math.floor(v.length * p))];
  const step = at(steps, 0.99);
  return step < 1 ? Infinity : (at(gray, 0.98) - at(gray, 0.02)) / step;
}

/** Medido: lo legible no pasa de 0,08 y lo ilegible empieza en 0,10. */
const MAX_BLUR = 0.09;

/** Borroso para el tamaño de su letra: ahí un modelo con visión inventa en vez de leer. */
export function isBlurry(img, b) {
  const r = clampRect(b.cover || b, img.width, img.height);
  const ctx = new OffscreenCanvas(r.w, r.h).getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
  const letter = median(b.lines.map((l) => (b.vertical ? l.w : l.h)));
  return edgeWidth(ctx.getImageData(0, 0, r.w, r.h).data, r.w, r.h) / letter > MAX_BLUR;
}

const GAP = 12;
const LABEL = 44;

/**
 * Recortes de unos bloques, numerados y uno debajo del otro, en un solo JPEG.
 * → {jpeg, ys}: `ys`, altura de cada uno en porcentaje.
 */
export async function cropSheet(img, blocks, maxPx) {
  const crops = blocks.map((b) => {
    const c = b.cover || b;
    const m = Math.max(8, Math.min(c.w, c.h) * 0.15);
    return clampRect({ x: c.x - m, y: c.y - m, w: c.w + 2 * m, h: c.h + 2 * m }, img.width, img.height);
  });
  const w = LABEL + Math.max(...crops.map((c) => c.w));
  const h = crops.reduce((n, c) => n + c.h + GAP, 0);
  const k = Math.min(1, maxPx / Math.max(w, h));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.scale(k, k);
  ctx.fillStyle = "#808080";
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "#fff";
  ctx.font = "bold 28px sans-serif";
  let y = 0;
  const ys = crops.map((c, i) => {
    ctx.fillText(String(i + 1), 6, y + Math.min(c.h, 30));
    ctx.drawImage(img, c.x, c.y, c.w, c.h, LABEL, y, c.w, c.h);
    const middle = ((y + c.h / 2) / h) * 100;
    y += c.h + GAP;
    return middle;
  });
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
  return { jpeg: toBase64(await blob.arrayBuffer()), ys };
}
