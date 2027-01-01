// Genera extension/translate/firefox-models.js: qué modelos de traducción de
// Firefox (MPL 2.0) se usan, fijados con su SHA-256. Uso: node scripts/firefox-models.mjs
//
// Salen del depósito público de Mozilla (ver el README de github.com/mozilla/translations).
import { createHash } from "node:crypto";
import fs from "node:fs";
import { gunzipSync } from "node:zlib";

const BUCKET = "https://storage.googleapis.com/moz-fx-translations-data--303e-prod-translations-data/";
const TARGETS = new Set(["es", "pt", "fr", "de", "it", "ja", "zh", "ko", "ru"]);
const TYPES = { model: "model", lexicalShortlist: "lex", vocab: "vocab", srcVocab: "srcvocab", trgVocab: "trgvocab" };

async function get(path, method = "GET") {
  const r = await fetch(BUCKET + path, { method, headers: { "Accept-Encoding": "identity" } });
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r;
}

const { models } = await (await get("db/models.json")).json();
const entries = [];
for (const key of Object.keys(models).sort()) {
  const [src, dst] = key.split("-");
  // Siempre se pasa por el inglés. "base-memory" es la variante liviana.
  if (!(dst === "en" || (src === "en" && TARGETS.has(dst)))) continue;
  const m = models[key].find((x) => x.architecture === "base-memory" && x.releaseStatus?.startsWith("Release"));
  if (!m) continue;
  const files = await Promise.all(Object.entries(m.files).filter(([t]) => t in TYPES).map(async ([t, { path, uncompressedHash }]) => {
    // El resumen del modelo lo da el registro; el de los demás, que son chicos, se calcula.
    const r = await get(path, t === "model" ? "HEAD" : "GET");
    if (t === "model") return `    model: ["${path}", "${uncompressedHash}", ${Number(r.headers.get("content-length"))}],`;
    const data = Buffer.from(await r.arrayBuffer());
    return `    ${TYPES[t]}: ["${path}", "${createHash("sha256").update(gunzipSync(data)).digest("hex")}", ${data.length}],`;
  }));
  entries.push(`  "${key}": {\n${files.join("\n")}\n  },`);
}
fs.writeFileSync(new URL("../extension/translate/firefox-models.js", import.meta.url), `// Generado por scripts/firefox-models.mjs: no editar a mano.
// dirección → archivo → [ruta, SHA-256 ya descomprimido, bytes por descargar].

export const BASE = "${BUCKET}";

export const DIRECTIONS = {
${entries.join("\n")}
};
`);
console.log(`${entries.length} direcciones`);
