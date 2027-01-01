// Motor de traducción de Firefox (Bergamot). Va en un worker porque bloquea
// mientras traduce. Es un script clásico: el motor se carga con importScripts.

importScripts("../vendor/bergamot/bergamot-translator.js");

const ALIGNMENT = { model: 256, lex: 64, vocab: 64, srcvocab: 64, trgvocab: 64 };
// Las mismas opciones que usa Firefox.
const CONFIG = Object.entries({
  "beam-size": 1, normalize: "1.0", "word-penalty": 0, "max-length-break": 128, "mini-batch-words": 1024,
  workspace: 128, "max-length-factor": "2.0", "skip-cost": true, "cpu-threads": 0, quiet: true,
  "quiet-translation": true, "gemm-precision": "int8shiftAlphaAll", alignment: "soft",
}).map(([k, v]) => `${k}: ${v}\n`).join("");

const started = (async () => {
  const wasm = await fetch("../vendor/bergamot/bergamot-translator.wasm");
  const wasmBinary = await wasm.arrayBuffer();
  const engine = await new Promise((resolve, reject) => {
    const e = loadBergamot({
      INITIAL_MEMORY: 41_943_040,
      wasmBinary,
      print() {},
      onAbort: () => reject(new Error("el motor de traducción no pudo iniciar")),
      // En el próximo turno: recién entonces `e` está asignado.
      onRuntimeInitialized: () => Promise.resolve().then(() => resolve(e)),
    });
  });
  return { engine, service: new engine.BlockingService({ cacheSize: 0 }), models: new Map() };
})();

function load({ engine, models }, { direction, files }) {
  const mem = {};
  for (const [type, data] of Object.entries(files)) {
    mem[type] = new engine.AlignedMemory(data.length, ALIGNMENT[type]);
    mem[type].getByteArrayView().set(data);
  }
  const vocabs = new engine.AlignedMemoryList();
  for (const v of mem.vocab ? [mem.vocab] : [mem.srcvocab, mem.trgvocab]) vocabs.push_back(v);
  const [src, dst] = direction.split("-");
  models.set(direction, new engine.TranslationModel(src, dst, CONFIG, mem.model, mem.lex, vocabs, null));
}

function translate({ engine, service, models }, { route, texts }) {
  const messages = new engine.VectorString();
  const options = new engine.VectorResponseOptions();
  for (const t of texts) {
    messages.push_back(t);
    // Sin las alineaciones, encadenar dos modelos rompe el motor.
    options.push_back({ qualityScores: false, alignment: true, html: false });
  }
  const steps = route.map((d) => models.get(d));
  const out = steps.length === 1
    ? service.translate(steps[0], messages, options)
    : service.translateViaPivoting(steps[0], steps[1], messages, options);
  try {
    return texts.map((_, i) => out.get(i).getTranslatedText().trim());
  } finally {
    for (const o of [out, messages, options]) o.delete();
  }
}

onmessage = async ({ data }) => {
  try {
    const state = await started;
    postMessage({ id: data.id, result: data.files ? load(state, data) : translate(state, data) });
  } catch (e) {
    postMessage({ id: data.id, error: e.message || String(e) });
  }
};
