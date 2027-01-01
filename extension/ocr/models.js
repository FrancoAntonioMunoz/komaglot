// Modelos: se descargan una vez, fijados a una versión y verificados, y quedan
// guardados en el navegador. Los comunes sirven para todos los idiomas; cada
// paquete agrega un lector.

import { Fail } from "../fail.js";

const CACHE = "traductor-modelos-v1";
const HF = "https://huggingface.co";

export const MODELS = {
  detector: {
    url: `${HF}/ogkalu/comic-text-and-bubble-detector/resolve/16e8a622f91fabc6b5b65c96d32d1183f8843546/detector-v4-s_int8.onnx`,
    sha256: "5fe9e4f576e49d4e7e8b0e029d6d3cdc252abd4694113e1cae120e62c931ea79", bytes: 11120765,
  },
  finder: {
    url: `${HF}/monkt/paddleocr-onnx/resolve/7b02d0a30a07ba2b92ad1ff5a8941ae2c633de65/detection/v3/det.onnx`,
    sha256: "ee40e80071ba3a320d4efda75f3e22047a7d049e9bf7bcaaf9daea23fc21b935", bytes: 2429873,
  },
  latin: {
    url: `${HF}/PaddlePaddle/latin_PP-OCRv5_mobile_rec_onnx/resolve/89d3a50e2c27e2e7cceeab0e944c25c807d5db4f/inference.onnx`,
    sha256: "7888113072263cb471b93f66dd5e2ad70548dc526fa1ace760d0d973dd121498", bytes: 8042023,
  },
  cjk: {
    url: `${HF}/PaddlePaddle/PP-OCRv5_mobile_rec_onnx/resolve/ed152b8b495f84de93cda5709d768548a9127622/inference.onnx`,
    sha256: "da72dc72ca4dc220df0dfde68c1dedc31c58d3e76a25871122e5056227d50092", bytes: 16534782,
  },
  ko: {
    url: `${HF}/PaddlePaddle/korean_PP-OCRv5_mobile_rec_onnx/resolve/5c6f574b8e2230adf4287b33e736d71b9fabd28e/inference.onnx`,
    sha256: "92f0b7785e64fc9090106a241cf4c1eb97472824558272751b88a2a4476d3a08", bytes: 13418787,
  },
  cyrillic: {
    url: `${HF}/PaddlePaddle/eslav_PP-OCRv5_mobile_rec_onnx/resolve/9a32171fc5718746875e1a261818884517975013/inference.onnx`,
    sha256: "b3018ef2b09a0250b6e0c8e871c927098363e5fd4df890cc68e8358eb0aaf1bd", bytes: 7887627,
  },
};

async function sha256(buf) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function isStored({ url }) {
  return !!(await (await caches.open(CACHE)).match(url));
}
export const isDownloaded = (name) => isStored(MODELS[name]);
export const modelBytes = (name, onProgress) => fetchModel(MODELS[name], onProgress);

async function gunzip(buf) {
  return new Uint8Array(await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
}

/**
 * Bytes de un modelo {url, sha256, bytes, gzip}. Con gzip se guarda comprimido y
 * `sha256` es el del contenido. `onProgress(recibidos, total)` solo se llama si
 * hay que descargarlo.
 */
export async function fetchModel(m, onProgress) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(m.url);
  const open = async (buf) => (m.gzip ? gunzip(buf) : buf);
  if (hit) return open(new Uint8Array(await hit.arrayBuffer()));

  const r = await fetch(m.url, { credentials: "omit" }).catch((e) => {
    throw new Fail("errModelGet", e.message);
  });
  if (!r.ok) throw new Fail("errModelGet", `HTTP ${r.status}`);
  const buf = new Uint8Array(m.bytes);
  let got = 0;
  for (const reader = r.body.getReader(); ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    if (got + value.length > m.bytes) throw new Fail("errModelBad");
    buf.set(value, got);
    got += value.length;
    onProgress?.(got, m.bytes);
  }
  const data = got === m.bytes ? await open(buf).catch(() => null) : null;
  if (!data || (await sha256(data)) !== m.sha256) throw new Fail("errModelBad");
  await cache.put(m.url, new Response(buf));
  return data;
}
