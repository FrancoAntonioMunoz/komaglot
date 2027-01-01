import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { LANGS } from "../extension/ocr/languages.js";

const root = new URL("../extension/", import.meta.url);
const read = (f) => readFile(new URL(f, root), "utf8");
const locales = Object.fromEntries(await Promise.all(
  (await readdir(new URL("_locales/", root))).map(async (l) => [l, JSON.parse(await read(`_locales/${l}/messages.json`))]),
));
const args = (s) => (s.match(/\$\d/g) || []).sort().join();

test("la interfaz está en todos los idiomas a los que se traduce, sin huecos", () => {
  assert.deepEqual(Object.keys(locales).map((l) => l.split("_")[0]).sort(), Object.keys(LANGS).sort());
  for (const [l, m] of Object.entries(locales)) {
    assert.deepEqual(Object.keys(m).sort(), Object.keys(locales.en).sort(), l);
    for (const [k, { message }] of Object.entries(m)) {
      assert.ok(message.trim(), `${l}: ${k} vacío`);
      assert.equal(args(message), args(locales.en[k].message), `${l}: ${k}`);
      assert.ok(!/[<>&]/.test(message), `${l}: ${k} tiene HTML`);
    }
    assert.ok(m.extDescription.message.length <= 132, `${l}: la tienda acepta 132 caracteres`);
  }
});

test("todo texto que se usa existe, y no sobra ninguno", async () => {
  const files = (await readdir(root, { recursive: true })).map((f) => f.replaceAll("\\", "/"))
    .filter((f) => /\.(js|html|json)$/.test(f) && !/^(vendor|_locales)\//.test(f));
  const code = (await Promise.all(files.map(read))).join("\n");
  const keys = Object.keys(locales.en);
  const used = [...code.matchAll(/data-i18n(?:-title)?="(\w+)"|\b(?:t|msg|Fail|super|NetworkError)\("(\w+)"|__MSG_(\w+)__/g)]
    .map((m) => m[1] || m[2] || m[3]);
  for (const k of used) assert.ok(keys.includes(k), `falta ${k}`);
  for (const k of keys) assert.ok(new RegExp(`["_]${k}["_]`).test(code), `sobra ${k}`);
});
