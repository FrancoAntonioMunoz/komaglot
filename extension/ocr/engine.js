// Arma el lector de páginas con ONNX Runtime Web y los modelos descargados.

import { Detector } from "./detector.js";
import { LineFinder, LineReader } from "./lines.js";
import { modelBytes } from "./models.js";
import { PageReader } from "./page.js";

/** `onProgress(modelo, recibidos, total)`: avance de las descargas. */
export async function createEngine({ ort, detect, onProgress }) {
  const options = { executionProviders: ["wasm"], logSeverityLevel: 3 };
  const bytes = (name) => modelBytes(name, (got, total) => onProgress?.(name, got, total));
  const readers = new Map(); // paquete → promesa del lector
  const loadReader = async (pack) => {
    const [model, dict] = await Promise.all([
      bytes(pack),
      fetch(new URL(`./dicts/${pack}.txt`, import.meta.url)).then((r) => r.text()),
    ]);
    return LineReader.load(ort, model, dict, options);
  };
  const getReader = (pack) => {
    if (!readers.has(pack)) {
      const p = loadReader(pack);
      p.catch(() => readers.delete(pack)); // si falló la descarga, se puede reintentar
      readers.set(pack, p);
    }
    return readers.get(pack);
  };
  const [d, f] = await Promise.all([bytes("detector"), bytes("finder")]);
  const detector = await Detector.load(ort, d, options);
  const finder = await LineFinder.load(ort, f, options);
  return new PageReader({ detector, finder, getReader, hasReader: (pack) => readers.has(pack), detect });
}
