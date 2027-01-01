// Lee las imágenes de un CBZ (un ZIP) de a una, sin descomprimirlo entero.

const IMAGE = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;
const TYPES = { jpg: "jpeg" };
/** Una página más grande que esto no es un cómic: evita archivos tramposos. */
const MAX_PAGE = 200e6;

export const byName = (a, b) => a.name.localeCompare(b.name, "en", { numeric: true });

const view = async (blob, from, to) => new DataView(await blob.slice(from, to).arrayBuffer());

/** → [{name, read(): Promise<Blob>}], en orden de lectura. */
export async function zipImages(file) {
  const tailAt = Math.max(0, file.size - 65557);
  const tail = await view(file, tailAt, file.size);
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("zip sin índice");
  const count = tail.getUint16(end + 10, true);
  const dirAt = tail.getUint32(end + 16, true);
  const dir = await view(file, dirAt, dirAt + tail.getUint32(end + 12, true));
  const out = [];
  for (let i = 0, p = 0; i < count; i++) {
    if (dir.getUint32(p, true) !== 0x02014b50) throw new Error("índice del zip dañado");
    const nameLen = dir.getUint16(p + 28, true);
    const name = new TextDecoder().decode(new Uint8Array(dir.buffer, p + 46, nameLen));
    const entry = {
      name, encrypted: dir.getUint16(p + 8, true) & 1, method: dir.getUint16(p + 10, true),
      packed: dir.getUint32(p + 20, true), size: dir.getUint32(p + 24, true), at: dir.getUint32(p + 42, true),
    };
    if (IMAGE.test(name) && !/(^|\/)(__MACOSX\/|\.)/.test(name)) out.push({ name, read: () => readEntry(file, entry) });
    p += 46 + nameLen + dir.getUint16(p + 30, true) + dir.getUint16(p + 32, true);
  }
  return out.sort(byName);
}

async function readEntry(file, e) {
  if (e.encrypted || ![0, 8].includes(e.method) || e.size > MAX_PAGE) throw new Error(`no se puede leer ${e.name}`);
  const head = await view(file, e.at, e.at + 30);
  const from = e.at + 30 + head.getUint16(26, true) + head.getUint16(28, true);
  const ext = e.name.split(".").pop().toLowerCase();
  const type = `image/${TYPES[ext] || ext}`;
  const raw = file.slice(from, from + e.packed, type);
  if (e.method === 0) return raw;
  // El tamaño declarado puede mentir: se corta al pasarse.
  let got = 0;
  const limit = new TransformStream({
    transform(chunk, c) {
      got += chunk.byteLength;
      if (got > MAX_PAGE) c.error(new Error(`${e.name} es demasiado grande`));
      else c.enqueue(chunk);
    },
  });
  const data = raw.stream().pipeThrough(new DecompressionStream("deflate-raw")).pipeThrough(limit);
  return new Blob([await new Response(data).arrayBuffer()], { type });
}
