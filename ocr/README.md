# OCR models

Rollcall reads spool labels with the [`ocrs`](https://github.com/robertknight/ocrs) OCR engine. This folder keeps the two model files it needs, so Rollcall downloads them from the Rollcall Filament Database's site and not from a third party.

Each dated folder holds one version of the files, with a `SHA256SUMS` file in `sha256sum` format:

- `text-detection.onnx` finds the lines of text in a photo.
- `text-recognition.onnx` reads the text in each line.

A dated folder is never changed or deleted, so a Rollcall release that points at one folder keeps working. A new version of the models gets a new folder. Once released, the files are served at `https://tronyx.github.io/rollcalldb/ocr/<date>/<file>`.

## License

Ocrs models (<https://github.com/robertknight/ocrs-models>), trained on the HierText dataset by Google Research. Licensed under CC BY-SA 4.0.

The models are under the [Creative Commons Attribution-ShareAlike 4.0 license](https://creativecommons.org/licenses/by-sa/4.0/), not the MIT license of the rest of this repository. See [NOTICE.md](../NOTICE.md).
