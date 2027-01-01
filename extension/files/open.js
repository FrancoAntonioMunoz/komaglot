// Páginas de los archivos que abre el usuario: PDF, CBZ o imágenes sueltas.

import { Fail } from "../fail.js";
import { byName, zipImages } from "./zip.js";

/** Ancho al que se dibuja una página de PDF: alcanza para leer letras chicas. */
const PDF_WIDTH = 1600;
const MAX_PIXELS = 50e6;

async function kindOf(file) {
  const head = new TextDecoder("latin1").decode(await file.slice(0, 1024).arrayBuffer());
  if (head.startsWith("PK\x03\x04")) return "zip";
  return head.includes("%PDF-") ? "pdf" : "image";
}

let pdfjs = null;
async function openPdf(file) {
  pdfjs ||= await import("../vendor/pdfjs/pdf.min.mjs");
  const dir = new URL("../vendor/pdfjs/", import.meta.url).href;
  pdfjs.GlobalWorkerOptions.workerSrc = `${dir}pdf.worker.min.mjs`;
  const doc = await pdfjs.getDocument({
    data: await file.arrayBuffer(), cMapUrl: `${dir}cmaps/`, cMapPacked: true, wasmUrl: `${dir}wasm/`,
  }).promise;
  return Array.from({ length: doc.numPages }, (_, i) => ({ read: () => drawPage(doc, i + 1) }));
}

async function drawPage(doc, n) {
  const page = await doc.getPage(n);
  const { width, height } = page.getViewport({ scale: 1 });
  const scale = Math.min(PDF_WIDTH / width, Math.sqrt(MAX_PIXELS / (width * height)));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  // "print" no depende de que la pestaña esté a la vista.
  await page.render({ canvas, viewport, intent: "print", background: "#fff" }).promise;
  page.cleanup();
  const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.95));
  canvas.width = canvas.height = 0;
  return { blob, pt: [width, height] };
}

/** `files` → [{read(): Promise<{blob, pt?}>}]. Abre todos antes de empezar. */
export async function openFiles(files) {
  const pages = [];
  for (const file of [...files].sort(byName)) {
    try {
      const kind = await kindOf(file);
      if (kind === "pdf") pages.push(...await openPdf(file));
      else if (kind === "zip") pages.push(...(await zipImages(file)).map((e) => ({ read: async () => ({ blob: await e.read() }) })));
      else {
        (await createImageBitmap(file)).close();
        pages.push({ read: async () => ({ blob: file }) });
      }
    } catch (e) {
      console.warn("[Komaglot] archivo:", e);
      if (e.name === "PasswordException") throw new Fail("fPassword", file.name);
      throw new Fail("fBad", file.name);
    }
  }
  if (!pages.length) throw new Fail("fNoPages");
  return pages;
}
