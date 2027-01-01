/**
 * Error que ve el usuario. Lleva la clave del texto y no el texto, porque el
 * motor corre donde chrome.i18n no existe: lo traduce quien lo muestra.
 */
export class Fail extends Error {
  constructor(key, ...args) {
    super([key, ...args].join(" "));
    this.key = key;
    this.args = args;
  }
}
