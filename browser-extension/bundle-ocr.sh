#!/bin/sh
set -eu
# Build from pdfjs-dist 5.6.205, tesseract.js 7.0.0 and tesseract.js-core 7.0.0.
# Set NODE_PATH to their node_modules directory. Requires Debian tesseract-ocr-eng.
cd "$(dirname "$0")"
base="${NODE_PATH%%:*}"
mkdir -p vendor
cp "$base"/pdfjs-dist/build/pdf.min.mjs "$base"/pdfjs-dist/build/pdf.worker.min.mjs vendor/
cp "$base"/tesseract.js/dist/tesseract.min.js* "$base"/tesseract.js/dist/worker.min.js* vendor/
cp "$base"/tesseract.js-core/tesseract-core-lstm.js "$base"/tesseract.js-core/tesseract-core-lstm.wasm vendor/
cp "$base"/tesseract.js-core/LICENSE vendor/core-LICENSE
cp "$base"/tesseract.js/LICENSE.md vendor/tess-LICENSE.md
cp "$base"/pdfjs-dist/LICENSE vendor/pdf-LICENSE
cp /usr/share/tesseract-ocr/5/tessdata/eng.traineddata vendor/
cp /usr/share/doc/tesseract-ocr-eng/copyright vendor/eng-LICENSE
cp -r "$base"/pdfjs-dist/standard_fonts vendor/
