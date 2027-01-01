# Komaglot

**[Español](README.es.md)**

A browser extension that translates comics, manga, webtoons and web pages while you read them. It reads the text inside the images on your own computer and puts the translation in the speech bubbles.

![The same panels in Japanese and translated into English](images/demo.jpg)

*Translated from Japanese by the extension with a 9B model (Qwen3.5) running at home. Comic: [Pepper&Carrot](https://www.peppercarrot.com) by David Revoy, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).*

## What it does

- **Translates ahead of you.** Text and images a couple of screens further down are done before you get there.
- **Detects the language by itself**, and handles vertical Japanese text.
- **Needs nothing else installed.** It uses the translator built into Chrome or, in browsers without one, Firefox's open translation models. Both are free and run on your computer.
- **Works with your own model** if you want better quality: LM Studio, Ollama, llama.cpp or any OpenAI-compatible service. A small text-only model is enough.
- **Lets you fix things.** Click a bubble to see the original, press ↻ to correct what was read, or select an area to translate it as one sentence.
- **Translates your files.** Open a PDF, a CBZ or images from the extension menu and save them translated as a PDF.

It reads and translates between English, Spanish, Portuguese, French, German, Italian, Japanese, Korean, Chinese and Russian. The interface is available in those languages too.

## Install

It is not in the Chrome Web Store yet. To load it by hand you need [Node.js](https://nodejs.org) 22 or later:

1. Download this repository.
2. In its folder, run `node scripts/vendor.mjs`. It downloads the engines that run the reading and translation models.
3. Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and select the `extension` folder.

A setup page opens and downloads what your languages need: 22 MB for English, Spanish and the other Latin-script languages, up to 30 MB for any other single language. Chrome's translator downloads its own language packs separately. In Brave and Opera, the translator adds 24 to 38 MB between English and another language, and 49 to 76 MB between two other languages, because it goes through English.

| Browser | Status |
| --- | --- |
| Chrome (desktop) | Tested. The built-in translator needs version 138 or later. |
| Brave, Opera GX | Tested. They have no working built-in translator, so the extension uses Firefox's models. |
| Edge and other Chromium browsers | Should work, not tested. |
| Firefox, Safari | Not supported. |

## Use

Press **Alt+T** or click the icon and choose **Translate this page**. Do it again to go back to the original.

| To | Do this |
| --- | --- |
| See the original of a bubble | Click it |
| Correct the text and translate again | Hover over the bubble and press ↻ |
| Translate one area as a single sentence | Press ⬚ on the image, or right-click it, and drag |
| See the original of text on the page | Alt+click it |

### Using your own model

In the options, choose **Your own model** and enter the address and the model name. The usual local addresses are:

| Program | Address |
| --- | --- |
| llama.cpp | `http://localhost:8080/v1` |
| LM Studio | `http://localhost:1234/v1` |
| Ollama | `http://localhost:11434/v1` |

If the model accepts images, you can turn that option on. It then gets cut-outs of the bubbles that could not be read well, and only those, so the rest stays fast.

## Known limits

- The free translators are quite literal, and may translate character names. Firefox's models do a little worse than Chrome's with Japanese and Chinese.
- Handwritten lettering, especially Korean, is often misread.
- Small furigana in very short bubbles can get mixed into the text.
- Two bubbles that touch may be read as one.
- Sound effects drawn into the art are usually left alone.

## Privacy

There are no accounts, ads or analytics, and images are read on your computer. If you use your own model, the text goes to the address you set. Details are in [PRIVACY.md](PRIVACY.md).

## Development

There is no build step: the `extension` folder is the extension. Run the tests with `node --test tests/*.test.mjs`.

| Folder | Contents |
| --- | --- |
| `extension/ocr` | Finds bubbles and lines, reads them and detects the language |
| `extension/translate` | Chrome's translator and OpenAI-compatible models |
| `extension/engine` | Handles page requests, putting what is on screen first |
| `extension/files` | Opens PDF, CBZ and images, and writes the translated PDF |
| `extension/_locales` | Interface texts |

Corrections to the interface translations are very welcome, especially from native speakers. Each language is one `messages.json` file.

## Licence

[GNU GPL v3](LICENSE). The components and models it uses are listed in [THIRD_PARTY.md](extension/THIRD_PARTY.md).

Idea, product decisions and testing: [Franco Muñoz](https://franco-works.com). Code developed with the help of Claude Code.
