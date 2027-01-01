import assert from "node:assert/strict";
import { test } from "node:test";
import { buildBlocks, growInBubble, joinLines, readingOrder, splitAcross, unreadBubbles } from "../extension/ocr/blocks.js";
import { mergeWindows, windows } from "../extension/ocr/detector.js";
import { PageReader } from "../extension/ocr/page.js";
import { PLAUSIBLE, choosePack, nameLanguage, packFor, plausibility } from "../extension/ocr/languages.js";
import { boxesFromMap, decodeCtc } from "../extension/ocr/lines.js";
import { dropFurigana, fixTwins, inkProfiles, inkRuns, letterCuts, mainColumns, restoreKana, stackColumns } from "../extension/ocr/vertical.js";

const box = (x, y, w, h, extra) => ({ x, y, w, h, score: 0.95, ...extra });
const line = (text, x, y, w, h) => box(x, y, w, h, { text });

test("las ventanas cubren toda la imagen y se solapan", () => {
  assert.equal(windows(1000, 1500).length, 1);
  const ws = windows(800, 10000);
  assert.equal(ws[0].y, 0);
  assert.equal(ws.at(-1).y + ws.at(-1).h, 10000);
  for (let i = 1; i < ws.length; i++) assert.ok(ws[i].y < ws[i - 1].y + ws[i - 1].h);
});

test("lo cortado por una ventana o repetido queda una sola vez", () => {
  const a = { win: { y: 0, h: 100 }, dets: [box(0, 70, 50, 30), box(0, 40, 50, 20)] };
  const b = { win: { y: 40, h: 100 }, dets: [box(0, 30, 50, 40), box(0, 0, 50, 20), box(0, 60, 9, 9)] };
  assert.deepEqual(mergeWindows([a, b], 140).map((d) => d.y).sort((x, y) => x - y), [40, 70, 100]);
});

test("mapa de probabilidad a cajas", () => {
  const [w, h] = [40, 20];
  const m = new Float32Array(w * h);
  for (let y = 8; y < 12; y++) for (let x = 5; x < 25; x++) m[y * w + x] = 0.9;
  m[0] = 0.9; // punto suelto
  const [b, ...rest] = boxesFromMap(m, w, h);
  assert.equal(rest.length, 0);
  assert.ok(b.x < 5 && b.x + b.w > 25 && b.y < 8 && b.y + b.h > 12);
});

test("CTC junta repetidos y respeta las letras dobles", () => {
  const seq = [1, 1, 0, 2, 2, 0, 2];
  const data = seq.flatMap((c) => [0, 1, 2].map((i) => (i === c ? 1 : 0)));
  assert.deepEqual(decodeCtc(data, seq.length, 3, ["a", "l"]), { text: "all", score: 1 });
});

test("orden de lectura horizontal y vertical", () => {
  const t = (ls) => ls.map((l) => l.text).join("");
  assert.equal(t(readingOrder([line("c", 0, 40, 50, 20), line("b", 60, 2, 50, 20), line("a", 0, 0, 50, 20)])), "abc");
  assert.equal(t(readingOrder([line("c", 0, 0, 20, 90), line("a", 60, 0, 20, 90), line("b", 30, 5, 20, 90)], true)), "abc");
});

test("unir líneas: guion de corte y sin espacios en japonés", () => {
  assert.equal(joinLines(["demon-", "stration"]), "demonstration");
  assert.equal(joinLines(["Fan-", "Tas"]), "Fan- Tas");
  assert.equal(joinLines(["魔女を", "忘れる"], false), "魔女を忘れる");
});

test("una línea que cruza dos globos vecinos se parte", () => {
  const regions = [box(0, 0, 100, 60), box(110, 0, 100, 60)];
  const got = splitAcross([box(5, 20, 200, 18), box(5, 40, 80, 15)], regions);
  assert.deepEqual(got.map((l) => [l.x, l.w]), [[5, 100], [105, 100], [5, 80]]);
});

test("bloques: texto vertical, letras del dibujo y líneas sueltas", () => {
  const dets = [box(0, 0, 100, 100, { kind: "text_bubble" }), box(0, 200, 100, 30, { kind: "text_free" })];
  const got = buildBlocks(dets, [
    line("ない", 10, 5, 20, 90), line("許さ", 40, 5, 20, 90),
    { ...line("clCPaap", 0, 205, 90, 20), score: 0.7 },
    line("fuera", 300, 300, 80, 20),
  ], { spaces: false });
  assert.deepEqual(got.map((b) => [b.text, b.vertical]), [["許さない", true], ["fuera", false]]);
});

test("se tapa todo el texto del globo, también el furigana descartado", () => {
  const dets = [box(0, 0, 200, 200, { kind: "text_bubble" })];
  const main = line("学校", 50, 50, 40, 100);
  const [b] = buildBlocks(dets, [main], { spaces: false, found: [main, box(92, 50, 15, 60)] });
  assert.deepEqual(b.cover, { x: 50, y: 50, w: 57, h: 100 });
});

test("la traducción crece dentro del globo sin asomarse por las esquinas", () => {
  const bubble = box(0, 0, 200, 200);
  const d = box(80, 40, 40, 120);
  const g = growInBubble(d, [bubble], true);
  assert.ok(g.w > 100 && g.y === d.y && g.h === d.h);
  for (const [x, y] of [[g.x, g.y], [g.x + g.w, g.y + g.h]]) assert.ok(Math.hypot((x - 100) / 100, (y - 100) / 100) <= 1);
  assert.deepEqual(growInBubble(d, [], true), { x: 80, y: 40, w: 40, h: 120 });
});

test("furigana: cajas chicas pegadas y columnas mezcladas", () => {
  const main = box(50, 0, 40, 180);
  assert.deepEqual(dropFurigana([main, box(92, 10, 16, 60), box(0, 0, 38, 150)]).length, 2);
  assert.equal(dropFurigana([box(20, 0, 60, 18), box(0, 20, 120, 36)]).length, 2); // diálogo chico sobre grande
  assert.deepEqual(inkRuns([0, 2, 3, 0, 0, 1]), [[1, 3], [5, 6]]);
  assert.deepEqual(mainColumns([[0, 36], [40, 54]], 180), [[0, 36]]);
  assert.deepEqual(mainColumns([[0, 36], [44, 80]], 180), [[0, 36], [44, 80]]);
  assert.equal(mainColumns([[0, 14], [20, 36]], 40), null); // い: una sola letra
});

test("tinta por columnas y filas, también en claro sobre oscuro", () => {
  for (const [bg, fg] of [[255, 0], [0, 255]]) {
    const px = new Uint8Array(5 * 4 * 4).fill(bg);
    for (const [x, y] of [[1, 0], [1, 2], [3, 2]]) px.fill(fg, (y * 5 + x) * 4, (y * 5 + x) * 4 + 4);
    const { cols, rows } = inkProfiles(px, 5, 4);
    assert.deepEqual([[...cols], [...rows]], [[0, 2, 0, 1, 0], [1, 0, 2, 0]]);
  }
});

test("elige el paquete por alfabeto y no descarga de más", async () => {
  const reads = { latin: "189880 ! , ,", cjk: "工卫口上", ko: "참가자 여러분", cyrillic: "x" };
  const score = { latin: 0.9, cjk: 0.5, ko: 0.88, cyrillic: 0.5 };
  const asked = [];
  const read = async (p) => (asked.push(p), [{ text: reads[p], score: score[p] }]);
  assert.equal((await choosePack(read)).pack, "ko");
  assert.deepEqual(asked, ["latin", "cjk", "ko"]);
  asked.length = 0;
  assert.equal((await choosePack(read, "ko-KR")).pack, "ko");
  assert.deepEqual(asked, ["ko"]);
  assert.equal(plausibility("latin", []), 0);
  // Página coreana con la dirección del sitio; y un lector coreano que solo ve inglés.
  const r = (...texts) => texts.map((text) => ({ text, score: 0.9 }));
  assert.ok(plausibility("ko", r("이제 됐어?", "WWW.PEPPERCARROT.COM", "2014년 5월")) >= PLAUSIBLE);
  assert.ok(plausibility("ko", r("Welcome to the contest", "이")) < 0.1);
  // Con imágenes sin globos no se baja otro lector.
  const tried = [];
  await choosePack(async (p) => (tried.push(p), r("//")), "ko", (p) => p === "latin");
  assert.deepEqual(tried, ["ko", "latin"]);
});

test("idioma dentro del alfabeto", async () => {
  const cld = (language) => async () => [{ language, percentage: 90 }];
  assert.equal(await nameLanguage("latin", "poción", cld("es")), "es");
  assert.equal(await nameLanguage("latin", "??", cld("mt"), "pt-BR"), "pt");
  assert.equal(await nameLanguage("cjk", "魔女を忘れる"), "ja");
  assert.equal(await nameLanguage("cjk", "比赛开始"), "zh");
  assert.equal(await nameLanguage("cjk", "絶対!", null, "ja"), "ja"); // un globo corto sin kana
  assert.equal(await nameLanguage("cjk", "比赛开始".repeat(6), null, "ja"), "zh");
  assert.equal(packFor("zh-TW"), "cjk");
});

test("idioma elegido que no es el de la página: se usa el de la página", async () => {
  const line = { x: 10, y: 10, w: 200, h: 20 };
  const reader = (texts) => ({ read: async () => ({ text: texts, score: 0.95 }) });
  const readers = { cjk: reader("//"), latin: reader("0-/"), ko: reader("지금 대체 뭐하시는 겁니까"), cyrillic: reader("/") };
  const page = new PageReader({
    detector: { detect: async () => [{ kind: "text_bubble", x: 0, y: 0, w: 300, h: 60 }] },
    finder: { find: async () => [line] }, getReader: async (p) => readers[p],
  });
  const img = { width: 300, height: 100 };
  const got = await page.read(img, { lang: "ja" });
  assert.equal(got.lang, "ko");
  assert.equal(got.blocks.length, 1);
  assert.equal((await page.read(img, { lang: "ko" })).lang, "ko");
});

test("texto vertical: recupera el kana chico que se pierde al girar", () => {
  assert.equal(restoreKana("思たのに", "思つたのに"), "思ったのに");
  assert.equal(restoreKana("イメジがリアルに", "イメージがリアルに"), "イメージがリアルに");
  assert.equal(restoreKana("あれもとこう", "あれもつとこう"), "あれもっとこう");
  assert.equal(restoreKana("登場す人物", "登場する人物"), "登場する人物");
  // Lecturas que no se parecen, o con otra letra en medio: no se toca.
  assert.equal(restoreKana("お前だけは", "查嬰任は"), "お前だけは");
  assert.equal(restoreKana("現れた「何か」だ", "現れち何かだ"), "現れた「何か」だ");
  assert.equal(restoreKana("魔女だ", "魔。女だ"), "魔女だ");
});

test("texto vertical: corta en letras y junta letras apiladas", () => {
  const rows = Array.from({ length: 120 }, (_, y) => (y % 30 < 4 || y % 30 > 26 ? 0 : 10));
  const cuts = letterCuts(rows, 30);
  assert.equal(cuts.length, 5);
  assert.ok(cuts.every((c, i) => Math.abs(c - i * 30) <= 4), cuts.join());
  const sq = (x, y) => ({ x, y, w: 40, h: 40 });
  const cols = stackColumns([sq(100, 0), sq(0, 0), sq(102, 45), sq(1, 50), sq(99, 90)]);
  assert.deepEqual(cols.map((c) => [c.x, c.w, c.h]).sort((a, b) => a[0] - b[0]), [[0, 41, 90], [99, 43, 130]]);
  const row = [{ x: 0, y: 0, w: 200, h: 30 }, sq(300, 0)];
  assert.equal(stackColumns(row).length, 2);
});

test("kanji que son gemelos de una letra katakana", () => {
  assert.equal(fixTwins("クロ工の祈りに"), "クロエの祈りに");
  assert.equal(fixTwins("ク口工が"), "クロエが");
  assert.equal(fixTwins("イメ一ジ"), "イメージ");
  for (const ok of ["人工の入口", "カード二枚", "ビル工事", "夕方の力", "比赛开始一"]) assert.equal(fixTwins(ok), ok);
});

test("globos dudosos y sin leer", () => {
  const at = (kind, x, y, w, h) => ({ kind, x, y, w, h });
  const line = (y, text, score) => ({ x: 10, y, w: 80, h: 20, text, score });
  const dets = [at("text_bubble", 0, 0, 100, 60), at("text_bubble", 0, 100, 100, 60), at("text_bubble", 0, 200, 100, 60), at("text_bubble", 0, 300, 100, 60)];
  const lines = [line(10, "todo bien", 0.99), line(32, "...", 0.7), line(110, "casi vien", 0.97), line(132, "x#k", 0.4), line(220, "@", 0.3)];
  const blocks = buildBlocks(dets, lines, {});
  assert.deepEqual(blocks.map((b) => [b.text, b.doubt]), [["todo bien ...", false], ["casi vien", true]]);
  const unread = unreadBubbles(dets, blocks, lines);
  assert.deepEqual(unread.map((b) => [b.cover.y, b.text, b.doubt]), [[220, "", true], [300, "", true]]);
});
