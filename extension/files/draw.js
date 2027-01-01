// Dibuja las traducciones sobre la página, con el mismo criterio que content.js:
// una tapa del color del fondo y el texto lo más grande que entre en el globo.

const LINE = 1.15;
const font = (size) => `600 ${size}px "Segoe UI", system-ui, sans-serif`;

// Japonés y chino no separan palabras: se corta entre letras, pero ningún
// renglón empieza con un cierre ni termina con una apertura.
const PIECES = /[「『（〈《【〔]*[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff][」』）〉》】〕、。，．！？：；…ーぁぃぅぇぉっゃゅょァィゥェォッャュョ々]*|\s+|[^\s\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]+/gu;

/** Renglones de `text` en `width`. `broken`: hubo que partir una palabra. */
export function wrap(text, width, measure) {
  const lines = [];
  let line = "";
  let broken = false;
  const flush = () => {
    if (line.trim()) lines.push(line.trim());
    line = "";
  };
  for (let piece of text.trim().match(PIECES) || []) {
    if (/^\s/.test(piece)) {
      if (piece.includes("\n")) flush();
      else line += " ";
      continue;
    }
    if (measure(line + piece) > width) flush();
    while (measure(piece) > width && [...piece].length > 1) {
      broken = true;
      const letters = [...piece];
      let n = 1;
      while (n < letters.length - 1 && measure(letters.slice(0, n + 1).join("")) <= width) n++;
      lines.push(letters.slice(0, n).join(""));
      piece = letters.slice(n).join("");
    }
    line += piece;
  }
  flush();
  return { lines, broken };
}

/** Tamaño de letra y renglones para la caja. `measure(size)` → función que mide un texto. */
export function fit(text, { w, h }, max, min, measure) {
  let size = Math.max(min, max);
  const tryAt = (s) => ({ size: s, ...wrap(text, w, measure(s)) });
  let got = tryAt(size);
  while ((got.broken || got.lines.length * size * LINE > h) && size > min) got = tryAt((size = Math.max(min, size - 1)));
  // Si ni así entra, mejor una letra chica que un texto fuera del globo.
  while (got.lines.length * size * LINE > h && size > min * 0.6) got = tryAt((size = Math.max(min * 0.6, size - 1)));
  return got;
}

/** `blocks`: los del motor, con `tr` en los que hay que dibujar. → {blob, w, h} */
export async function drawTranslated(source, blocks) {
  const img = await createImageBitmap(source);
  const { width: w, height: h } = img;
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0);
  img.close();
  const shown = blocks.filter((b) => b.tr);
  // Primero todas las tapas: la de un globo no borra el texto del vecino.
  for (const b of shown) {
    const x = Math.min(...b.parts.map((p) => p[0])), y = Math.min(...b.parts.map((p) => p[1]));
    const x1 = Math.max(...b.parts.map((p) => p[0] + p[2])), y1 = Math.max(...b.parts.map((p) => p[1] + p[3]));
    ctx.fillStyle = `rgb(${b.bg.join(",")})`;
    ctx.beginPath();
    ctx.roundRect(x, y, x1 - x, y1 - y, 3);
    ctx.fill();
  }
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const measure = (size) => {
    ctx.font = font(size);
    return (s) => ctx.measureText(s).width;
  };
  for (const b of shown) {
    const { size, lines } = fit(b.tr, { w: b.w - 4, h: b.h - 2 }, Math.round(b.line_h * 0.95), Math.max(8, w / 110), measure);
    ctx.font = font(size);
    ctx.fillStyle = `rgb(${b.fg.join(",")})`;
    const top = b.y + b.h / 2 - ((lines.length - 1) * size * LINE) / 2;
    lines.forEach((l, i) => ctx.fillText(l, b.x + b.w / 2, top + i * size * LINE));
  }
  return { blob: await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 }), w, h };
}
