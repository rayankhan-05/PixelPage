# PixelPage

Offline-first PDF, Office document, camera scanner, OCR, and image toolkit for Android — built by Rayan Khan.

![Latest Release](https://img.shields.io/github/v/release/rayankhan-05/PixelPage)
![Total Downloads](https://img.shields.io/github/downloads/rayankhan-05/PixelPage/total)
![License](https://img.shields.io/badge/license-All%20Rights%20Reserved-red)
![Android](https://img.shields.io/badge/Android-7.0%2B%20(API%2024%E2%80%9335)-3DDC84)

---

## Download

- **[Download the APK (latest)](https://github.com/rayankhan-05/PixelPage/releases/latest/download/PixelPage.apk)**
- **[All releases](https://github.com/rayankhan-05/PixelPage/releases)**
- **[Download the source code (ZIP)](https://github.com/rayankhan-05/PixelPage/archive/refs/heads/main.zip)**
- **Clone the source:**
  ```bash
  git clone https://github.com/rayankhan-05/PixelPage.git
  ```

### APK Checksum (`v6.0.1`)

- **File:** `PixelPage.apk` (`191.8 MB` / `201,114,024` bytes, signed v2 + v3)
- **SHA-256:** `f3b91eda12a7aaa69a95359e3c6201d7c63166f71fa06c2602cf8b9afd0dd96b`

Verify on Linux/macOS or Windows before installing:

```bash
sha256sum PixelPage.apk
```

---

## How to Install the APK

1. Download **PixelPage.apk** directly on your Android phone (minimum supported Android version: **Android 7.0 Nougat / API 24**, targeting **Android 15 / API 35**).
2. Open `PixelPage.apk` from your browser downloads or file manager.
3. When Android prompts, allow **Install unknown apps** for your browser or file manager.
4. Tap **Install**.
5. Because this APK is distributed directly outside Google Play Store, **Google Play Protect** may display an "unrecognised developer" notice — tap **More details → Install anyway** (or scan the app first) if you trust this release and verified its SHA-256 checksum.

---

## Features

All document, PDF, and image tools implemented in [app/src/main/assets/index.html](app/src/main/assets/index.html):

- **Organize PDF:** Merge PDF, Split PDF, Remove Pages, Extract Pages, Reorder / Organize PDF, Camera Document Scanner (`Scan to PDF` via CameraX + OpenCV perspective correction)
- **Optimize PDF:** Compress PDF, Repair PDF, OCR PDF (offline Tesseract WASM `eng`/`hin`/`kan`)
- **Convert to PDF:** Image to PDF, Word (`.doc`/`.docx`) to PDF, PowerPoint (`.ppt`/`.pptx`) to PDF, Excel (`.xls`/`.xlsx`/`.csv`) to PDF, HTML to PDF
- **Convert from PDF:** PDF to JPG/PNG, PDF to Word (`.docx` with layout/table/OCR reconstruction), PDF to PowerPoint (`.pptx`), PDF to Excel (`.xlsx` with table & typed value detection)
- **Edit & View PDF:** Direct on-page Edit PDF (font/color/size/background preservation, image insertion/resizing, ink drawing), Rotate PDF, Add Page Numbers, Add Watermark, Crop PDF, PDF Forms, plus built-in Multi-Tab PDF & Office Document Viewers
- **PDF Security:** Unlock PDF, Protect PDF (128-bit RC4 encryption), Sign PDF, Redact PDF, Compare PDF, Edit Metadata
- **PDF Intelligence:** On-Device Summary (extractive LexRank & Q&A), Translate PDF (on-device ML Kit), PDF to Markdown
- **Image Toolkit:** Custom Offline QR Code Generator, Ultra-Fast Image Compression (MB → KB target sizing), Image Format Converter (PNG, JPG, WEBP, SVG, Trace, Line Art, TIFF, BMP, ICO, GIF, AVIF), Screenshot / Image Text Editor & Lanczos Upscaler

---

## Privacy

Verified against [AndroidManifest.xml](app/src/main/AndroidManifest.xml) and Kotlin/WebView source code:

- **Offline document processing:** PDF editing, OCR (`Tesseract` WASM), Word/Excel/PowerPoint conversions, scanning, compression, QR generation, and LexRank summarization execute locally on your device — your documents are never uploaded to any cloud server.
- **Zero tracking or analytics:** No Firebase, Crashlytics, advertising SDKs, or telemetry endpoints exist in the codebase.
- **Permissions declared:** `CAMERA` (for scanning), `VIBRATE` (tactile UI feedback), plus `INTERNET` / `ACCESS_NETWORK_STATE` strictly so Google ML Kit on-device translation (`com.google.mlkit:translate`) can download requested offline language packs once when initiated by the user (`usesCleartextTraffic="false"`, `allowBackup="false"`). WebView assets load offline from `WebViewAssetLoader` under a strict Content Security Policy.

---

## Build from Source

- **Requirements (per [app/build.gradle.kts](app/build.gradle.kts) and [gradle-wrapper.properties](gradle/wrapper/gradle-wrapper.properties)):**
  - **JDK 17** (`JavaVersion.VERSION_17`)
  - **Android SDK `compileSdk = 35`**, `minSdk = 24`, `targetSdk = 35`
  - **Gradle Wrapper `9.7.1`** / Android Gradle Plugin `8.7.3`

### Debug Build

```bash
./gradlew assembleDebug
```

Output: `app/build/outputs/apk/debug/PixelPage.apk`

### Signed Release Build

1. Generate your own release keystore **outside** the repository (never commit `.jks` files or passwords):
   ```bash
   keytool -genkey -v -keystore ~/pixelpage-release.jks -alias pixelpage \
     -keyalg RSA -keysize 4096 -validity 10000
   ```
2. Copy `keystore.properties.example` to `keystore.properties` and fill in your local path and passwords (`storeFile=../pixelpage-release.jks`, etc.).
3. Build cleanly:
   ```bash
   ./gradlew clean assembleRelease
   ```
4. Signed output: `app/build/outputs/apk/release/PixelPage.apk` (signed with APK Signature Schemes v2 & v3).

---

## Issues & Contributing

- Found a bug or have a feature suggestion? Open an issue at **[github.com/rayankhan-05/PixelPage/issues](https://github.com/rayankhan-05/PixelPage/issues)**.
- Note that PixelPage's original code is **All Rights Reserved**; external pull requests require explicit maintainer approval.

## License & Credits

- Copyright (c) 2026 **Rayan Khan**. **All Rights Reserved** — see [LICENSE](LICENSE).
- Built with open-source libraries, fonts, and Android SDKs listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) (`pdf.js`, `pdf-lib`, `fontkit`, `JSZip`, `PptxGenJS`, `docx-preview`, `Tesseract.js`, `HarfBuzz`, `OpenCV`, `CameraX`, Google ML Kit, Crosextra & Noto fonts).
