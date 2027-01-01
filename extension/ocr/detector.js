// Detector de globos y texto para cómics (RT-DETR-v2,
// `ogkalu/comic-text-and-bubble-detector`, Apache 2.0) con ONNX Runtime Web.
// Marca tres clases: globo, texto dentro de globo y texto fuera de globos.

const INPUT = 640;
const MIN_SCORE = 0.4;
const KINDS = ["bubble", "text_bubble", "text_free"];

export function iou(a, b) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / (a.w * a.h + b.w * b.h - w * h);
}

/** Ventanas solapadas del alto de una página: los webtoons son muy largos. */
export function windows(w, h) {
  const win = Math.max(Math.floor(w * 1.4), INPUT);
  if (h <= win + Math.floor(win / 4)) return [{ y: 0, h }];
  const step = Math.floor((win * 4) / 5);
  const out = [];
  for (let y = 0; ; y += step) {
    const th = Math.min(win, h - y);
    out.push({ y, h: th });
    if (y + th >= h) return out;
  }
}

/** Une lo encontrado en cada ventana. Lo cortado por un borde se toma de la otra. */
export function mergeWindows(parts, h) {
  const all = [];
  for (const { win, dets } of parts) {
    for (const d of dets) {
      const cutTop = win.y > 0 && d.y < 2;
      const cutBottom = win.y + win.h < h && d.y + d.h > win.h - 2;
      if (!cutTop && !cutBottom) all.push({ ...d, y: d.y + win.y });
    }
  }
  if (parts.length === 1) return all;
  all.sort((a, b) => b.score - a.score);
  const out = [];
  for (const d of all) {
    if (!out.some((o) => o.kind === d.kind && iou(o, d) > 0.5)) out.push(d);
  }
  return out;
}

export class Detector {
  constructor(ort, session) {
    this.ort = ort;
    this.session = session;
    this.canvas = new OffscreenCanvas(INPUT, INPUT);
    this.ctx = this.canvas.getContext("2d", { willReadFrequently: true });
    this.ctx.imageSmoothingQuality = "high";
  }

  static async load(ort, model, options) {
    return new Detector(ort, await ort.InferenceSession.create(model, options));
  }

  /** `img`: ImageBitmap o canvas. Devuelve cajas en píxeles de la imagen. */
  async detect(img) {
    const parts = [];
    for (const win of windows(img.width, img.height)) {
      parts.push({ win, dets: await this.detectWindow(img, win) });
    }
    return mergeWindows(parts, img.height);
  }

  async detectWindow(img, win) {
    this.ctx.drawImage(img, 0, win.y, img.width, win.h, 0, 0, INPUT, INPUT);
    const px = this.ctx.getImageData(0, 0, INPUT, INPUT).data;
    const plane = INPUT * INPUT;
    const data = new Float32Array(3 * plane);
    for (let i = 0; i < plane; i++) {
      for (let c = 0; c < 3; c++) data[c * plane + i] = px[i * 4 + c] / 255;
    }
    const { Tensor } = this.ort;
    const out = await this.session.run({
      images: new Tensor("float32", data, [1, 3, INPUT, INPUT]),
      orig_target_sizes: new Tensor("int64", BigInt64Array.from([BigInt(img.width), BigInt(win.h)]), [1, 2]),
    });
    const [labels, boxes, scores] = [out.labels.data, out.boxes.data, out.scores.data];
    const clamp = (v, max) => Math.min(Math.max(v, 0), max);
    const dets = [];
    for (let i = 0; i < scores.length; i++) {
      const kind = KINDS[Number(labels[i])];
      if (scores[i] < MIN_SCORE || !kind) continue;
      const x = clamp(boxes[i * 4], img.width);
      const y = clamp(boxes[i * 4 + 1], win.h);
      const w = clamp(boxes[i * 4 + 2], img.width) - x;
      const h = clamp(boxes[i * 4 + 3], win.h) - y;
      if (w >= 4 && h >= 4) dets.push({ kind, x, y, w, h, score: scores[i] });
    }
    return dets;
  }
}
