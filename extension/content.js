// Traduce la página mientras se lee: el texto y las imágenes que están por
// entrar en pantalla (hasta ~2 pantallas más abajo) se piden por adelantado.
(() => {
  if (window.__komaglot) return;
  window.__komaglot = true;

  const MIN_IMG = { w: 160, h: 120 };       // imágenes más chicas no se traducen
  const AHEAD = "50% 0px 200% 0px";         // margen de anticipación (arriba / abajo)
  // Lotes chicos: un modelo en casa es lento, y así el primer texto llega en pocos segundos.
  const TEXT_BATCH = { items: 10, chars: 900 };
  const MAX_TEXT_INFLIGHT = 3;
  const MAX_IMG_INFLIGHT = 3;
  const SKIP = "script,style,noscript,textarea,input,select,option,code,pre,svg,math," +
    "[contenteditable=''],[contenteditable='true'],[translate='no'],.notranslate,.trd-overlay";

  // Textos de la interfaz. Se guardan los ya usados porque chrome.i18n deja de
  // responder si la extensión se actualiza con la página abierta.
  const texts = new Map();
  function msg(key, ...args) {
    if (!texts.has(key)) {
      try { texts.set(key, chrome.i18n.getMessage(key, ["$1", "$2", "$3"])); } catch { return ""; }
    }
    return texts.get(key).replace(/\$([1-3])/g, (_, n) => args[n - 1] ?? "");
  }
  ["errLost", "cRetry", "cPillFailed", "cPillRetry", "cLastError"].forEach((k) => msg(k));

  let enabled = false;
  let settings = { imgSrc: "auto", dst: "es", autoSites: [], shots: true };

  // ── Conexión con el service worker ────────────────────────────────────────
  let port = null;
  let nextRid = 1;
  const handlers = new Map();
  const downloads = new Map();              // modelo → % descargado
  const pageHint = () => ({ hint: document.documentElement.lang || undefined, site: location.hostname });

  function connect() {
    if (port) return port;
    port = chrome.runtime.connect({ name: "komaglot" });
    port.onMessage.addListener((m) => {
      if (m.kind === "download") {
        // Primera vez con un idioma: se está bajando su lector.
        downloads.set(m.model, m.pct);
        if (m.pct >= 100) downloads.delete(m.model);
        progress();
        return;
      }
      if (m.key === "errNeedsPair") missingPair = true;
      const h = handlers.get(m.rid);
      if (!h) return;
      if (m.kind === "result" || m.kind === "error" || m.kind === "done") handlers.delete(m.rid);
      h(m);
    });
    port.onDisconnect.addListener(() => {
      port = null;
      for (const [rid, h] of handlers) h({ rid, kind: "error", error: msg("errLost") });
      handlers.clear();
    });
    return port;
  }

  function request(msg, onMsg) {
    const rid = nextRid++;
    handlers.set(rid, onMsg);
    try {
      connect().postMessage({ ...pageHint(), ...msg, rid });
    } catch (e) {
      handlers.delete(rid);
      onMsg({ rid, kind: "error", error: String(e) });
    }
    return rid;
  }

  // Prioridad en el servidor: 0 = en pantalla; luego pantallas de distancia
  // (lo de abajo antes que lo de arriba, que ya se leyó).
  function prioOf(el) {
    const r = el.getBoundingClientRect();
    const h = innerHeight || 800;
    if (r.bottom > 0 && r.top < h) return 0;
    if (r.top >= h) return 1 + (r.top - h) / h;
    return 3 + -r.bottom / h;
  }

  const activeReqs = new Map();  // rid → elemento al que pertenece (imágenes en curso)
  const sentPrio = new Map();
  function sendPrios() {
    const items = [];
    for (const [rid, el] of activeReqs) {
      if (!el.isConnected) { activeReqs.delete(rid); continue; }
      const p = Math.round(prioOf(el) * 4) / 4;
      if (sentPrio.get(rid) !== p) {
        sentPrio.set(rid, p);
        items.push([rid, p]);
      }
    }
    if (items.length && port) port.postMessage({ type: "prio", items });
  }
  function trackReq(rid, el) {
    activeReqs.set(rid, el);
    sentPrio.set(rid, Math.round(prioOf(el) * 4) / 4);
  }
  function untrackReq(rid) {
    activeReqs.delete(rid);
    sentPrio.delete(rid);
  }

  // ── Texto de la página ───────────────────────────────────────────────────
  const textState = new Map();        // nodo de texto → {orig, tr, shown}
  const elementNodes = new Map();     // elemento → [nodos de texto sin pedir]
  let textQueue = [];
  let textInflight = 0;
  let textInflightNodes = 0;
  let textGen = 0;
  let textFailed = [];                // nodos cuyo lote falló (se reintentan desde la píldora)
  const waiting = new Map();          // elemento → nodos suyos en vuelo

  // Marca visual en el elemento mientras su texto está en camino.
  // Solo en elementos chicos: si el texto cuelga de un contenedor grande (en
  // algunos lectores, el que envuelve toda la página), la animación haría
  // parpadear todo lo que tiene adentro.
  function smallTextElement(el) {
    const r = el.getBoundingClientRect();
    return r.height <= 160 && r.width * r.height <= 900 * 160 && !el.querySelector("img, picture, video, canvas, iframe");
  }

  function markWait(node, on) {
    const el = node.parentElement;
    if (!el) return;
    const n = (waiting.get(el) || 0) + (on ? 1 : -1);
    if (n > 0) {
      waiting.set(el, n);
      if (n === 1 && smallTextElement(el)) el.setAttribute("data-trd", "wait");
    } else {
      waiting.delete(el);
      if (el.getAttribute("data-trd") === "wait") el.removeAttribute("data-trd");
    }
  }

  const textObserver = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      textObserver.unobserve(e.target);
      const nodes = elementNodes.get(e.target) || [];
      elementNodes.delete(e.target);
      textQueue.push(...nodes.filter((n) => n.isConnected && !textState.has(n)));
    }
    pumpText();
    progress();
  }, { rootMargin: AHEAD });

  function wantsText(node) {
    const t = node.nodeValue;
    if (!t || t.trim().length < 2 || !/\p{L}/u.test(t)) return false;
    const el = node.parentElement;
    return el && !el.closest(SKIP);
  }

  function scanText(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (textState.has(n) || !wantsText(n)) continue;
      const el = n.parentElement;
      if (!elementNodes.has(el)) {
        elementNodes.set(el, []);
        textObserver.observe(el);
      }
      const list = elementNodes.get(el);
      if (!list.includes(n)) list.push(n);
    }
  }

  function pumpText() {
    while (enabled && textInflight < MAX_TEXT_INFLIGHT && textQueue.length) {
      // Primero lo que está más arriba en el documento.
      textQueue.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
      const batch = [];
      let chars = 0;
      while (textQueue.length && batch.length < TEXT_BATCH.items && chars < TEXT_BATCH.chars) {
        const n = textQueue.shift();
        if (!n.isConnected || textState.has(n)) continue;
        const orig = n.nodeValue;
        textState.set(n, { orig, tr: null, shown: "orig" });
        batch.push(n);
        markWait(n, true);
        chars += orig.length;
      }
      if (!batch.length) continue;
      textInflight++;
      textInflightNodes += batch.length;
      progress();
      const texts = batch.map((n) => textState.get(n).orig.trim());
      const textPrio = batch[0].parentElement ? prioOf(batch[0].parentElement) : 5;
      const gen = textGen;
      request({ type: "texts", texts, src: "auto", dst: settings.dst, prio: textPrio }, (m) => {
        textInflight--;
        // Si se apagó la traducción mientras tanto, el contador ya se reinició.
        if (gen === textGen) textInflightNodes -= batch.length;
        batch.forEach((n) => markWait(n, false));
        if (!enabled) return;
        if (m.kind === "result") {
          batch.forEach((n, i) => applyText(n, m.texts[i]));
          wave.textDone += batch.length;
          coldUntilFirst = false;
        } else if (m.kind === "error") {
          console.warn("[Komaglot] texto:", m.error);
          lastError = m.error;
          for (const n of batch) {
            textState.delete(n);
            if (n.isConnected) {
              textFailed.push(n);
              if (n.parentElement && smallTextElement(n.parentElement)) n.parentElement.setAttribute("data-trd", "fail");
            }
          }
        }
        pumpText();
        progress();
      });
    }
  }

  function retryFailedText() {
    for (const n of textFailed) {
      if (n.parentElement?.getAttribute("data-trd") === "fail") n.parentElement.removeAttribute("data-trd");
      if (n.isConnected && !textState.has(n)) textQueue.push(n);
    }
    textFailed = [];
    lastError = "";
    pumpText();
    progress();
  }

  function applyText(node, tr) {
    const st = textState.get(node);
    if (!st || !tr || node.nodeValue !== st.orig) return; // la página cambió el texto
    const [, lead, , trail] = st.orig.match(/^(\s*)([\s\S]*?)(\s*)$/);
    st.tr = lead + tr + trail;
    node.nodeValue = st.tr;
    st.shown = "tr";
  }

  function restoreText() {
    for (const [node, st] of textState) {
      if (st.shown === "tr" && node.nodeValue === st.tr) node.nodeValue = st.orig;
    }
    textState.clear();
    elementNodes.clear();
    textQueue = [];
    for (const el of document.querySelectorAll("[data-trd]")) el.removeAttribute("data-trd");
    waiting.clear();
    textFailed = [];
    textInflightNodes = 0;
    textGen++;
    textObserver.disconnect();
  }

  // Alt+clic sobre un texto traducido: alterna con el original.
  document.addEventListener("click", (e) => {
    if (!enabled || !e.altKey) return;
    const el = e.target.closest("*");
    if (!el) return;
    let changed = false;
    for (const n of el.childNodes) {
      const st = textState.get(n);
      if (!st || !st.tr) continue;
      st.shown = st.shown === "tr" ? "orig" : "tr";
      n.nodeValue = st.shown === "tr" ? st.tr : st.orig;
      changed = true;
    }
    if (changed) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);

  // ── Imágenes ─────────────────────────────────────────────────────────────
  const imgState = new Map();   // img → {src, overlay, blocks, w, h}
  let imgQueue = [];
  let imgInflight = 0;
  let imgGen = 0;              // cambia al apagar: lo pedido antes ya no cuenta

  // Imágenes a la espera de acercarse a la pantalla. No se usa IntersectionObserver:
  // en lectores que hacen scroll dentro de un contenedor solo detecta lo que ya se
  // ve, y así no se adelanta nada. Se mide la distancia a mano.
  const imgWaiting = new Set();
  const NEAR = { above: 0.5, below: 3 };   // pantallas de anticipación
  let nearTimer = 0;

  function isNear(el) {
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) return false; // oculto
    return r.bottom > -innerHeight * NEAR.above && r.top < innerHeight * (1 + NEAR.below);
  }

  function checkNear() {
    nearTimer = 0;
    if (enabled) sendPrios();
    if (enabled && canvases.size) checkCanvases();
    if (!enabled || !imgWaiting.size) return;
    let added = false;
    for (const img of imgWaiting) {
      if (!img.isConnected) { imgWaiting.delete(img); continue; }
      if (isNear(img)) {
        imgWaiting.delete(img);
        if (!imgQueue.includes(img)) imgQueue.push(img);
        added = true;
      }
    }
    if (added) {
      pumpImages();
      progress();
    }
  }
  function scheduleNear() {
    if (!nearTimer) nearTimer = setTimeout(checkNear, 150);
  }
  document.addEventListener("scroll", scheduleNear, { passive: true, capture: true });
  window.addEventListener("resize", scheduleNear);
  setInterval(scheduleNear, 1500);

  const imgResize = new ResizeObserver((entries) => {
    for (const e of entries) {
      const st = imgState.get(e.target);
      if (st?.overlay) layoutOverlay(e.target, st);
    }
  });

  function imgSrc(img) {
    if (isCanvas(img)) return canvasSeen.get(img) || "";
    return img.currentSrc || img.src || "";
  }

  function bigEnough(img) {
    return img.naturalWidth >= MIN_IMG.w && img.naturalHeight >= MIN_IMG.h &&
      img.clientWidth >= 100 && img.clientHeight >= 80;
  }

  function watchImage(img) {
    if (img.closest(".trd-overlay")) return;
    if (isCanvas(img)) {
      canvases.add(img);
      return scheduleNear();
    }
    const st = imgState.get(img);
    if (st && st.src === imgSrc(img)) return;
    if (st) dropImage(img); // cambió el src (lazy-load): empezar de nuevo
    if (!img.complete || !img.naturalWidth) {
      img.addEventListener("load", () => enabled && watchImage(img), { once: true });
      return;
    }
    if (!bigEnough(img)) return;
    imgState.set(img, { src: imgSrc(img), overlay: null, blocks: [] });
    imgWaiting.add(img);
    scheduleNear();
  }

  function dropImage(img) {
    const st = imgState.get(img);
    if (editor?.st === st) closeEditor(false);
    st?.overlay?.remove();
    imgState.delete(img);
    imgResize.unobserve(img);
  }

  // Botón ↻ de la imagen: borra lo hecho y la vuelve a leer y traducir completa,
  // sin usar las traducciones guardadas.
  function rereadImage(img) {
    const old = imgState.get(img);
    if (!old || old.busy || old.shot?.busy) return;
    const viaShot = !!old.shot;
    dropImage(img);
    shotImgs.delete(img);
    const st = { src: imgSrc(img), overlay: null, blocks: [], fresh: true };
    imgState.set(img, st);
    if (viaShot) {
      createOverlay(img, st);
      startShotMode(img, st);
    } else {
      imgQueue.unshift(img);
      pumpImages();
    }
    progress();
  }

  function scanImages(root) {
    if (root.tagName === "IMG" || isCanvas(root)) watchImage(root);
    root.querySelectorAll?.("img, canvas").forEach(watchImage);
  }

  // ── Lienzos ──────────────────────────────────────────────────────────────
  // Hay lectores que dibujan el cómic en <canvas>, cortado en trozos que se
  // llenan recién al acercarse, o que cambian de contenido al pasar la página.
  // Cada uno se lee cuando su contenido deja de cambiar.
  const canvases = new Set();
  const canvasSeen = new WeakMap();        // lienzo → huella de lo último que mostró
  const isCanvas = (el) => el.tagName === "CANVAS";
  const mediaSize = (el) => (isCanvas(el) ? [el.width, el.height] : [el.naturalWidth, el.naturalHeight]);
  const PROTECTED = "protegido";
  const PRINT = 32;
  let printCtx = null;

  /** Huella del dibujo; "" si está vacío (de un solo color). */
  function fingerprint(c) {
    if (c.width < MIN_IMG.w || c.height < MIN_IMG.h || c.clientWidth < 100 || c.clientHeight < 80) return "";
    printCtx ||= new OffscreenCanvas(PRINT, PRINT).getContext("2d", { willReadFrequently: true });
    printCtx.clearRect(0, 0, PRINT, PRINT);
    printCtx.imageSmoothingQuality = "high";
    let px;
    try {
      printCtx.drawImage(c, 0, 0, PRINT, PRINT);
      px = printCtx.getImageData(0, 0, PRINT, PRINT).data;
    } catch {
      printCtx = null; // quedó marcado: no sirve para los demás
      return PROTECTED;
    }
    let hash = 7, flat = true;
    for (let i = 0; i < px.length; i++) {
      hash = (Math.imul(hash, 31) + px[i]) | 0;
      if (Math.abs(px[i] - px[i % 4]) > 6) flat = false;
    }
    return flat ? "" : `lienzo:${hash}`;
  }

  function checkCanvases() {
    let again = false, added = false;
    for (const c of canvases) {
      if (!c.isConnected) { canvases.delete(c); continue; }
      if (!isNear(c)) continue;
      const print = fingerprint(c);
      const st = imgState.get(c);
      if (st && st.src === print) continue;
      if (canvasSeen.get(c) !== print) {
        canvasSeen.set(c, print);
        again ||= !!print;
        continue; // puede estar a medio dibujar: se espera a verlo igual dos veces
      }
      if (st) dropImage(c);
      if (!print) continue;
      const fresh = { src: print, overlay: null, blocks: [] };
      imgState.set(c, fresh);
      if (print === PROTECTED) {
        createOverlay(c, fresh);
        startShotMode(c, fresh);
      } else {
        imgQueue.push(c);
        added = true;
      }
    }
    if (again) setTimeout(scheduleNear, 200);
    if (added) {
      pumpImages();
      progress();
    }
  }

  /** Lienzos pegados justo arriba y justo abajo: un globo puede quedar cortado entre dos. */
  function neighbours(c) {
    const r = c.getBoundingClientRect();
    const out = {};
    for (const o of canvases) {
      if (o === c || !o.isConnected) continue;
      const q = o.getBoundingClientRect();
      if (Math.abs(q.left - r.left) > 2 || Math.abs(q.width - r.width) > 2) continue;
      if (Math.abs(q.bottom - r.top) < 3) out.above = o;
      if (Math.abs(q.top - r.bottom) < 3) out.below = o;
    }
    return out;
  }

  const CONTEXT = 300;                     // px de los vecinos que se leen junto con el lienzo

  async function canvasRequest(c, st, alone) {
    const { above, below } = alone ? {} : neighbours(c);
    const k = c.width / c.clientWidth;
    const strip = (o) => {
      const print = o ? fingerprint(o) : "";
      if (!print || print === PROTECTED) return null;
      const scale = c.width / o.width;     // de px del vecino a px de este
      const h = Math.min(Math.round(CONTEXT * k), Math.round(o.height * scale));
      return { o, h, src: h / scale };
    };
    const [a, b] = [strip(above), strip(below)];
    const pad = a?.h || 0;
    const sheet = new OffscreenCanvas(c.width, pad + c.height + (b?.h || 0));
    const ctx = sheet.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, sheet.width, sheet.height);
    if (a) ctx.drawImage(a.o, 0, a.o.height - a.src, a.o.width, a.src, 0, 0, c.width, a.h);
    ctx.drawImage(c, 0, pad);
    if (b) ctx.drawImage(b.o, 0, 0, b.o.width, b.src, 0, pad + c.height, c.width, b.h);
    // `cut`: por ese lado el vecino todavía no estaba dibujado.
    if (!alone) Object.assign(st, { pad, cut: { above: !!above && !a, below: !!below && !b } });
    const blob = await sheet.convertToBlob({ type: "image/jpeg", quality: 0.93 });
    return { data: toBase64(await blob.arrayBuffer()) };
  }

  /** Ubica en su lienzo lo leído; null si no es suyo o ya lo tiene el vecino. */
  function placeInCanvas(c, st, raw, near) {
    const b = { ...raw, y: raw.y - st.pad, parts: raw.parts?.map(([x, y, w, h]) => [x, y - st.pad, w, h]) };
    if (b.y + b.h <= 0 || b.y >= st.h) return null;
    const onPage = (el, s, k) => {
      const r = el.getBoundingClientRect();
      const f = r.width / s.w;
      return { x0: r.left + k.x * f, y0: r.top + k.y * f, x1: r.left + (k.x + k.w) * f, y1: r.top + (k.y + k.h) * f };
    };
    const mine = onPage(c, st, b);
    for (const [side, o] of Object.entries(near)) {
      const other = imgState.get(o);
      if (!other?.w) continue;
      for (const k of [...other.blocks]) {
        const q = onPage(o, other, k);
        const w = Math.min(mine.x1, q.x1) - Math.max(mine.x0, q.x0);
        const h = Math.min(mine.y1, q.y1) - Math.max(mine.y0, q.y0);
        const smaller = Math.min((mine.x1 - mine.x0) * (mine.y1 - mine.y0), (q.x1 - q.x0) * (q.y1 - q.y0));
        if (w <= 0 || h <= 0 || w * h < smaller * 0.3) continue;
        // El vecino lo leyó cortado, cuando este lienzo aún no estaba dibujado: vale este.
        const half = side === "above" ? other.cut?.below && k.y + k.h > other.h - 20 : other.cut?.above && k.y < 20;
        if (!half) return null;
        if (editor?.b === k) closeEditor(false);
        k.el?.remove();
        k.masks?.forEach((m) => m.remove());
        other.blocks.splice(other.blocks.indexOf(k), 1);
      }
    }
    return b;
  }

  function toBase64(buf) {
    const bytes = new Uint8Array(buf);
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }

  async function imageRequest(img, st, alone = false) {
    if (isCanvas(img)) return canvasRequest(img, st, alone);
    const src = imgSrc(img);
    if (src.startsWith("data:")) {
      const comma = src.indexOf(",");
      if (src.slice(0, comma).includes(";base64")) return { data: src.slice(comma + 1) };
    }
    if (src.startsWith("blob:")) {
      return { data: toBase64(await (await fetch(src)).arrayBuffer()) };
    }
    return { url: src };
  }

  function pumpImages() {
    // Primero la imagen más cercana a la parte de arriba de la pantalla.
    imgQueue.sort((a, b) => Math.abs(a.getBoundingClientRect().top) - Math.abs(b.getBoundingClientRect().top));
    while (enabled && imgInflight < MAX_IMG_INFLIGHT && imgQueue.length) {
      const img = imgQueue.shift();
      const st = imgState.get(img);
      if (!st || !img.isConnected || st.requested) continue;
      st.requested = true;
      st.busy = true;
      st.gen = imgGen;
      imgInflight++;
      createOverlay(img, st);
      progress();
      imageRequest(img, st)
        .then((payload) => {
          const rid = request({ type: "image", ...payload, src: settings.imgSrc, dst: settings.dst,
            fresh: !!st.fresh, prio: prioOf(img) }, (m) => {
            if (m.kind === "done" || m.kind === "error") untrackReq(rid);
            onImageMsg(img, st, m);
          });
          trackReq(rid, img);
        })
        .catch((e) => onImageMsg(img, st, { kind: "error", stage: "download", error: String(e) }));
    }
  }

  function onImageMsg(img, st, m) {
    if (imgState.get(img) !== st) { // se descartó mientras tanto
      if ((m.kind === "done" || m.kind === "error") && st.busy && st.gen === imgGen) {
        st.busy = false;
        imgInflight--;
        pumpImages();
        progress();
      }
      return;
    }
    if (m.kind === "ocr") {
      [st.w, st.h] = isCanvas(img) ? mediaSize(img) : [m.w, m.h];
      const near = isCanvas(img) ? neighbours(img) : null;
      // `order`: los bloques como los numera el motor.
      st.order = m.blocks.map((raw) => {
        const b = near ? placeInCanvas(img, st, raw, near) : raw;
        return b && { ...b, tr: null, state: "pending", el: null };
      });
      st.blocks = st.order.filter(Boolean);
      buildBlocks(img, st, st.blocks);
    } else if (m.kind === "tr") {
      m.texts.forEach((t, i) => setBlock(img, st, st.order[m.start + i], "tr", t));
      coldUntilFirst = false;
    } else if (m.kind === "tr_error") {
      console.warn("[Komaglot] imagen:", m.error);
      lastError = m.error;
      for (let i = m.start; i < m.start + m.count; i++) setBlock(img, st, st.order[i], "fail");
    }
    if (m.kind === "error" && !st.w) {
      // No se pudo descargar o decodificar: se lee desde una captura de pantalla.
      console.warn("[Komaglot] imagen, uso captura:", m.error);
      st.busy = false;
      imgInflight--;
      startShotMode(img, st);
      pumpImages();
      updateChip(st);
      progress();
      return;
    }
    if (m.kind === "done" || m.kind === "error") {
      if (m.kind === "error") {
        console.warn("[Komaglot] imagen:", m.error);
        lastError = m.error;
        st.error = true;
      }
      st.busy = false;
      imgInflight--;
      wave.imgDone++;
      pumpImages();
    }
    updateChip(st);
    progress();
  }

  // La capa se crea al empezar, para mostrar que la imagen se está leyendo.
  function createOverlay(img, st) {
    const overlay = document.createElement("div");
    overlay.className = "trd-overlay";
    const bar = document.createElement("div");
    bar.className = "trd-bar";
    const chip = document.createElement("span");
    chip.className = "trd-chip";
    const reread = document.createElement("button");
    reread.type = "button";
    reread.className = "trd-reread";
    reread.textContent = "↻";
    reread.title = msg("cReread");
    reread.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      rereadImage(img);
    });
    const zone = document.createElement("button");
    zone.type = "button";
    zone.className = "trd-reread";
    zone.textContent = "⬚";
    zone.title = msg("cZone");
    zone.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      startZone(img);
    });
    bar.append(chip, zone, reread);
    overlay.appendChild(bar);
    const anchor = img.parentElement?.tagName === "PICTURE" ? img.parentElement : img;
    anchor.after(overlay);
    st.overlay = overlay;
    st.chip = chip;
    updateChip(st);
    layoutOverlay(img, st);
    imgResize.observe(img);
  }

  // Etiqueta en la esquina de la imagen: leyendo → n/total → desaparece al terminar.
  function updateChip(st) {
    const chip = st.chip;
    if (!chip) return;
    const total = st.blocks.length;
    const done = st.blocks.filter((b) => b.state === "tr" || b.state === "orig").length;
    const failed = st.blocks.filter((b) => b.state === "fail").length;
    let text = "";
    let cls = "";
    if (st.error) { text = msg("cImgError"); cls = "err"; }
    else if (st.shot && st.shot.busy) text = msg("cShotBusy");
    else if (st.shot && !st.w) text = msg(settings.shots ? "cShotWait" : "cShotOff");
    else if (!st.w) text = msg("cReading");
    else if (done + failed < total) text = msg("cTranslating", done, total);
    else if (failed) { text = msg("cFailed", failed); cls = "err"; }
    chip.textContent = text;
    chip.className = `trd-chip ${cls}`;
    chip.hidden = !text;
  }

  function buildBlocks(img, st, list) {
    const overlay = st.overlay;
    for (const b of list) {
      const el = document.createElement("div");
      el.className = "trd-block trd-pending";
      el.style.left = `${(b.x / st.w) * 100}%`;
      el.style.top = `${(b.y / st.h) * 100}%`;
      el.style.width = `${(b.w / st.w) * 100}%`;
      el.style.height = `${(b.h / st.h) * 100}%`;
      el.style.setProperty("--trd-bg", `rgb(${b.bg.join(",")})`);
      el.style.setProperty("--trd-fg", `rgb(${b.fg.join(",")})`);
      // La tapa es el rectángulo que encierra todas las líneas originales (con su
      // margen), así no se asoman letras del original entre la traducción. Va en
      // una capa por debajo de TODAS las traducciones: la tapa de un globo nunca
      // borra el texto traducido de un globo vecino.
      if (b.parts?.length) {
        el.classList.add("trd-masked");
        st.maskLayer ||= overlay.insertBefore(Object.assign(document.createElement("div"), { className: "trd-masks" }), overlay.firstChild);
        const x0 = Math.min(...b.parts.map((p) => p[0])), y0 = Math.min(...b.parts.map((p) => p[1]));
        const x1 = Math.max(...b.parts.map((p) => p[0] + p[2])), y1 = Math.max(...b.parts.map((p) => p[1] + p[3]));
        b.masks = [[x0, y0, x1 - x0, y1 - y0]].map(([x, y, w, h]) => {
          const m = document.createElement("div");
          Object.assign(m.style, {
            left: `${(x / st.w) * 100}%`, top: `${(y / st.h) * 100}%`,
            width: `${(w / st.w) * 100}%`, height: `${(h / st.h) * 100}%`,
          });
          m.style.setProperty("--trd-bg", `rgb(${b.bg.join(",")})`);
          st.maskLayer.appendChild(m);
          return m;
        });
      }
      const text = document.createElement("span");
      text.className = "trd-text";
      const redo = document.createElement("button");
      redo.className = "trd-redo";
      redo.type = "button";
      redo.textContent = "↻";
      redo.title = msg("cRedo");
      el.append(text, redo);
      el.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.target === redo) openEditor(img, st, b);
        else onBlockClick(img, st, b);
      });
      b.el = el;
      b.textEl = text;
      overlay.appendChild(el);
      setBlock(img, st, b, b.state);
    }
    layoutOverlay(img, st);
  }

  function onBlockClick(img, st, b) {
    if (b.state === "tr") setBlock(img, st, b, "orig");
    else if (b.state === "orig") setBlock(img, st, b, "tr", b.tr);
    else if (b.state === "fail") retranslate(img, st, b, b.text);
  }

  // Vuelve a traducir solo esta frase, sin usar la caché (y con el texto
  // corregido si el OCR la leyó mal).
  function retranslate(img, st, b, text) {
    b.text = text;
    setBlock(img, st, b, "pending");
    updateChip(st);
    progress();
    request({ type: "texts", texts: [text], src: settings.imgSrc, dst: settings.dst, fresh: true }, (m) => {
      if (m.kind === "result" && m.texts[0]) setBlock(img, st, b, "tr", m.texts[0]);
      else {
        if (m.error) lastError = m.error;
        setBlock(img, st, b, "fail");
      }
      updateChip(st);
      progress();
    });
  }

  // Cuadro para revisar el texto leído y mandarlo a traducir de nuevo.
  // Mientras está abierto, el bloque muestra el original de la imagen; el
  // cuadro se puede arrastrar desde su barra para no tapar lo que se lee.
  let editor = null;   // {box, img, st, b, prev}

  function closeEditor(submitted) {
    if (!editor) return;
    const { box, img, st, b, prev } = editor;
    editor = null;
    box.remove();
    if (!submitted && b.state === "orig" && prev === "tr") setBlock(img, st, b, "tr", b.tr);
  }

  function openEditor(img, st, b) {
    closeEditor(false);
    const box = document.createElement("div");
    box.className = "trd-editor";
    box.innerHTML = `<div class="trd-ed-head"><span class="trd-ed-grip">⠿</span>
      ${msg("cEdTitle")}<span class="trd-ed-hint">${msg("cEdDrag")}</span></div>
      <textarea spellcheck="false"></textarea>
      <div class="trd-ed-row"><button type="button" data-a="cancel">${msg("cCancel")}</button>
      <button type="button" data-a="ok" class="trd-ed-ok">${msg("cAgain")}</button></div>`;
    const ta = box.querySelector("textarea");
    ta.value = b.text;
    const prev = b.state;
    if (prev === "tr") setBlock(img, st, b, "orig");   // dejar ver el original
    b.el.classList.add("trd-editing");

    const submit = () => {
      const t = ta.value.trim();
      closeEditor(true);
      b.el.classList.remove("trd-editing");
      if (t) retranslate(img, st, b, t);
    };
    box.addEventListener("click", (e) => {
      e.stopPropagation();
      const a = e.target.dataset?.a;
      if (a === "ok") submit();
      else if (a === "cancel") {
        closeEditor(false);
        b.el.classList.remove("trd-editing");
      }
    });
    ta.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); }
      else if (e.key === "Escape") {
        closeEditor(false);
        b.el.classList.remove("trd-editing");
      }
    });

    // Arrastrar desde la barra superior.
    const head = box.querySelector(".trd-ed-head");
    head.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const sx = e.clientX, sy = e.clientY, l = box.offsetLeft, t = box.offsetTop;
      box.style.bottom = "auto";
      box.style.left = `${l}px`;
      box.style.top = `${t}px`;
      head.setPointerCapture(e.pointerId);
      const move = (ev) => {
        box.style.left = `${l + ev.clientX - sx}px`;
        box.style.top = `${t + ev.clientY - sy}px`;
      };
      const up = () => {
        head.removeEventListener("pointermove", move);
        head.removeEventListener("pointerup", up);
      };
      head.addEventListener("pointermove", move);
      head.addEventListener("pointerup", up);
    });

    // Debajo del bloque (o encima si no hay espacio en la imagen), sin taparlo.
    const top = b.y + b.h, below = (top / st.h) < 0.8;
    box.style.left = `${Math.min((b.x / st.w) * 100, 60)}%`;
    if (below) box.style.top = `calc(${(top / st.h) * 100}% + 8px)`;
    else box.style.bottom = `calc(${(1 - b.y / st.h) * 100}% + 8px)`;
    st.overlay.appendChild(box);
    editor = { box, img, st, b, prev };
    ta.focus();
    ta.select();
  }
  document.addEventListener("pointerdown", (e) => {
    if (editor && !editor.box.contains(e.target) && !editor.b.el.contains(e.target)) {
      editor.b.el.classList.remove("trd-editing");
      closeEditor(false);
    }
  }, true);

  const BLOCK_TITLES = {
    pending: msg("cPending"),
    tr: msg("cTipTr"),
    orig: msg("cTipOrig"),
    fail: msg("cTipFail"),
  };

  function setBlock(img, st, b, state, tr) {
    if (!b?.el) return;
    // "-": el modelo dice que no es texto real (logo, ruido): se deja el original.
    if (state === "tr" && typeof tr === "string" && tr.trim() === "-") {
      tr = b.text;
      state = "orig";
    }
    if (tr !== undefined) b.tr = tr;
    b.state = state;
    b.el.className = `trd-block trd-${state}${b.masks ? " trd-masked" : ""}`;
    b.masks?.forEach((m) => (m.className = `trd-mask trd-mask-${state}`));
    b.el.title = BLOCK_TITLES[state] || "";
    if (state === "tr") {
      b.textEl.textContent = b.tr;
      fitBlock(img, st, b);
    } else {
      b.textEl.textContent = state === "fail" ? `⚠ ${msg("cRetry")}` : "";
      b.el.style.fontSize = "";
    }
  }

  // Coloca la capa exactamente sobre la imagen, sea cual sea su contenedor.
  function layoutOverlay(img, st) {
    const o = st.overlay;
    o.style.left = "0px";
    o.style.top = "0px";
    const base = o.getBoundingClientRect();
    const r = img.getBoundingClientRect();
    o.style.left = `${r.left - base.left}px`;
    o.style.top = `${r.top - base.top}px`;
    o.style.width = `${r.width}px`;
    o.style.height = `${r.height}px`;
    if (st.lastWidth !== r.width) {
      st.lastWidth = r.width;
      for (const b of st.blocks) if (b.state === "tr") fitBlock(img, st, b);
    }
  }

  // Fuente lo más grande posible (hasta el alto de línea original) que entre en la caja.
  function fitBlock(img, st, b) {
    const scale = (st.overlay?.clientWidth || img.clientWidth) / st.w;
    let size = Math.max(8, Math.min(40, Math.round(b.line_h * scale * 0.95)));
    // Se mide solo el texto (el botón ↻ y el mouse encima no deben influir).
    const el = b.el, txt = b.textEl;
    // Alto, y ancho de la palabra más larga (una palabra que no cabe se sale por el costado).
    const fits = () => txt.offsetHeight <= el.clientHeight - 2 && txt.scrollWidth <= txt.clientWidth + 1 &&
      txt.offsetWidth <= el.clientWidth;
    el.style.fontSize = `${size}px`;
    el.classList.remove("trd-break");
    while (size > 8 && !fits()) {
      size--;
      el.style.fontSize = `${size}px`;
    }
    if (!fits()) el.classList.add("trd-break");
  }

  // Reacomoda las capas si la página se mueve sin cambiar el tamaño de la imagen.
  setInterval(() => {
    if (!enabled) return;
    for (const [img, st] of imgState) {
      if (!st.overlay) continue;
      if (!img.isConnected) {
        dropImage(img);
        continue;
      }
      layoutOverlay(img, st);
    }
  }, 1500);
  window.addEventListener("resize", () => {
    for (const [img, st] of imgState) if (st.overlay) layoutOverlay(img, st);
  });

  function restoreImages() {
    for (const img of [...imgState.keys()]) dropImage(img);
    imgQueue = [];
    imgInflight = 0;
    shotImgs.clear();
    imgWaiting.clear();
    canvases.clear();
    imgGen++;
  }

  // ── Respaldo por captura de pantalla ─────────────────────────────────────
  // Para imágenes protegidas (no se dejan descargar) o en formatos que el OCR
  // no abre: cuando están en pantalla se captura la pestaña y se recorta. Las
  // imágenes largas (webtoon) se leen por franjas a medida que se ven.
  const SHOT_EDGE = 40;   // px CSS: líneas cortadas en el borde de una franja se leen en la siguiente
  const shotImgs = new Set();
  let shotBusy = false;
  let shotTimer = 0;

  // Para que nuestras capas no salgan en la captura se ocultan un instante, pero
  // solo las que caen dentro del área capturada (antes se ocultaban todas y
  // parpadeaba toda la página).
  async function hideForCapture(rects) {
    rects = Array.isArray(rects) ? rects : [rects];
    const hit = (el) => {
      const r = el.getBoundingClientRect();
      return r.width && rects.some((rc) => r.right > rc.x && r.left < rc.x + rc.w && r.bottom > rc.y && r.top < rc.y + rc.h);
    };
    const ours = [...document.querySelectorAll(".trd-block, .trd-mask, .trd-bar, .trd-editor")].filter(hit);
    // El contenedor de la píldora mide cero (ella flota aparte): se oculta siempre.
    ours.push(...document.querySelectorAll(".trd-pill-host"));
    ours.forEach((o) => o.style.setProperty("visibility", "hidden", "important"));
    await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
    return () => ours.forEach((o) => o.style.removeProperty("visibility"));
  }

  function startShotMode(img, st) {
    st.shot = { covered: [], busy: false, fails: 0 };
    shotImgs.add(img);
    scheduleShots();
  }

  // Se captura recién cuando el scroll se detiene, y una sola vez para todas las
  // imágenes protegidas a la vista.
  const SCROLL_IDLE = 700;
  let lastScroll = 0;
  function scheduleShots(delay = SCROLL_IDLE) {
    clearTimeout(shotTimer);
    shotTimer = setTimeout(takeShots, delay);
  }
  document.addEventListener("scroll", () => (lastScroll = Date.now()), { passive: true, capture: true });
  // En captura para que también avise el scroll de contenedores (lectores que no mueven la ventana).
  document.addEventListener("scroll", () => shotImgs.size && scheduleShots(), { passive: true, capture: true });
  setInterval(() => enabled && shotImgs.size && !shotBusy && takeShots(), 3000);

  function coveredIn(ranges, y0, y1) {
    let sum = 0;
    for (const [a, b] of ranges) sum += Math.max(0, Math.min(b, y1) - Math.max(a, y0));
    return sum;
  }

  // Franja visible de la imagen que todavía no se leyó (o null si no conviene capturar).
  function visibleBand(img, st) {
    const r = img.getBoundingClientRect();
    const top = Math.max(r.top, 0), bottom = Math.min(r.bottom, innerHeight);
    const left = Math.max(r.left, 0), right = Math.min(r.right, innerWidth);
    if (right - left < r.width * 0.9) return null;
    if (bottom - top < Math.min(r.height, innerHeight * 0.45)) return null;
    const y0 = top - r.top, y1 = bottom - r.top;
    const fresh = (y1 - y0) - coveredIn(st.shot.covered, y0, y1);
    if (fresh < Math.min(120, (y1 - y0) * 0.5)) return null;
    return { r, top, bottom, left, right, y0, y1 };
  }

  async function takeShots() {
    if (shotBusy || !enabled || document.hidden || !settings.shots) return;
    if (Date.now() - lastScroll < SCROLL_IDLE) return scheduleShots();
    const jobs = [];
    for (const img of shotImgs) {
      const st = imgState.get(img);
      if (!st || !img.isConnected || st.shot.fails >= 3) {
        shotImgs.delete(img);
        continue;
      }
      const band = visibleBand(img, st);
      if (band) jobs.push({ img, st, band, rect: { x: band.left, y: band.top, w: band.right - band.left, h: band.bottom - band.top } });
    }
    if (!jobs.length) return;
    shotBusy = true;
    for (const j of jobs) {
      j.st.shot.busy = true;
      updateChip(j.st);
    }
    let shots = [];
    try {
      const restore = await hideForCapture(jobs.map((j) => j.rect));
      try {
        const res = await chrome.runtime.sendMessage({ type: "shot", vw: innerWidth, rects: jobs.map((j) => j.rect) });
        shots = res?.shots || jobs.map(() => ({ error: res?.error || msg("errNoReply") }));
      } finally {
        restore();
      }
    } catch (e) {
      shots = jobs.map(() => ({ error: e.message || String(e) }));
    }
    shotBusy = false;
    await Promise.all(jobs.map(async (j, i) => {
      try {
        await shootBand(j.img, j.st, j.band, shots[i]);
      } catch (e) {
        j.st.shot.fails++;
        lastError = e.message || String(e);
        if (j.st.shot.fails >= 3) j.st.error = true;
      } finally {
        j.st.shot.busy = false;
        updateChip(j.st);
        progress();
      }
    }));
    scheduleShots(); // por si quedó algo a la vista sin leer
  }

  async function shootBand(img, st, b, shot) {
    if (!shot || shot.error) throw new Error(shot?.error || msg("errNoReply"));

    const r = b.r;
    if (!st.w) {
      st.w = r.width * shot.scale;
      st.h = r.height * shot.scale;
    }
    const f = st.w / (r.width * shot.scale);            // px de captura → px de st
    const ox = (b.left - r.left) * shot.scale, oy = b.y0 * shot.scale;
    // Lo que queda a menos de SHOT_EDGE de un borde cortado se lee en la próxima franja.
    const lo = b.y0 > 1 ? b.y0 + SHOT_EDGE : b.y0;
    const hi = b.y1 < r.height - 1 ? b.y1 - SHOT_EDGE : b.y1;
    const before = st.shot.covered.slice();
    st.shot.covered.push([lo, hi]);

    await new Promise((resolve) => {
      let map = [];
      const rid = request({ type: "image", data: shot.data, src: settings.imgSrc, dst: settings.dst,
        fresh: !!st.fresh, prio: 0 }, (m) => {
        if (m.kind === "done" || m.kind === "error") untrackReq(rid);
        if (imgState.get(img) !== st) return resolve();
        if (m.kind === "ocr") {
          const fresh = [];
          map = m.blocks.map((blk) => {
            const cy = (blk.y + blk.h / 2 + oy) / shot.scale;   // centro en px CSS de la imagen
            if (cy < lo || cy > hi || coveredIn(before, cy, cy + 0.01) > 0) return null;
            const nb = {
              ...blk, x: (blk.x + ox) * f, y: (blk.y + oy) * f, w: blk.w * f, h: blk.h * f,
              parts: blk.parts?.map(([px, py, pw, ph]) => [(px + ox) * f, (py + oy) * f, pw * f, ph * f]),
              line_h: blk.line_h * f, tr: null, state: "pending", el: null,
            };
            fresh.push(nb);
            return nb;
          });
          st.blocks.push(...fresh);
          buildBlocks(img, st, fresh);
          resolve(); // la traducción sigue llegando; ya se puede capturar la siguiente franja
        } else if (m.kind === "tr") {
          m.texts.forEach((t, i) => map[m.start + i] && setBlock(img, st, map[m.start + i], "tr", t));
          coldUntilFirst = false;
        } else if (m.kind === "tr_error") {
          lastError = m.error;
          for (let i = m.start; i < m.start + m.count; i++) map[i] && setBlock(img, st, map[i], "fail");
        } else if (m.kind === "error") {
          lastError = m.error;
          resolve();
        }
        updateChip(st);
        progress();
      });
      trackReq(rid, img);
    });
  }

  // ── Zona elegida por el usuario ──────────────────────────────────────────
  // Se arrastra un rectángulo sobre la imagen; lo que haya adentro se lee de
  // nuevo y se traduce como UNA sola frase (reemplaza los bloques de esa zona).
  let lastContextTarget = null;
  document.addEventListener("contextmenu", (e) => (lastContextTarget = e.target), true);

  function zoneTarget(srcUrl) {
    const t = lastContextTarget;
    if (t?.tagName === "IMG" || (t && isCanvas(t))) return t;
    const ov = t?.closest?.(".trd-overlay");
    if (ov) {
      const prev = ov.previousElementSibling;
      return prev?.matches("img, canvas") ? prev : prev?.querySelector?.("img");
    }
    return [...document.images].find((i) => (i.currentSrc || i.src) === srcUrl) || null;
  }

  let zoneUI = null;
  function cancelZone() {
    zoneUI?.remove();
    zoneUI = null;
  }
  document.addEventListener("keydown", (e) => {
    if (zoneUI && e.key === "Escape") cancelZone();
  }, true);

  function startZone(img) {
    cancelZone();
    let st = imgState.get(img);
    if (!st) {
      st = { src: imgSrc(img), overlay: null, blocks: [], requested: true };
      imgState.set(img, st);
      imgWaiting.delete(img);
    }
    if (!st.overlay) createOverlay(img, st);
    layoutOverlay(img, st);

    const layer = document.createElement("div");
    layer.className = "trd-select";
    layer.innerHTML = `<div class="trd-sel-hint">${msg("cZoneHint")}</div>`;
    const box = document.createElement("div");
    box.className = "trd-sel-rect";
    layer.appendChild(box);
    st.overlay.appendChild(layer);
    zoneUI = layer;

    let start = null;
    const pos = (e) => {
      const r = layer.getBoundingClientRect();
      return { x: Math.min(Math.max(e.clientX - r.left, 0), r.width), y: Math.min(Math.max(e.clientY - r.top, 0), r.height), r };
    };
    layer.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      start = pos(e);
      layer.setPointerCapture(e.pointerId);
      box.style.display = "block";
      Object.assign(box.style, { left: `${start.x}px`, top: `${start.y}px`, width: "0px", height: "0px" });
    });
    layer.addEventListener("pointermove", (e) => {
      if (!start) return;
      const p = pos(e);
      Object.assign(box.style, {
        left: `${Math.min(start.x, p.x)}px`, top: `${Math.min(start.y, p.y)}px`,
        width: `${Math.abs(p.x - start.x)}px`, height: `${Math.abs(p.y - start.y)}px`,
      });
    });
    layer.addEventListener("pointerup", (e) => {
      if (!start) return;
      const p = pos(e);
      const r = p.r;
      const sel = {
        x: Math.min(start.x, p.x), y: Math.min(start.y, p.y),
        w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y),
      };
      start = null;
      cancelZone();
      if (sel.w < 8 || sel.h < 8) return;
      // Fracciones de la imagen mostrada.
      translateZone(img, st, { fx: sel.x / r.width, fy: sel.y / r.height, fw: sel.w / r.width, fh: sel.h / r.height });
    });
    layer.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); });
  }

  async function translateZone(img, st, z) {
    // Bloque provisorio con el indicador de "traduciendo" mientras se lee la zona.
    const placeholder = document.createElement("div");
    placeholder.className = "trd-block trd-pending";
    Object.assign(placeholder.style, {
      left: `${z.fx * 100}%`, top: `${z.fy * 100}%`, width: `${z.fw * 100}%`, height: `${z.fh * 100}%`,
    });
    placeholder.style.setProperty("--trd-bg", "rgb(255,255,255)");
    st.overlay.appendChild(placeholder);

    let payload, toSt;
    try {
      if (st.shot) {
        // Imagen protegida: captura solo la zona (está en pantalla porque se acaba de elegir).
        const ir = img.getBoundingClientRect();
        const rect = { x: ir.left + z.fx * ir.width, y: ir.top + z.fy * ir.height, w: z.fw * ir.width, h: z.fh * ir.height };
        const restore = await hideForCapture(rect);
        let shot;
        try {
          shot = await chrome.runtime.sendMessage({ type: "shot", vw: innerWidth, rect });
        } finally {
          restore();
        }
        if (!shot || shot.error) throw new Error(shot?.error || msg("errNoReply"));
        if (!st.w) {
          st.w = ir.width * shot.scale;
          st.h = ir.height * shot.scale;
        }
        payload = { data: shot.data };
        const f = st.w / (ir.width * shot.scale);
        const ox = z.fx * ir.width * shot.scale, oy = z.fy * ir.height * shot.scale;
        toSt = (v, axis) => (v + (axis === "x" ? ox : oy)) * f;
      } else {
        payload = await imageRequest(img, st, true);
        const [nw, nh] = mediaSize(img);
        payload.crop = { x: z.fx * nw, y: z.fy * nh, w: z.fw * nw, h: z.fh * nh };
        toSt = null; // se calcula con el tamaño que devuelve el motor
      }
    } catch (e) {
      placeholder.remove();
      lastError = e.message || String(e);
      progress();
      return;
    }

    let map = [];
    const rid = request({ type: "image", ...payload, single: true, fresh: true, prio: 0,
      src: settings.imgSrc, dst: settings.dst }, (m) => {
      if (imgState.get(img) !== st) return placeholder.remove();
      if (m.kind === "ocr") {
        placeholder.remove();
        if (!toSt) {
          if (!st.w) { st.w = m.w; st.h = m.h; }
          const f = st.w / m.w;
          toSt = (v) => v * f;
        }
        // Quitar los bloques que caen dentro de la zona.
        const zx0 = z.fx * st.w, zy0 = z.fy * st.h, zx1 = zx0 + z.fw * st.w, zy1 = zy0 + z.fh * st.h;
        st.blocks = st.blocks.filter((b) => {
          const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
          const inside = cx >= zx0 && cx <= zx1 && cy >= zy0 && cy <= zy1;
          if (inside) {
            b.el?.remove();
            b.masks?.forEach((m) => m.remove());
          }
          return !inside;
        });
        const fresh = m.blocks.map((blk) => ({
          ...blk, x: toSt(blk.x, "x"), y: toSt(blk.y, "y"), w: toSt(blk.w, "w") - toSt(0, "w"),
          h: toSt(blk.h, "h") - toSt(0, "h"), line_h: toSt(blk.line_h, "h") - toSt(0, "h"),
          parts: blk.parts?.map(([px, py, pw, ph]) =>
            [toSt(px, "x"), toSt(py, "y"), toSt(pw, "w") - toSt(0, "w"), toSt(ph, "h") - toSt(0, "h")]),
          tr: null, state: "pending", el: null,
        }));
        map = fresh;
        st.blocks.push(...fresh);
        buildBlocks(img, st, fresh);
        if (!fresh.length) lastError = msg("cZoneEmpty");
      } else if (m.kind === "tr") {
        m.texts.forEach((t, i) => map[m.start + i] && setBlock(img, st, map[m.start + i], "tr", t));
      } else if (m.kind === "tr_error") {
        lastError = m.error;
        for (let i = m.start; i < m.start + m.count; i++) map[i] && setBlock(img, st, map[i], "fail");
      } else if (m.kind === "error") {
        placeholder.remove();
        lastError = m.error;
      }
      if (m.kind === "done" || m.kind === "error") untrackReq(rid);
      updateChip(st);
      progress();
    });
    trackReq(rid, img);
  }

  // ── Progreso: píldora en la esquina + número en el ícono ─────────────────
  let wave = { textDone: 0, imgDone: 0 };   // lo terminado desde la última vez que quedó al día
  let lastError = "";
  let missingPair = false;                  // falta descargar un idioma en el traductor de Chrome
  let coldUntilFirst = false;               // el servidor estaba cargando el modelo
  let pill = null;
  let pillTimer = 0;
  let progressQueued = false;
  let lastBadge = -1;

  function makePill() {
    const host = document.createElement("div");
    host.className = "trd-pill-host";
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>
      :host { all: initial; }
      .pill { position: fixed; right: 16px; bottom: 16px; z-index: 2147483647;
        display: flex; align-items: center; gap: 8px; max-width: min(440px, calc(100vw - 32px));
        padding: 7px 12px; border-radius: 999px; font: 600 12.5px/1.3 "Segoe UI", system-ui, sans-serif;
        background: #0f172a; color: #e2e8f0; box-shadow: 0 4px 16px rgba(0,0,0,.25);
        transition: opacity .3s; cursor: default; user-select: none; }
      .pill.hide { opacity: 0; pointer-events: none; }
      .pill.click { cursor: pointer; }
      .dot { flex: none; width: 10px; height: 10px; border-radius: 50%; box-sizing: border-box; }
      .spin { border: 2px solid #3b82f6; border-right-color: transparent; animation: s .8s linear infinite; }
      .spin.warn { border-color: #d97706; border-right-color: transparent; background: none; }
      .ok { background: #16a34a; } .warn { background: #d97706; } .err { background: #ef4444; }
      .txt { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .sub { color: #94a3b8; font-weight: 400; }
      @keyframes s { to { transform: rotate(360deg); } }
    </style><div class="pill hide"><span class="dot"></span><span class="txt"></span></div>`;
    const el = root.querySelector(".pill");
    el.addEventListener("click", () => {
      if (textFailed.length) retryFailedText();
    });
    document.documentElement.appendChild(host);
    return { host, el, dot: root.querySelector(".dot"), txt: root.querySelector(".txt") };
  }

  function progress() {
    if (progressQueued) return;
    progressQueued = true;
    setTimeout(renderProgress, 150);
  }

  function renderProgress() {
    progressQueued = false;
    if (!enabled) return;
    pill ||= makePill();
    if (!pill.host.isConnected) document.documentElement.appendChild(pill.host);

    const textPending = textQueue.length + textInflightNodes;
    let imgPending = imgQueue.length, blocksPending = 0, shotWaiting = 0;
    for (const [img, st] of imgState) {
      if (st.busy || st.shot?.busy) imgPending++;
      else if (st.shot && !st.w && shotImgs.has(img)) shotWaiting++;
      blocksPending += st.blocks.filter((b) => b.state === "pending").length;
    }
    const busy = textPending + imgPending + blocksPending > 0;
    const parts = [];
    if (wave.textDone + textPending) parts.push(msg("cPillText", wave.textDone, wave.textDone + textPending));
    if (wave.imgDone + imgPending) parts.push(msg("cPillImg", wave.imgDone, wave.imgDone + imgPending));

    let dot, text, sub = "";
    if (busy) {
      dot = coldUntilFirst ? "dot spin warn" : "dot spin";
      text = msg(coldUntilFirst ? "cPillCold" : "cPending");
      sub = parts.join(" · ");
    } else if (textFailed.length) {
      dot = "dot err";
      text = msg("cPillFailed", textFailed.length);
      sub = msg("cPillRetry");
    } else {
      dot = lastError ? "dot warn" : "dot ok";
      text = msg("cUpToDate");
      sub = shotWaiting ? msg("cPillShots", shotWaiting)
        : lastError && missingPair ? msg("cPillPack")
        : msg(lastError ? "cPillErrors" : "cPillScroll");
    }
    if (busy && downloads.size) {
      text = msg([...downloads.keys()].every((k) => k.startsWith("tr:")) ? "cPillGetTr" : "cPillGet");
      sub = `${Math.min(...downloads.values())} %`;
    }
    pill.dot.className = dot;
    pill.txt.textContent = text + " ";
    if (sub) {
      const s = document.createElement("span");
      s.className = "sub";
      s.textContent = sub;
      pill.txt.append(s);
    }
    pill.el.title = lastError ? msg("cLastError", lastError) : "";
    pill.el.classList.toggle("click", textFailed.length > 0);
    pill.el.classList.remove("hide");
    clearTimeout(pillTimer);
    if (!busy && !textFailed.length) {
      wave = { textDone: 0, imgDone: 0 };
      pillTimer = setTimeout(() => pill.el.classList.add("hide"), 2500);
    }

    const pending = textPending + imgPending + blocksPending;
    if (pending !== lastBadge) {
      lastBadge = pending;
      chrome.runtime.sendMessage({ type: "state", enabled: true, pending }).catch(() => {});
    }
  }

  // ── Contenido que aparece después (scroll infinito, lazy-load) ───────────
  const mutations = new MutationObserver((list) => {
    if (!enabled) return;
    for (const m of list) {
      if (m.type === "attributes") {
        watchImage(m.target);
        continue;
      }
      for (const n of m.addedNodes) {
        if (n.nodeType === Node.ELEMENT_NODE) {
          if (n.closest(".trd-overlay")) continue;
          scanText(n);
          scanImages(n);
        } else if (n.nodeType === Node.TEXT_NODE && wantsText(n)) {
          scanText(n.parentElement);
        }
      }
    }
  });

  // ── Encender / apagar ────────────────────────────────────────────────────
  function enable() {
    if (enabled) return;
    enabled = true;
    // Si la página ya está en el idioma destino, solo se traducen las imágenes.
    const pageLang = (document.documentElement.lang || "").toLowerCase();
    if (!pageLang.startsWith(settings.dst)) scanText(document.body);
    scanImages(document.body);
    mutations.observe(document.body, {
      childList: true, subtree: true, attributes: true, attributeFilter: ["src", "srcset"],
    });
    lastBadge = -1;
    lastError = "";
    missingPair = false;
    wave = { textDone: 0, imgDone: 0 };
    progress();
    // Avisar si el modelo del servidor está en frío (la primera respuesta tarda).
    request({ type: "ping" }, (m) => {
      if (m.kind === "result" && m.info === "cold") {
        coldUntilFirst = true;
        progress();
      }
    });
  }

  function disable() {
    if (!enabled) return;
    enabled = false;
    mutations.disconnect();
    restoreText();
    restoreImages();
    clearTimeout(pillTimer);
    pill?.el.classList.add("hide");
    chrome.runtime.sendMessage({ type: "state", enabled: false }).catch(() => {});
  }

  chrome.runtime.onMessage.addListener((msg, _s, sendResponse) => {
    if (msg.type === "toggle") enabled ? disable() : enable();
    else if (msg.type === "set" ) msg.enabled ? enable() : disable();
    else if (msg.type === "zone") {
      const img = zoneTarget(msg.srcUrl);
      if (img) {
        if (!enabled) enable();
        startZone(img);
      }
    }
    sendResponse({ enabled });
  });

  chrome.storage.sync.get(settings).then((s) => {
    settings = s;
    if (settings.autoSites.includes(location.hostname)) enable();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync") return;
    for (const [k, v] of Object.entries(changes)) settings[k] = v.newValue;
  });
})();
