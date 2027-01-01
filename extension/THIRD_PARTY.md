# Third-party components

## Included in the extension

**[ONNX Runtime Web](https://github.com/microsoft/onnxruntime) 1.31.1** (`vendor/ort`), MIT License:

> Copyright (c) Microsoft Corporation
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

**[Bergamot Translator](https://github.com/mozilla/translations) 0.6.0** (`vendor/bergamot`), the translation engine used by Firefox, unmodified, [Mozilla Public License 2.0](https://www.mozilla.org/MPL/2.0/). Source code: [revision eea6e5a](https://github.com/mozilla/translations/tree/eea6e5a80aa4ddd86d9cc35ce9a65b79aa3ab96d).

**[PDF.js](https://github.com/mozilla/pdf.js) 6.5.438** (`vendor/pdfjs`), by Mozilla, unmodified, [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0). It includes OpenJPEG, PDFium's JBIG2 decoder, qcms and Adobe's character maps; their licences are in `vendor/pdfjs/wasm` and `vendor/pdfjs/cmaps`.

**Character lists** (`ocr/dicts`), taken from [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) and converted to plain text, [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0).

## Downloaded on first use

Reading models, all under the [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0), from Hugging Face:

| Model | Used for |
| --- | --- |
| [ogkalu/comic-text-and-bubble-detector](https://huggingface.co/ogkalu/comic-text-and-bubble-detector) | Finding speech bubbles |
| [monkt/paddleocr-onnx](https://huggingface.co/monkt/paddleocr-onnx) | Finding lines of text |
| [PaddlePaddle/latin_PP-OCRv5_mobile_rec_onnx](https://huggingface.co/PaddlePaddle/latin_PP-OCRv5_mobile_rec_onnx) | Reading Latin-script languages |
| [PaddlePaddle/PP-OCRv5_mobile_rec_onnx](https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_rec_onnx) | Reading Japanese and Chinese |
| [PaddlePaddle/korean_PP-OCRv5_mobile_rec_onnx](https://huggingface.co/PaddlePaddle/korean_PP-OCRv5_mobile_rec_onnx) | Reading Korean |
| [PaddlePaddle/eslav_PP-OCRv5_mobile_rec_onnx](https://huggingface.co/PaddlePaddle/eslav_PP-OCRv5_mobile_rec_onnx) | Reading Russian |

Translation models: [Firefox Translations](https://github.com/mozilla/translations), from Mozilla's public storage, [Mozilla Public License 2.0](https://www.mozilla.org/MPL/2.0/). Only used where the browser has no translator of its own.
