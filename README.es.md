# Komaglot

**[English](README.md)**

Extensión de navegador que traduce cómics, manga, webtoons y páginas web mientras los lees. Lee el texto de las imágenes en tu propio equipo y pone la traducción en los globos.

![Las mismas viñetas en japonés y traducidas al español](images/demo.es.jpg)

*Traducido del japonés por la extensión, con un modelo de 9B (Qwen3.5) en un equipo doméstico. Cómic: [Pepper&Carrot](https://www.peppercarrot.com), de David Revoy, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.es).*

## Qué hace

- **Se adelanta a tu lectura.** El texto y las imágenes de un par de pantallas más abajo quedan listos antes de que llegues.
- **Detecta el idioma sola**, y lee texto japonés vertical.
- **No necesita instalar nada más.** Usa el traductor que trae Chrome o, en los navegadores que no tienen uno, los modelos de traducción abiertos de Firefox. Ambos son gratis y funcionan en tu equipo.
- **Funciona con tu propio modelo** si quieres mejor calidad: LM Studio, Ollama, llama.cpp o cualquier servicio compatible con OpenAI. Basta un modelo pequeño, solo de texto.
- **Se puede corregir.** Haz clic en un globo para ver el original, pulsa ↻ para corregir lo que se leyó, o elige una zona para traducirla como una sola frase.
- **Traduce tus archivos.** Abre un PDF, un CBZ o imágenes desde el menú de la extensión y guárdalos traducidos en PDF.

Lee y traduce entre español, inglés, portugués, francés, alemán, italiano, japonés, coreano, chino y ruso. La interfaz también está en esos idiomas.

## Instalar

Todavía no está en la Chrome Web Store. Para cargarla a mano necesitas [Node.js](https://nodejs.org) 22 o posterior:

1. Descarga este repositorio.
2. En su carpeta, ejecuta `node scripts/vendor.mjs`. Descarga los motores que hacen funcionar los modelos de lectura y de traducción.
3. Abre `chrome://extensions`, activa el **Modo de desarrollador**, elige **Cargar descomprimida** y selecciona la carpeta `extension`.

Se abre una página de preparación que descarga lo que necesitan tus idiomas: 22 MB para español, inglés y los demás de alfabeto latino, y hasta 30 MB para cualquier otro idioma por sí solo. El traductor de Chrome descarga aparte sus propios paquetes de idiomas. En Brave y Opera, el traductor suma entre 24 y 38 MB entre el inglés y otro idioma, y entre 49 y 76 MB entre otros dos idiomas, porque pasa por el inglés.

| Navegador | Estado |
| --- | --- |
| Chrome (escritorio) | Probado. El traductor integrado necesita la versión 138 o posterior. |
| Brave, Opera GX | Probados. No tienen un traductor integrado que funcione, así que la extensión usa los modelos de Firefox. |
| Edge y otros basados en Chromium | Debería funcionar, sin probar. |
| Firefox, Safari | No compatible. |

## Usar

Pulsa **Alt+T**, o haz clic en el ícono y elige **Traducir esta página**. Hazlo de nuevo para volver al original.

| Para | Haz esto |
| --- | --- |
| Ver el original de un globo | Haz clic en él |
| Corregir el texto y traducir de nuevo | Pasa el mouse por el globo y pulsa ↻ |
| Traducir una zona como una sola frase | Pulsa ⬚ en la imagen, o haz clic derecho en ella, y arrastra |
| Ver el original de un texto de la página | Alt+clic en él |

### Usar tu propio modelo

En las opciones, elige **Modelo propio** y escribe la dirección y el nombre del modelo. Las direcciones locales habituales son:

| Programa | Dirección |
| --- | --- |
| llama.cpp | `http://localhost:8080/v1` |
| LM Studio | `http://localhost:1234/v1` |
| Ollama | `http://localhost:11434/v1` |

Si el modelo acepta imágenes, puedes activar esa opción. Recibe recortes solo de los globos que no se leyeron bien, así que el resto sigue siendo rápido.

## Límites conocidos

- Los traductores gratuitos son bastante literales y pueden traducir los nombres de los personajes. Con japonés y chino, los modelos de Firefox rinden un poco menos que Chrome.
- Las letras hechas a mano, sobre todo en coreano, suelen leerse mal.
- El furigana de los globos muy cortos puede mezclarse con el texto.
- Dos globos que se tocan pueden leerse como uno.
- Los efectos de sonido dibujados normalmente se dejan como están.

## Privacidad

No hay cuentas, anuncios ni estadísticas de uso, y las imágenes se leen en tu equipo. Si usas un modelo propio, el texto va a la dirección que configures. Los detalles están en [PRIVACY.md](PRIVACY.md#español).

## Desarrollo

No hay que compilar nada: la carpeta `extension` es la extensión. Los tests se ejecutan con `node --test tests/*.test.mjs`.

| Carpeta | Contenido |
| --- | --- |
| `extension/ocr` | Busca globos y líneas, los lee y detecta el idioma |
| `extension/translate` | Traductor de Chrome y modelos compatibles con OpenAI |
| `extension/engine` | Atiende los pedidos de las páginas, primero lo que está en pantalla |
| `extension/files` | Abre PDF, CBZ e imágenes, y escribe el PDF traducido |
| `extension/_locales` | Textos de la interfaz |

Se agradecen correcciones a las traducciones de la interfaz, sobre todo de hablantes nativos. Cada idioma es un archivo `messages.json`.

## Licencia

[GNU GPL v3](LICENSE). Los componentes y modelos que usa están en [THIRD_PARTY.md](extension/THIRD_PARTY.md).

Idea, decisiones de producto y pruebas: [Franco Muñoz](https://franco-works.com). Código desarrollado con ayuda de Claude Code.
