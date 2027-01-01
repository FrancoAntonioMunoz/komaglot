// Textos de la interfaz (_locales) en las páginas de la extensión y el service worker.

export const t = (key, ...args) => chrome.i18n.getMessage(key, args.map(String));

const names = new Intl.DisplayNames([t("lang")], { type: "language" });
export function langName(l) {
  const n = names.of(l);
  return n[0].toLocaleUpperCase(t("lang")) + n.slice(1);
}

/** Mensaje de un error, o de una respuesta del motor con `key` y `args` (ver fail.js). */
export function errorText(e) {
  if (!e?.key) return e?.message || e?.error || String(e);
  const pair = e.key === "errNeedsPair" || e.key === "errNoPair";
  return t(e.key, ...(pair ? e.args.map(langName) : e.args)) || e.message || e.error;
}

const SITE = "https://komaglot.franco-works.com/"; // en inglés y en español

/** Pone los textos de la página: data-i18n (contenido), data-i18n-title (ayuda) y data-site (enlace a la web). */
export function translatePage() {
  document.documentElement.lang = t("lang");
  for (const el of document.querySelectorAll("[data-i18n]")) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll("[data-i18n-title]")) el.title = t(el.dataset.i18nTitle);
  for (const a of document.querySelectorAll("a[data-site]")) a.href = SITE + (t("lang") === "es" ? "es/" : "");
}
