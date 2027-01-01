// Descarga a extension/vendor el código de terceros, fijado y verificado. No va
// en el repositorio. Uso: node scripts/vendor.mjs
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const VENDOR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "extension", "vendor");

/** `integrity`: "algoritmo-resumen en base64", como en npm. */
async function download(url, integrity) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  const data = Buffer.from(await r.arrayBuffer());
  const algorithm = integrity.split("-")[0];
  const got = `${algorithm}-${createHash(algorithm).update(data).digest("base64")}`;
  if (got !== integrity) throw new Error(`${url} no es el archivo esperado (${got})`);
  return data;
}

/** `folders`: carpetas que se copian enteras. */
async function npm(name, version, integrity, dir, files, folders = []) {
  const tgz = await download(`https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`, integrity);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "komaglot-vendor-"));
  const out = path.join(VENDOR, dir);
  try {
    fs.writeFileSync(path.join(tmp, "p.tgz"), tgz);
    execFileSync("tar", ["-xzf", "p.tgz", ...[...Object.keys(files), ...folders].map((f) => `package/${f}`)], { cwd: tmp, stdio: "inherit" });
    fs.mkdirSync(out, { recursive: true });
    for (const [from, to] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(out, to)), { recursive: true });
      fs.copyFileSync(path.join(tmp, "package", from), path.join(out, to));
    }
    for (const f of folders) fs.cpSync(path.join(tmp, "package", f), path.join(out, f), { recursive: true });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(`${name} ${version}`);
}

/** Motor de traducción de Firefox (MPL 2.0). */
async function bergamot() {
  const out = path.join(VENDOR, "bergamot");
  const files = {
    "bergamot-translator.js": [
      "https://raw.githubusercontent.com/mozilla-firefox/firefox/48d55cf7ec80093903e2ef7f58b61a84a22ef716/toolkit/components/translations/bergamot-translator/bergamot-translator.js",
      "sha256-+v8e9ihbDSbwF4d3b9SSmd+3Vuy5aIqpkMJQ5meXtH0=",
    ],
    "bergamot-translator.wasm": [
      "https://firefox-settings-attachments.cdn.mozilla.net/main-workspace/translations-wasm/05082c31-aee8-4249-9e01-c1865afd7520.wasm",
      "sha256-o6idmtCk7Y8nvz5ANwGyP1cJgW9jdkOFA/L6WwGCwtw=",
    ],
  };
  const data = await Promise.all(Object.values(files).map(([url, integrity]) => download(url, integrity)));
  fs.mkdirSync(out, { recursive: true });
  Object.keys(files).forEach((f, i) => fs.writeFileSync(path.join(out, f), data[i]));
  console.log("bergamot-translator 0.6.0");
}

await Promise.all([
  npm("onnxruntime-web", "1.31.1", "sha512-5GeH+bWQ+HxM10z7erGlsWqryrwMbSvm/1tkIsKTT48g0fI19VXVVC435t4t7VsPdSQeS7NmuZPXrQ73k82URw==", "ort", {
    "dist/ort.wasm.min.mjs": "ort.wasm.min.mjs",
    "dist/ort-wasm-simd-threaded.mjs": "ort-wasm-simd-threaded.mjs",
    "dist/ort-wasm-simd-threaded.wasm": "ort-wasm-simd-threaded.wasm",
  }),
  // La versión "legacy" funciona desde el Chrome mínimo del manifiesto.
  npm("pdfjs-dist", "6.5.438", "sha512-vg8Pw1x+AFKy4AMDvhuWl5cOYV8d698UoEANoFFhc79hqXDnZQqnOXoxw3HG907WHOg1JYOvLhP756boddFxpA==", "pdfjs", {
    "legacy/build/pdf.min.mjs": "pdf.min.mjs",
    "legacy/build/pdf.worker.min.mjs": "pdf.worker.min.mjs",
    "LICENSE": "LICENSE",
    "wasm/openjpeg.wasm": "wasm/openjpeg.wasm",
    "wasm/jbig2.wasm": "wasm/jbig2.wasm",
    "wasm/qcms_bg.wasm": "wasm/qcms_bg.wasm",
    "wasm/LICENSE_JBIG2": "wasm/LICENSE_JBIG2",
    "wasm/LICENSE_OPENJPEG": "wasm/LICENSE_OPENJPEG",
    "wasm/LICENSE_QCMS": "wasm/LICENSE_QCMS",
    "wasm/LICENSE_PDFJS_JBIG2": "wasm/LICENSE_PDFJS_JBIG2",
    "wasm/LICENSE_PDFJS_OPENJPEG": "wasm/LICENSE_PDFJS_OPENJPEG",
    "wasm/LICENSE_PDFJS_QCMS": "wasm/LICENSE_PDFJS_QCMS",
  }, ["cmaps"]),
  bergamot(),
]);
