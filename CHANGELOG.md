# Changelog

## [6.0.1] - 2026-12-06

### Document Engine, Editor & Conversion Upgrades
- **Document Conversion Engine Overhaul:** Fixed Crosextra/Noto TrueType font subsetting alignment in `fontkit`, synchronized Canvas layout metrics with embedded PDF TTF metrics (`Carlito`, `Arimo`, `Tinos`, `Caladea`, `Gelasio`, `Cousine`, `Noto Sans`), fixed multi-line/shared-formula Excel-to-PDF rendering, kept rotated/flipped images as vectors in PowerPoint/Word-to-PDF, and added automated post-conversion validation for all six Word/Excel/PowerPoint ↔ PDF workflows.
- **Advanced Edit PDF Engine:** Fixed normal-zoom tap targeting (`syncKbdLayout` tap deferral + layer z-index fixes), added stripe/gradient/photo-aware harmonic background reconstruction (`reconstructLocalBgPatch`), improved OCR glyph weight/color sampling and multi-column containment, and stripped stale text operators cleanly on save.
- **Android Integration & Stability:** Reliable APK Release signing (v2 & v3), safe-area insets, Recent Apps task retention, multi-PDF tab support, native CameraX + OpenCV document scanner, ultra-fast JPEG/WebP target-size image compressor, Lanczos image upscaler, and on-device OCR + ML Kit PDF translation.
