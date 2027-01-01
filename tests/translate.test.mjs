import assert from "node:assert/strict";
import { test } from "node:test";
import { clampRect, edgeWidth } from "../extension/engine/image.js";
import { Priorities, Slots } from "../extension/engine/slots.js";
import { Host } from "../extension/engine/host.js";
import { LANGS } from "../extension/ocr/languages.js";
import { BuiltIn } from "../extension/translate/builtin.js";
import { canTranslate, ChromeTranslator, NeedsDownload } from "../extension/translate/chrome.js";
import { FirefoxTranslator, routeOf } from "../extension/translate/firefox.js";
import { Cached } from "../extension/translate/index.js";
import { NetworkError, OpenAiTranslator, parseNumbered, stripThinking } from "../extension/translate/openai.js";

test("lee la lista numerada del modelo", () => {
  assert.deepEqual(parseNumbered("1. Hola\n2) ¿Cómo estás?\n[3] Adiós", 3), ["Hola", "¿Cómo estás?", "Adiós"]);
  assert.equal(parseNumbered("1. Hola", 2), null);
  assert.equal(stripThinking("<think>mmm</think>\n1. Hola"), "1. Hola");
});

test("la memoria evita repetir pedidos y se puede olvidar", async () => {
  const asked = [];
  const c = new Cached({ translateBatch: async (t) => (asked.push(t), t.map((x) => x.toUpperCase())) });
  assert.deepEqual(await c.translateBatch(["a", "b", "a"], "en", "es"), ["A", "B", "A"]);
  assert.deepEqual(await c.translateBatch(["b", "c"], "en", "es"), ["B", "C"]);
  c.forget(["a"], "en", "es");
  await c.translateBatch(["a"], "en", "es");
  assert.deepEqual(asked, [["a", "b"], ["c"], ["a"]]);
});

test("la visión se pausa si el modelo falla, no si el servidor está apagado", async () => {
  let now = 0;
  let error = new NetworkError("apagado");
  const c = new Cached({ vision: true, translateCrops: async () => { throw error; } }, () => now);
  const fail = () => assert.rejects(c.translateCrops("", [], "en", "es"));
  for (let i = 0; i < 5; i++) await fail();
  assert.equal(c.vision, true);
  error = new Error("no acepta imágenes");
  for (let i = 0; i < 3; i++) await fail();
  assert.equal(c.vision, false);
  now = 61_000;
  assert.equal(c.vision, true);
});

test("servidor apagado y formato no respetado", async () => {
  const t = new OpenAiTranslator({ baseUrl: "http://x/v1/", model: "m" });
  const real = globalThis.fetch;
  try {
    globalThis.fetch = async () => { throw new TypeError("failed"); };
    await assert.rejects(t.translateBatch(["a"], "en", "es"), NetworkError);
    const urls = [];
    globalThis.fetch = async (u, o) => {
      urls.push(u);
      const n = JSON.parse(o.body).messages[1].content.trim().split("\n").length;
      return Response.json({ choices: [{ message: { content: n > 1 ? "no sé" : "1. bien" } }] });
    };
    assert.deepEqual(await t.translateBatch(["a", "b"], "en", "es"), ["bien", "bien"]);
    assert.equal(urls[0], "http://x/v1/chat/completions");
  } finally {
    globalThis.fetch = real;
  }
});

test("sin razonamiento, la respuesta tiene un largo máximo", async () => {
  const real = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (_, o) => (sent.push(JSON.parse(o.body)), Response.json({ choices: [{ message: { content: "1. hola" } }] }));
  try {
    for (const thinking of ["off", "auto"]) await new OpenAiTranslator({ baseUrl: "http://x/v1", model: "m", thinking }).translateBatch(["hi"], "en", "es");
  } finally {
    globalThis.fetch = real;
  }
  assert.ok(sent[0].max_tokens > 200 && sent[0].max_tokens < 300);
  assert.equal("max_tokens" in sent[1], false);
});

test("modelo propio: apaga el razonamiento como lo entienda el servidor, y lo recuerda", async () => {
  const real = globalThis.fetch;
  const way = (b) => b.reasoning_effort || (b.chat_template_kwargs ? "kwargs" : "nada");
  const reply = (message) => Response.json({ choices: [{ message }] });
  const ok = { content: "1. hola" };
  const run = async (thinking, server) => {
    const asked = [];
    globalThis.fetch = async (_, { body }) => {
      const w = way(JSON.parse(body));
      asked.push(w);
      return server(w);
    };
    const t = new OpenAiTranslator({ baseUrl: "http://x/v1", model: "m", thinking });
    const out = [];
    for (const text of ["hi", "hey", "bye"]) out.push((await t.translateBatch([text], "en", "es").catch((e) => [e.key]))[0]);
    return [asked.join(" "), out.join(" "), t.reasoned];
  };
  const reject = (status) => new Response("no", { status });
  try {
    assert.deepEqual(await run("off", () => reply(ok)), ["none none none", "hola hola hola", false]);
    assert.deepEqual(await run(undefined, () => reply(ok)), ["none none none", "hola hola hola", false]);
    assert.deepEqual(await run("off", (w) => (w === "none" ? reject(400) : reply(ok))), ["none kwargs kwargs kwargs", "hola hola hola", false]);
    assert.deepEqual(await run("off", (w) => (w === "nada" ? reply(ok) : reject(500))), ["none kwargs nada nada nada", "hola hola hola", false]);
    // No lo rechaza, pero razona igual: la próxima vez se pide de la otra forma.
    assert.deepEqual(await run("off", (w) => reply(w === "none" ? { ...ok, reasoning_content: "mmm" } : ok)), ["none kwargs kwargs", "hola hola hola", false]);
    // Gastó el límite razonando: se vuelve a pedir en el momento.
    assert.deepEqual(await run("off", (w) => reply(w === "nada" ? { ...ok, reasoning_content: "mmm" } : { content: "", reasoning_content: "mmm" })), ["none kwargs nada nada nada", "hola hola hola", true]);
    assert.deepEqual(await run("low", (w) => (w === "low" ? reject(422) : reply(ok))), ["low nada nada nada", "hola hola hola", false]);
    assert.deepEqual(await run("auto", () => reply(ok)), ["nada nada nada", "hola hola hola", false]);
    // Una clave mala no es un ajuste rechazado: no se insiste.
    assert.deepEqual(await run("off", () => reject(401)), ["none none none", "errStatus errStatus errStatus", false]);
  } finally {
    globalThis.fetch = real;
  }
});

test("modelo propio: una respuesta vacía es un error, no una traducción", async () => {
  const real = globalThis.fetch;
  try {
    for (const content of ["", "<think>pienso y pienso</think>"]) {
      globalThis.fetch = async () => Response.json({ choices: [{ message: { content } }] });
      const t = new OpenAiTranslator({ baseUrl: "http://x/v1", model: "m", thinking: "off" });
      for (const texts of [["hi"], ["hi", "bye"]]) await assert.rejects(t.translateBatch(texts, "en", "es"), { key: "errEmpty" });
    }
  } finally {
    globalThis.fetch = real;
  }
});

test("traductor de Chrome: avisa qué par falta descargar y reintenta", async () => {
  let ready = false;
  const api = {
    availability: async () => (ready ? "available" : "downloadable"),
    create: async () => {
      if (!ready) throw Object.assign(new Error("gesto"), { name: "NotAllowedError" });
      return { translate: async (t) => `es:${t}` };
    },
  };
  const t = new ChromeTranslator(api);
  await assert.rejects(t.translateBatch(["a"], "ja", "es"), (e) => e instanceof NeedsDownload && e.pair.join() === "ja,es");
  ready = true;
  assert.deepEqual(await t.translateBatch(["a"], "ja", "es"), ["es:a"]);
});

test("sin configurar nada: el de Chrome si tiene el par y, si no, el incluido", async () => {
  const firefox = { translateBatch: async (texts) => texts.map((x) => `fx:${x}`) };
  const chrome = (state) => ({ availability: async (p) => state(p), create: async () => ({ translate: async (x) => `cr:${x}` }) });
  const run = (api) => new BuiltIn({ api, firefox }).translateBatch(["a"], "ja", "es");
  assert.deepEqual(await run(chrome(() => "available")), ["cr:a"]);
  assert.deepEqual(await run(undefined), ["fx:a"]); // Brave
  assert.deepEqual(await run(chrome(() => "unavailable")), ["fx:a"]); // Opera
  assert.deepEqual(await run(chrome((p) => (p.sourceLanguage === "ja" ? "unavailable" : "available"))), ["fx:a"]);
  assert.equal(await new BuiltIn({ api: undefined, firefox }).nameKey(), "wIncluded");
  assert.equal(await canTranslate(chrome(() => "downloadable")), true);
});

test("traductor incluido: pasa por el inglés y reinicia el motor al cambiar de idiomas", async () => {
  assert.deepEqual(routeOf("ja", "es"), ["ja-en", "en-es"]);
  assert.deepEqual(routeOf("en", "es"), ["en-es"]);
  assert.equal(routeOf("xx", "es"), null);
  for (const a of Object.keys(LANGS)) for (const b of Object.keys(LANGS)) if (a !== b) assert.ok(routeOf(a, b), `${a} → ${b}`);
  const workers = [];
  const spawn = () => {
    const w = { loaded: [], terminate: () => (w.dead = true), postMessage: (m) => queueMicrotask(() => {
      if (m.files) w.loaded.push(m.direction);
      w.onmessage({ data: { id: m.id, result: m.texts?.map((x) => `${m.route.join("+")}:${x}`) } });
    }) };
    workers.push(w);
    return w;
  };
  let downloads = 0;
  const t = new FirefoxTranslator({ spawn, getFiles: async () => (downloads++, { model: new Uint8Array(1) }) });
  const both = await Promise.all([t.translateBatch(["a"], "ja", "es"), t.translateBatch(["b"], "ja", "es")]);
  assert.deepEqual(both, [["ja-en+en-es:a"], ["ja-en+en-es:b"]]);
  assert.equal(downloads, 2); // dos pedidos a la vez no cargan el modelo dos veces
  await t.translateBatch(["c"], "ko", "es");
  assert.equal(workers.length, 1);
  await t.translateBatch(["d"], "zh", "es");
  assert.equal(workers.length, 2);
  assert.ok(workers[0].dead);
  assert.deepEqual(workers[1].loaded, ["zh-en", "en-es"]);
  await assert.rejects(t.translateBatch(["e"], "xx", "es"), { key: "errNoPair" });
  workers[1].postMessage = (m) => queueMicrotask(() => workers[1].onmessage({ data: { id: m.id, error: "memoria" } }));
  await assert.rejects(t.translateBatch(["f"], "zh", "es"), /memoria/);
  assert.deepEqual(await t.translateBatch(["f"], "zh", "es"), ["zh-en+en-es:f"]); // se levanta otro
});

test("traductor de Chrome: si la sesión se daña, abre otra", async () => {
  let opened = 0;
  const api = {
    availability: async () => "available",
    create: async () => {
      const n = ++opened;
      return { translate: async (t) => { if (n === 1) throw new Error("Other generic failures occurred."); return `es:${t}`; } };
    },
  };
  const t = new ChromeTranslator(api);
  assert.deepEqual(await t.translateBatch(["a", "b"], "en", "es"), ["es:a", "es:b"]);
  assert.equal(opened, 2);
});

test("turnos: primero lo que está en pantalla", async () => {
  const prio = new Priorities();
  const s = new Slots(1, prio);
  const order = [];
  for (const [id, p] of [[1, 5], [2, 9], [3, 7]]) prio.set(id, p);
  const jobs = [1, 2, 3].map((id) => s.run(id, async () => order.push(id)));
  prio.set(2, 0);
  await Promise.all(jobs);
  assert.deepEqual(order, [1, 2, 3]);
  await assert.rejects(s.run(4, () => { throw new Error("x"); }));
  assert.equal(s.free, 1);
});

test("recortes: quedan dentro de la imagen", () => {
  assert.deepEqual(clampRect({ x: -5, y: 90, w: 500, h: 50 }, 100, 100), { x: 0, y: 90, w: 100, h: 10 });
});

test("nitidez: el borde de la letra se ensancha al desenfocar", () => {
  const stripes = (ramp) => {
    const [w, h] = [80, 20];
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) data.fill(255 * Math.min(1, Math.max(0, (Math.abs((i % w % 40) - 20) - 8) / ramp + 0.5)), i * 4, i * 4 + 3);
    return edgeWidth(data, w, h);
  };
  assert.ok(stripes(1) < 2.5);
  assert.ok(stripes(8) > 6);
  assert.equal(edgeWidth(new Uint8ClampedArray(400), 10, 10), Infinity);
});

test("visión: la imagen va solo por los globos dudosos", async () => {
  const realCanvas = globalThis.OffscreenCanvas;
  globalThis.OffscreenCanvas = class {
    getContext() { return { scale() {}, fillRect() {}, fillText() {}, drawImage() {} }; }
    async convertToBlob() { return new Blob(["jpeg"]); }
  };
  const box = { x: 0, y: 0, w: 50, h: 20 };
  const blocks = [{ text: "claro", ...box }, { text: "dvdoso", doubt: true, ...box }, { text: "", doubt: true, ...box }];
  const run = async ({ vision = true, page = { lang: "en", sure: true }, crops, list = blocks }) => {
    const [calls, got] = [[], []];
    const inner = {
      vision, imageMaxPx: 1000,
      translateBatch: async (t) => (calls.push(["texto", ...t]), t.map((x) => `T:${x}`)),
      translateCrops: crops || (async (_, segs, src, _dst, context) => (calls.push(["imagen", src, context.join(), ...segs.map((s) => s.text)]), segs.map((s) => `V:${s.text}`))),
    };
    const host = new Host({ send: (m) => (got[m.start] = m.texts?.[0] ?? m.kind), build: () => inner });
    await host.translateBlocks({ id: 1 }, {}, { width: 100, height: 100 }, list, page, "es", vision);
    return [calls, got];
  };
  try {
    assert.deepEqual(await run({}), [[["texto", "claro"], ["imagen", "en", "claro", "dvdoso", ""]], ["T:claro", "V:dvdoso", "V:"]]);
    assert.deepEqual(await run({ list: blocks.slice(0, 1) }), [[["texto", "claro"]], ["T:claro"]], "todo bien leído: sin imagen");
    assert.deepEqual((await run({ vision: false, list: blocks.slice(0, 2) }))[0], [["texto", "claro", "dvdoso"]]);
    assert.equal((await run({ page: { lang: "en", sure: false } }))[0][1][1], "auto");
    assert.deepEqual(await run({ page: { lang: "es", sure: true } }), [[], ["-", "-", "-"]]);
    // Si falla la visión, lo leído se traduce igual y lo no leído queda como estaba.
    assert.deepEqual((await run({ crops: async () => { throw new Error("sin visión"); } }))[1], ["T:claro", "T:dvdoso", "-"]);
  } finally {
    globalThis.OffscreenCanvas = realCanvas;
  }
});

test("textos: detecta el origen y no traduce lo que ya está en el idioma", async () => {
  const sent = [];
  const host = new Host({
    detect: async () => [{ language: "es", percentage: 95 }], send: (m) => sent.push(m),
    build: () => ({ translateBatch: async (t, src, dst) => t.map((x) => `${src}>${dst}:${x}`) }),
  });
  await host.handle({ id: 1, type: "texts", texts: ["hola"], src: "auto", dst: "es", cfg: {} });
  await host.handle({ id: 2, type: "texts", texts: ["hola"], src: "auto", dst: "en", cfg: {} });
  assert.deepEqual(sent.map((m) => m.texts), [["hola"], ["es>en:hola"]]);
  await host.handle({ id: 3, type: "otra", cfg: {} });
  assert.equal(sent[2].kind, "error");
});

test("idioma del texto: con pocas letras no se cree un idioma raro", async () => {
  const host = (...l) => new Host({ detect: async () => l.map(([language, percentage]) => ({ language, percentage })) });
  assert.equal(await host(["gd", 90]).sourceOf(["TOP", "UP"], "ko"), "ko");
  assert.equal(await host(["gd", 60], ["ko", 30]).sourceOf(["UP 판타지"], "ko"), "ko");
  assert.equal(await host(["sv", 99]).sourceOf(["hej ".repeat(50)], "en"), "sv");
  assert.equal(await host(["sv", 90]).sourceOf(["Hej"], "sv-SE"), "sv");
  assert.equal(await host(["en", 90]).sourceOf(["Hello"], "ko"), "en");
  assert.equal(await host(["und", 0]).sourceOf(["??"], undefined), "en");
});
