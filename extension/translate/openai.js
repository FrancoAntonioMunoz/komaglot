// Cualquier API compatible con OpenAI: llama.cpp, Ollama, LM Studio, un
// servidor propio o un proveedor externo con clave. Basta un modelo de texto.

import { Fail } from "../fail.js";

const NAMES = {
  en: "English", es: "Spanish", pt: "Portuguese", fr: "French", de: "German", it: "Italian",
  ja: "Japanese", ko: "Korean", zh: "Chinese", ru: "Russian",
};
const langName = (l) => NAMES[l] || (l && l !== "auto" ? l : "the source language (detect it)");

/** El servidor no respondió: no dice nada sobre lo que el modelo sabe hacer. */
export class NetworkError extends Fail {}

/** Estados con los que un servidor rechaza un ajuste que no conoce o no admite. */
const REJECTED = new Set([400, 422, 500]);

/** `thinking` de las opciones → ajustes del pedido, del más al menos habitual. */
const WAYS = {
  off: [{ reasoning_effort: "none" }, { chat_template_kwargs: { enable_thinking: false } }, {}],
  low: [{ reasoning_effort: "low" }, {}],
  high: [{ reasoning_effort: "high" }, {}],
  auto: [{}],
};

const textPrompt = (src, dst) =>
  "You are a professional translator of manga, comics and on-screen text. " +
  `Translate each numbered segment from ${langName(src)} to ${langName(dst)}. ` +
  "Segments may come from OCR and contain recognition errors: infer the intended meaning. " +
  "Segments are consecutive parts of the same page, use them as context for each other. " +
  "Keep the tone natural and colloquial, and keep names as they are. " +
  "Reply ONLY with the same numbered list, one line per segment, as `N. translation`. No notes, no explanations.";

const cropsPrompt = (src, dst, context) =>
  "You are a professional translator of manga, comics and on-screen text. " +
  "You get an image with numbered cut-outs of text from a comic page, one below another, and a list with what " +
  "OCR read in each one, which may be wrong, incomplete or empty. Read the actual text in each cut-out " +
  "(vertical Japanese text included) and trust it over the OCR. " +
  `Translate each one from ${langName(src)} to ${langName(dst)}, natural and colloquial; keep names as they are. ` +
  "Never guess or invent: if a cut-out cannot be read or has no real text (noise, drawing, logo or watermark), answer `-` for it. " +
  (context.length ? `Other text on the same page, only as context, do not translate it: ${context.map(oneLine).join(" / ")}. ` : "") +
  "Reply ONLY with the numbered list, one line per cut-out, as `N. translation`. No notes.";

/** Quita el bloque <think>…</think> de los modelos con razonamiento. */
export function stripThinking(s) {
  const i = s.lastIndexOf("</think>");
  return (i < 0 ? s : s.slice(i + "</think>".length)).trim();
}

/** Lee líneas `N. texto` (también `N)`, `N:`, `[N]`). null si falta alguna. */
export function parseNumbered(reply, n) {
  const out = new Array(n).fill(null);
  for (const line of reply.split("\n")) {
    const m = line.trim().match(/^\[?(\d+)\s*[\].):]+\s*(.*)$/);
    const i = m ? Number(m[1]) - 1 : -1;
    if (i >= 0 && i < n && out[i] === null) out[i] = m[2].trim();
  }
  return out.includes(null) ? null : out;
}

const oneLine = (s) => s.replace(/\s*\n\s*/g, " ");

export class OpenAiTranslator {
  constructor(cfg) {
    this.cfg = { ...cfg, baseUrl: (cfg.baseUrl || "").replace(/\/+$/, "") };
    this.name = cfg.model || this.cfg.baseUrl;
    this.vision = !!cfg.vision;
    this.way = 0;          // qué forma de WAYS funciona
    this.reasoned = false; // si razonó en la última respuesta
    this.imageMaxPx = cfg.imageMaxPx || 1280;
  }

  async request(path, body) {
    const { baseUrl, apiKey, timeout } = this.cfg;
    if (!baseUrl) throw new Fail("errNoUrl");
    let r;
    try {
      r = await fetch(baseUrl + path, {
        method: body ? "POST" : "GET",
        headers: { ...(body && { "Content-Type": "application/json" }), ...(apiKey && { Authorization: `Bearer ${apiKey}` }) },
        body: body && JSON.stringify(body),
        credentials: "omit",
        signal: AbortSignal.timeout((timeout || 240) * 1000),
      });
    } catch (e) {
      throw new NetworkError(e.name === "TimeoutError" ? "errTimeout" : "errConnect", baseUrl);
    }
    if (!r.ok) throw new Fail("errStatus", this.name, r.status, (await r.text().catch(() => "")).slice(0, 300));
    return r.json().catch(() => {
      throw new Fail("errBadReply");
    });
  }

  /**
   * Cada servidor apaga o gradúa el razonamiento a su manera: se prueban en
   * orden hasta que uno lo acepta y hace caso, y se recuerda cuál.
   */
  async complete(system, user, chars) {
    const ways = WAYS[this.cfg.thinking] || WAYS.off;
    for (let i = this.way; ; i++) {
      const more = i + 1 < ways.length;
      let v;
      try {
        v = await this.post(system, user, chars, ways[i]);
      } catch (e) {
        if (more && e.key === "errStatus" && REJECTED.has(e.args[1])) continue;
        throw e;
      }
      const m = v.choices?.[0]?.message;
      this.reasoned = !!m?.reasoning_content || !!m?.reasoning || /<think>\s*\S/.test(m?.content || "") ||
        v.usage?.completion_tokens_details?.reasoning_tokens > 0;
      const ignored = ways === WAYS.off && this.reasoned;
      // Gastó el límite razonando y no llegó a responder: de la forma siguiente.
      if (ignored && more && !stripThinking(m?.content || "")) continue;
      // La última forma es no pedir nada: ahí solo se llega si rechazan las otras.
      this.way = Math.max(this.way, ignored && i + 2 < ways.length ? i + 1 : i);
      return v;
    }
  }

  post(system, user, chars, way) {
    return this.request("/chat/completions", {
      model: this.cfg.model,
      temperature: this.cfg.temperature ?? 0.2,
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
      ...way,
      // Un modelo chico a veces se queda repitiendo y ocupa el servidor varios minutos.
      // Solo sin razonamiento: si razona, no se sabe cuánto necesita.
      ...(WAYS.off.includes(way) && way !== WAYS.off.at(-1) && { max_tokens: 200 + chars * 4 }),
    });
  }

  /** `chars`: largo del texto por traducir. */
  async chat(system, user, chars) {
    const v = await this.complete(system, user, chars);
    const content = v.choices?.[0]?.message?.content;
    if (typeof content !== "string") throw new Fail("errBadReply");
    const reply = stripThinking(content);
    // Pasa si gasta todo el límite razonando: no puede darse por traducido.
    if (!reply) throw new Fail("errEmpty", this.name);
    return reply;
  }

  async translateBatch(texts, src, dst) {
    const system = textPrompt(src, dst);
    const list = texts.map((t, i) => `${i + 1}. ${oneLine(t)}\n`).join("");
    const reply = await this.chat(system, list, list.length);
    const all = parseNumbered(reply, texts.length);
    if (all) return all;
    if (texts.length === 1) return [reply];
    // El modelo no respetó el formato: de a uno.
    const out = [];
    for (const t of texts) {
      const r = await this.chat(system, `1. ${oneLine(t)}`, t.length);
      out.push(parseNumbered(r, 1)?.[0] ?? r);
    }
    return out;
  }

  /** Con un modelo con visión: recortes de lo que el OCR no leyó bien (ver cropSheet). */
  async translateCrops(jpegBase64, segs, src, dst, context = []) {
    const list = segs.map((s, i) => `${i + 1}. [y=${Math.round(s.y)}%] ${s.text ? oneLine(s.text) : "(not read)"}\n`).join("");
    // De lo que no se leyó no se sabe el largo: se deja lugar para un globo grande.
    const chars = list.length + 120 * segs.filter((s) => !s.text).length;
    const reply = await this.chat(cropsPrompt(src, dst, context), [
      { type: "image_url", image_url: { url: `data:image/jpeg;base64,${jpegBase64}` } },
      { type: "text", text: list },
    ], chars);
    const all = parseNumbered(reply, segs.length);
    if (all) return all;
    if (segs.length === 1 && reply && !reply.includes("\n")) return [reply.replace(/^N\.\s*/, "")];
    throw new Fail("errBadReply");
  }

  async ping() {
    const v = await this.request("/models");
    const m = (v.data || []).find((x) => x.id === this.cfg.model);
    if (!m) {
      const ids = (v.data || []).map((x) => x.id).join(", ");
      throw new Fail("errNoModel", this.cfg.model, ids || "—");
    }
    // llama-swap informa status.value = unloaded | loading | loaded
    const st = m.status?.value;
    return st === "loading" || st === "unloaded" ? "cold" : "ready";
  }
}
