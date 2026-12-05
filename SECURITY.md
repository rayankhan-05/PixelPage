# Security notes for Pixel Page

Pixel Page is built so that your documents never leave your phone.

## What is enforced in the app
- **No internet permission.** The manifest does not request `INTERNET`, so Android itself blocks every network connection from the app.
- **Content-Security-Policy.** `index.html` carries a strict policy (`default-src 'none'`; scripts only from the app itself, checked by hash; no remote images, fonts, frames, forms or connections).
- **Network security config.** Plain-text traffic is refused even if something tried.
- **No backups.** `allowBackup=false` plus data-extraction rules keep scans and history out of cloud backup and device transfer.
- **WebView hardening.** File access, geolocation and universal file-URL access are off, web debugging is off, external links are not opened inside the app, and only the app's own bundled files are loaded.
- **Camera only when you scan.** A rationale sheet explains why before Android's own permission prompt; if you deny it, an "Open settings" button takes you straight to the app's permission page.
- **Release build** uses R8 (code shrinking and obfuscation) with the JS bridge kept explicitly.
- **Only one dangerous permission:** `CAMERA`. Files are saved with MediaStore into `Downloads/Pixel Page`, so no storage permission is needed.

## What nobody can promise
No app can be guaranteed to be "never flagged". Google Play Protect and some antivirus apps warn about **any** sideloaded app that is not signed with an established developer key and distributed through a store. To keep warnings to a minimum:
1. Sign every release with the **same** key (`scripts/make-keystore.*`, then `assembleRelease`).
2. Share the signed `.apk` (or an `.aab` through Play) and publish its SHA-256 so people can verify it.
3. Keep the app free of ads, trackers and extra permissions, as it is now.
4. If Play Protect shows "unrecognised app", choose *More details > Install anyway*; that is normal for apps outside Play.

If you find a security problem, please report it privately to the maintainer before publishing it.
