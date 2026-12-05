# Third-Party Notices

PixelPage bundles the following third-party open-source libraries, fonts, language models, and Android SDKs. Each component remains licensed under its respective terms.

## License Compatibility Summary

PixelPage's original source code is distributed under **All Rights Reserved**. None of the bundled open-source libraries below impose copyleft (GPL/AGPL) source-disclosure obligations on PixelPage's proprietary code (`JSZip` is dual-licensed `MIT OR GPL-3.0-or-later` and is used under `MIT`), and Android/Google ML Kit SDKs are subject to Android SDK / Google APIs Terms of Service. No license conflicts exist provided copyright and license notices are retained here.

---

## Bundled Web / JavaScript / WASM Libraries (`app/src/main/assets/libs/`)

| Library / Artifact | License | Notice / Attribution |
|---|---|---|
| **pdf-lib** (`pdf-lib.min.js`) | MIT | PDF creation & modification library |
| **@pdf-lib/fontkit** (`fontkit.min.js`) | MIT | TrueType/OpenType font parser & subsetter (includes `pako`, MIT) |
| **PDF.js** (`pdf.min.mjs`, `pdf.worker.min.mjs`) | Apache-2.0 | Copyright Mozilla Foundation |
| **JSZip** (`jszip.min.js`) | MIT (dual MIT / GPL-3.0) | Copyright Stuart Knightley (used under MIT; uses `pako`, MIT) |
| **PptxGenJS** (`pptxgen.bundle.js`) | MIT | PowerPoint PPTX generation library (v4.0.1) |
| **docx-preview** (`docx-preview.min.js`) | Apache-2.0 | Copyright Volodymyr Baydalka |
| **@pdfsmaller/pdf-encrypt-lite** (`pdf-encrypt-lite.umd.js`) | MIT | Copyright PDFSmaller.com (v1.2.0) |
| **Tesseract.js & Tesseract OCR Core** (`libs/tesseract/*`) | Apache-2.0 | On-device WASM OCR engine & traineddata language packs (`eng`, `hin`, `kan`) |
| **HarfBuzz & harfbuzzjs** (`libs/harfbuzz/*`) | Old MIT (HarfBuzz) / MIT | Text shaping & subsetting WASM (`harfbuzz.wasm`, `harfbuzz-subset.wasm`, `hbjs.mjs`) |
| **jsQR** (`jsQR.js`) | Apache-2.0 | Pure JavaScript QR code decoding |

---

## Bundled Fonts (`app/src/main/assets/fonts/`)

| Font Family | Files | License |
|---|---|---|
| **Carlito** | `Carlito_400Regular*.ttf`, `Carlito_700Bold*.ttf` | SIL Open Font License 1.1 (OFL-1.1) |
| **Caladea** | `Caladea_400Regular*.ttf`, `Caladea_700Bold*.ttf` | Apache-2.0 |
| **Gelasio** | `Gelasio_400Regular*.ttf`, `Gelasio_700Bold*.ttf` | SIL Open Font License 1.1 (OFL-1.1) |
| **Arimo** | `Arimo_400Regular*.ttf`, `Arimo_700Bold*.ttf` | Apache-2.0 |
| **Tinos** | `Tinos_400Regular*.ttf`, `Tinos_700Bold*.ttf` | Apache-2.0 |
| **Cousine** | `Cousine_400Regular*.ttf`, `Cousine_700Bold*.ttf` | Apache-2.0 |
| **Noto Sans** (Latin & Indic) | `NotoSans_*.ttf`, `fonts/indic/NotoSans*-Regular.ttf` (Devanagari, Bengali, Gujarati, Gurmukhi, Kannada, Malayalam, Tamil, Telugu) | SIL Open Font License 1.1 (OFL-1.1) |

---

## Android Gradle Dependencies (`app/build.gradle.kts`)

| Dependency | Version | License / Terms |
|---|---|---|
| AndroidX (`core-ktx`, `appcompat`, `webkit`, `exifinterface`, `concurrent-futures-ktx`) | See `app/build.gradle.kts` | Apache-2.0 |
| Kotlinx Coroutines Android | 1.8.1 | Apache-2.0 |
| AndroidX CameraX (`core`, `camera2`, `lifecycle`, `view`) | 1.4.1 | Apache-2.0 |
| OpenCV Android (`org.opencv:opencv`) | 4.10.0 | Apache-2.0 |
| Android Image Cropper (`com.vanniktech:android-image-cropper`) | 4.5.0 | Apache-2.0 |
| Google ML Kit (`translate:17.0.3`, `language-id:17.0.6`, `text-recognition:16.0.1`, `play-services-mlkit-document-scanner:16.0.0`) | Listed versions | Google APIs Terms of Service / Android Software Development Kit License Agreement |
| JUnit (`junit:junit`) | 4.13.2 (test only) | Eclipse Public License 1.0 (EPL-1.0) |
