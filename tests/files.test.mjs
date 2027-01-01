import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateRawSync } from "node:zlib";
import { fit, wrap } from "../extension/files/draw.js";
import { buildPdf } from "../extension/files/pdf.js";
import { zipImages } from "../extension/files/zip.js";

const measure = (size) => (s) => [...s].length * size;

test("pdf: cada objeto está donde dice el índice y el JPEG va intacto", async () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0, 200, 255, 0xff, 0xd9]);
  const pages = [{ blob: new Blob([jpeg]), w: 800, h: 1200 }, { blob: new Blob([jpeg]), w: 800, h: 60000, pt: [400, 30000] }];
  const s = Buffer.from(await buildPdf(pages).arrayBuffer()).toString("latin1");
  const at = +s.match(/startxref\n(\d+)/)[1];
  assert.ok(s.startsWith("xref\n0 9\n", at));
  const rows = s.slice(at).match(/^\d{10} \d{5} n $/gm);
  assert.equal(rows.length, 8);
  rows.forEach((r, i) => assert.ok(s.startsWith(`${i + 1} 0 obj\n`, +r.slice(0, 10)), `objeto ${i + 1}`));
  assert.equal(s.split(Buffer.from(jpeg).toString("latin1")).length, 3);
  assert.match(s, /MediaBox \[0 0 400\.00 600\.00\]/);
  assert.match(s, /MediaBox \[0 0 192\.00 14400\.00\]/, "respeta el lado máximo");
});

function zip(entries) {
  const local = [], central = [];
  let at = 0;
  for (const [name, data, method = 8, flags = 0] of entries) {
    const n = Buffer.from(name), body = method ? deflateRawSync(data) : Buffer.from(data);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50); c.writeUInt16LE(flags, 8); c.writeUInt16LE(method, 10);
    c.writeUInt32LE(body.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    local.push(h, n, body); central.push(c, n);
    at += 30 + n.length + body.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return new Blob([...local, dir, end]);
}

test("cbz: solo las imágenes, en orden de lectura", async () => {
  const pages = await zipImages(zip([
    ["cap/10.jpg", "diez"], ["cap/2.png", "dos", 0], ["cap/1.JPG", "uno"],
    ["info.xml", "x"], ["__MACOSX/cap/1.jpg", "x"], ["cap/.oculta.jpg", "x"],
  ]));
  assert.deepEqual(pages.map((p) => p.name), ["cap/1.JPG", "cap/2.png", "cap/10.jpg"]);
  const blobs = await Promise.all(pages.map((p) => p.read()));
  assert.deepEqual(await Promise.all(blobs.map((b) => b.text())), ["uno", "dos", "diez"]);
  assert.deepEqual(blobs.map((b) => b.type), ["image/jpeg", "image/png", "image/jpeg"]);
});

test("cbz: cifrado o dañado da error, no páginas vacías", async () => {
  const [p] = await zipImages(zip([["1.jpg", "x", 0, 1]]));
  await assert.rejects(p.read());
  await assert.rejects(zipImages(new Blob(["PK\x03\x04 cortado"])));
});

test("texto: corta entre palabras, y en japonés sin empezar con un cierre", () => {
  assert.deepEqual(wrap("hola  que tal", 7, measure(1)), { lines: ["hola", "que tal"], broken: false });
  assert.deepEqual(wrap("魔女だよ。ほら", 4, measure(1)).lines, ["魔女だ", "よ。ほら"]);
  const long = wrap("extraordinario", 5, measure(1));
  assert.ok(long.broken);
  assert.equal(long.lines.join(""), "extraordinario");
});

test("texto: achica la letra hasta que entra y nunca pierde palabras", () => {
  const big = fit("uno dos", { w: 100, h: 100 }, 20, 8, measure);
  assert.equal(big.size, 20);
  const text = "una frase bastante larga para un globo";
  const small = fit(text, { w: 90, h: 60 }, 20, 8, measure);
  assert.ok(small.size < 20);
  assert.ok(small.lines.length * small.size * 1.15 <= 60);
  assert.equal(small.lines.join(" "), text);
});
