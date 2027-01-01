// Idiomas que se pueden leer y qué paquete (lector) usa cada uno, y detección
// del idioma de una página a partir de unas pocas líneas.

export const LANGS = {
  en: "latin", es: "latin", pt: "latin", fr: "latin", de: "latin", it: "latin",
  ja: "cjk", zh: "cjk", ko: "ko", ru: "cyrillic",
};

/** Orden en que se prueban los paquetes: del más liviano y usado al resto. */
export const PACK_ORDER = ["latin", "cjk", "ko", "cyrillic"];

const SCRIPT = {
  latin: /\p{Script=Latin}/gu,
  cjk: /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu,
  ko: /\p{Script=Hangul}/gu,
  cyrillic: /\p{Script=Cyrillic}/gu,
};

const count = (s, re) => (s.match(re) || []).length;
const base = (tag) => (tag || "").toLowerCase().split(/[-_]/)[0];

export function packFor(lang) {
  return LANGS[base(lang)];
}

/**
 * Qué tan creíble es lo que leyó un paquete (0–1). Con el paquete equivocado
 * casi no salen letras de su alfabeto, o salen con poca confianza.
 */
export function plausibility(pack, reads) {
  const text = reads.map((r) => r.text).join("").replace(/\s/g, "");
  if (!text) return 0;
  const scores = reads.map((r) => r.score).sort((a, b) => a - b);
  const own = count(text, SCRIPT[pack]);
  // Una dirección web o una marca de agua puede tener más letras que el diálogo
  // y no quita que la página esté en coreano: ahí se cuentan solo las demás letras.
  const latin = pack === "latin" ? 0 : count(text, SCRIPT.latin);
  const total = latin > own && own >= text.length * 0.15 ? count(text, /\p{L}/gu) - latin : text.length;
  return (own / total) * scores[scores.length >> 1];
}

export const PLAUSIBLE = 0.6;
/** Por debajo de esto lo leído no es texto de ningún idioma conocido. */
export const NOISE = 0.35;

/**
 * Elige el paquete leyendo las mismas líneas con uno y otro hasta que lo leído
 * tenga sentido. `read(pack)` devuelve las lecturas; un paquete solo se
 * descarga si hace falta llegar a él. `allowed(pack)`: si vale la pena probarlo.
 */
export async function choosePack(read, hint, allowed = () => true) {
  const first = packFor(hint);
  const order = first ? [first, ...PACK_ORDER.filter((p) => p !== first)] : PACK_ORDER;
  let best = null;
  for (const pack of order) {
    if (pack !== order[0] && !allowed(pack)) continue;
    const reads = await read(pack);
    const score = plausibility(pack, reads);
    if (!best || score > best.score) best = { pack, score, reads };
    if (score >= PLAUSIBLE) break;
  }
  return { ...best, sure: best.score >= PLAUSIBLE };
}

/** Con tantos caracteres chinos y nada de kana, no es japonés. */
const HAN_ONLY = 20;

/** Idioma dentro del alfabeto. `detect(texto)` devuelve [{language, percentage}] (chrome.i18n). */
export async function nameLanguage(pack, text, detect, hint) {
  if (pack === "ko") return "ko";
  if (pack === "cjk") {
    if (count(text, /[\p{Script=Hiragana}\p{Script=Katakana}]/gu)) return "ja";
    return base(hint) === "ja" && count(text, /\p{Script=Han}/gu) < HAN_ONLY ? "ja" : "zh";
  }
  const known = (l) => LANGS[l] === pack;
  const found = ((await detect?.(text)) || [])
    .map((l) => ({ lang: base(l.language), pct: l.percentage }))
    .filter((l) => known(l.lang))
    .sort((a, b) => b.pct - a.pct)[0];
  if (found) return found.lang;
  return known(base(hint)) ? base(hint) : pack === "cyrillic" ? "ru" : "en";
}
