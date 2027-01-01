// Líneas de texto con PaddleOCR (Apache 2.0) y ONNX Runtime Web: `LineFinder`
// dice dónde está cada línea y `LineReader` qué dice.

import { mergeWindows, windows } from "./detector.js";
import { restoreKana, uprightLine } from "./vertical.js";

const THRESH = 0.3;
const BOX_THRESH = 0.6;
const UNCLIP = 1.5;
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];
const READ_H = 48;
/** La lectura de letras derechas ayuda solo si es de las confiables. */
const UPRIGHT_SCORE = 0.85;

/** Mapa de probabilidad → cajas (componentes conexas, agrandadas como en DB). */
export function boxesFromMap(prob, w, h) {
  const seen = new Uint8Array(w * h);
  const stack = [];
  const out = [];
  for (let start = 0; start < prob.length; start++) {
    if (seen[start] || prob[start] <= THRESH) continue;
    let [x0, y0, x1, y1, sum, n] = [w, h, 0, 0, 0, 0];
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop();
      const x = i % w;
      const y = (i - x) / w;
      sum += prob[i];
      n++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const [nx, ny] = [x + dx, y + dy];
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const j = ny * w + nx;
          if (!seen[j] && prob[j] > THRESH) {
            seen[j] = 1;
            stack.push(j);
          }
        }
      }
    }
    const [bw, bh] = [x1 - x0 + 1, y1 - y0 + 1];
    if (bw < 3 || bh < 3 || sum / n < BOX_THRESH) continue;
    const d = (bw * bh * UNCLIP) / (2 * (bw + bh));
    const [l, t] = [Math.max(0, x0 - d), Math.max(0, y0 - d)];
    out.push({
      kind: "line", x: l, y: t,
      w: Math.min(w, x1 + 1 + d) - l, h: Math.min(h, y1 + 1 + d) - t,
      score: sum / n,
    });
  }
  return out;
}

export class LineFinder {
  constructor(ort, session, longSide) {
    this.ort = ort;
    this.session = session;
    this.longSide = longSide;
  }

  static async load(ort, model, options, longSide = 960) {
    return new LineFinder(ort, await ort.InferenceSession.create(model, options), longSide);
  }

  async find(img) {
    const parts = [];
    for (const win of windows(img.width, img.height)) {
      parts.push({ win, dets: await this.findWindow(img, win) });
    }
    return mergeWindows(parts, img.height);
  }

  async findWindow(img, win, longSide = this.longSide) {
    const k = longSide / Math.max(img.width, win.h);
    const w = Math.max(32, Math.round((img.width * k) / 32) * 32);
    const h = Math.max(32, Math.round((win.h * k) / 32) * 32);
    const ctx = new OffscreenCanvas(w, h).getContext("2d", { willReadFrequently: true });
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, win.y, img.width, win.h, 0, 0, w, h);
    const px = ctx.getImageData(0, 0, w, h).data;
    const plane = w * h;
    const data = new Float32Array(3 * plane);
    for (let i = 0; i < plane; i++) {
      for (let c = 0; c < 3; c++) data[c * plane + i] = (px[i * 4 + 2 - c] / 255 - MEAN[c]) / STD[c]; // BGR
    }
    const out = await this.session.run({
      [this.session.inputNames[0]]: new this.ort.Tensor("float32", data, [1, 3, h, w]),
    });
    const [sx, sy] = [img.width / w, win.h / h];
    return boxesFromMap(out[this.session.outputNames[0]].data, w, h)
      .map((b) => ({ ...b, x: b.x * sx, y: b.y * sy, w: b.w * sx, h: b.h * sy }));
  }
}

/** CTC: se queda con el mejor carácter de cada paso, sin repetidos ni vacíos. */
export function decodeCtc(data, steps, classes, chars) {
  let text = "";
  let last = 0;
  let sum = 0;
  let n = 0;
  for (let t = 0; t < steps; t++) {
    let best = 0;
    for (let c = 1; c < classes; c++) {
      if (data[t * classes + c] > data[t * classes + best]) best = c;
    }
    if (best && best !== last) {
      text += chars[best - 1] ?? "";
      sum += data[t * classes + best];
      n++;
    }
    last = best;
  }
  return { text: text.trim(), score: n ? sum / n : 0 };
}

export class LineReader {
  constructor(ort, session, dict) {
    this.ort = ort;
    this.session = session;
    this.chars = [...dict.replace(/\r/g, "").replace(/\n$/, "").split("\n"), " "];
  }

  static async load(ort, model, dict, options) {
    return new LineReader(ort, await ort.InferenceSession.create(model, options), dict);
  }

  /** `rotate`: columna de texto vertical; se lee girada, como la vio el modelo al entrenar. */
  async read(img, b, rotate = false) {
    const turned = await this.readLine(img, b, rotate);
    if (!rotate || [...turned.text].length < 2) return turned;
    // Girada se pierden letras chicas (っ, ー): se lee también con cada letra derecha.
    const line = uprightLine(img, b, READ_H);
    if (!line) return turned;
    const upright = await this.readLine(line, { x: 0, y: 0, w: line.width, h: line.height });
    return upright.score >= UPRIGHT_SCORE ? { ...turned, text: restoreKana(turned.text, upright.text) } : turned;
  }

  async readLine(img, b, rotate = false) {
    const [long, short] = rotate ? [b.h, b.w] : [b.w, b.h];
    const w = Math.max(16, Math.min(2400, Math.round((long * READ_H) / short)));
    const ctx = new OffscreenCanvas(w, READ_H).getContext("2d", { willReadFrequently: true });
    ctx.imageSmoothingQuality = "high";
    if (rotate) {
      ctx.translate(0, READ_H);
      ctx.rotate(-Math.PI / 2);
      ctx.drawImage(img, b.x, b.y, b.w, b.h, 0, 0, READ_H, w);
    } else {
      ctx.drawImage(img, b.x, b.y, b.w, b.h, 0, 0, w, READ_H);
    }
    const px = ctx.getImageData(0, 0, w, READ_H).data;
    const plane = w * READ_H;
    const data = new Float32Array(3 * plane);
    for (let i = 0; i < plane; i++) {
      for (let c = 0; c < 3; c++) data[c * plane + i] = px[i * 4 + 2 - c] / 127.5 - 1; // BGR
    }
    const out = await this.session.run({
      [this.session.inputNames[0]]: new this.ort.Tensor("float32", data, [1, 3, READ_H, w]),
    });
    const t = out[this.session.outputNames[0]];
    const [, steps, classes] = t.dims;
    if (classes !== this.chars.length + 1) {
      throw new Error(`el diccionario no corresponde al modelo (${this.chars.length + 1} ≠ ${classes})`);
    }
    return decodeCtc(t.data, steps, classes, this.chars);
  }
}
