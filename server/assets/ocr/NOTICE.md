# Text reading models

`det.onnx` (finds lines of text) and `rec.onnx` (reads a line) are PP-OCRv6 "small" from the PaddleOCR project,
Copyright PaddlePaddle Authors, licensed under the Apache License 2.0 (see `LICENSE`). They are the unchanged ONNX files
`PP-OCRv6_det_small.onnx` and `PP-OCRv6_rec_small.onnx` from the `rapidocr` 3.10.1 Python package.

`formula-encoder.onnx`, `formula-prepare.onnx`, `formula-step.onnx` and `formula-pieces.json` (a picture of a formula
to LaTeX) are Pix2Text MFR 1.5 by breezedeus (https://huggingface.co/breezedeus/pix2text-mfr-1.5), MIT License (see
`LICENSE-formula.txt`). They come from the ONNX conversion in the `@filegoblin/model-formula-encoder` and
`@filegoblin/model-formula-decoder` 1.17.0 npm packages; the encoder's weights were made smaller (8 bits) here.

`words-en.txt` lists English words by how common they are. It is made from SCOWL through the `wordlist-english` 1.2.1 npm
package, with a few subject words added; see `LICENSE-words-en.txt`.

`words-fil.txt` lists Filipino words, taken from the Tagalog data of the Tesseract project (`tgl.traineddata`), Apache
License 2.0 (see `LICENSE`).
