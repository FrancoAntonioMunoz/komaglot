// Arma un PDF con una imagen JPEG por página. No hace falta más que eso, así
// que se escribe a mano en vez de cargar una biblioteca.

/** Lado máximo de una página, en puntos, que aceptan los lectores de PDF. */
const MAX_SIDE = 14400;

/** `pages`: [{blob (JPEG RGB), w, h (píxeles), pt: [ancho, alto]?}] → Blob. */
export function buildPdf(pages) {
  const parts = [];
  const offsets = [];
  let size = 0;
  const add = (p) => {
    parts.push(p);
    size += typeof p === "string" ? p.length : p.size; // los textos son solo ASCII
  };
  const obj = (n, ...body) => {
    offsets[n] = size;
    add(`${n} 0 obj\n`);
    body.forEach(add);
    add("\nendobj\n");
  };
  add("%PDF-1.4\n");
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(" ")}] >>`);
  pages.forEach(({ blob, w, h, pt = [w / 2, h / 2] }, i) => {
    const n = 3 + i * 3;
    const k = Math.min(1, MAX_SIDE / Math.max(...pt));
    const [pw, ph] = pt.map((v) => (v * k).toFixed(2));
    const draw = `q ${pw} 0 0 ${ph} 0 0 cm /I Do Q`;
    obj(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /I ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`);
    obj(n + 1, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    obj(n + 2, `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${blob.size} >>\nstream\n`, blob, "\nendstream");
  });
  const xref = size;
  const count = offsets.length;
  add(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let n = 1; n < count; n++) add(`${String(offsets[n]).padStart(10, "0")} 00000 n \n`);
  add(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: "application/pdf" });
}
