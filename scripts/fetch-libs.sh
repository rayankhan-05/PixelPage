#!/usr/bin/env bash
# OPTIONAL one-time step (needs Node.js + internet). Adds the extra offline libraries used by:
#   Reading the old words when you tap text in a screenshot/scan (offline OCR),
#   Word/Excel/PowerPoint/HTML to PDF, PDF to Excel, Protect PDF and Unlock PDF.
# Everything else (scanner, editors, merge, split, compress, ...) already works without it.
set -e
cd "$(dirname "$0")/.."
L=app/src/main/assets/libs
mkdir -p "$L"
npm install --no-save --no-audit --no-fund html2canvas@1.4.1 mammoth@1.6.0 xlsx@0.18.5 pdf-lib-plus-encrypt@1.1.0 tesseract.js@5.1.1 tesseract.js-core@5.1.1 @tesseract.js-data/eng@1.0.0 esbuild
cp node_modules/html2canvas/dist/html2canvas.min.js "$L/"
cp node_modules/mammoth/mammoth.browser.min.js "$L/"
cp node_modules/xlsx/dist/xlsx.full.min.js "$L/"
npx esbuild scripts/enc-entry.js --bundle --format=esm --platform=browser --outfile="$L/pdf-lib-plus-encrypt.mjs"
mkdir -p "$L/tesseract/lang"
cp node_modules/tesseract.js/dist/tesseract.min.js node_modules/tesseract.js/dist/worker.min.js "$L/tesseract/"
cp node_modules/tesseract.js-core/tesseract-core* "$L/tesseract/"
cp "$(find node_modules/@tesseract.js-data/eng -name eng.traineddata.gz | head -1)" "$L/tesseract/lang/"
echo "Done. Rebuild the app in Android Studio."
