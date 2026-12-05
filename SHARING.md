# Sharing Pixel Page with friends without scary warnings

Nobody can promise zero warnings for an app that is not on Google Play, because Google shows a notice for apps
from developers it does not know. What you CAN do is make the app look exactly like a clean, honest app.
This project already does that. Follow the steps below.

## 1. What this build already does (so Play Protect has nothing to flag)
- Release build signed with **your own key** (debug-signed APKs are the most common cause of "harmful app" warnings).
- Only one permission: **Camera**. No internet, storage, contacts, SMS, accessibility, overlay or install-apps permissions.
- No code is downloaded while the app runs, no hidden services, no ads, no trackers. Everything works offline.
- Modern `targetSdk 35`, shrunk with the standard R8 tool only, web content locked inside the app (no file access, external links blocked).

## 2. One-time setup (10 minutes)
1. **Choose a unique app id.** Open `app/build.gradle.kts` and change `applicationId` from `com.toolpage.app`
   to something only you would use, like `com.yourname.toolpage`. Do this before you share the first copy.
2. **Create your signing key** (once; back the file up, losing it means friends cannot update the app):
   - macOS / Linux: `./scripts/make-keystore.sh`
   - Windows: `scripts\make-keystore.bat`
   Then open `keystore.properties` and type your password into `storePassword` and `keyPassword`.
   Never send `toolpage-release.jks` or `keystore.properties` to anyone.

## 3. Build the APK to share
In Android Studio: **Build > Generate Signed App Bundle / APK > APK > Next**, choose `toolpage-release.jks`,
alias `toolpage`, pick **release**, tick **V2** (and V3 if shown), then **Create**.
The file appears in `app/release/` (or `app/build/outputs/apk/release/`). Rename it `ToolPage.apk`.

Before sharing, install it on your own phone with **Play Protect turned on** and open every screen once.

## 4. Send it
- Best: a Google Drive or similar link. If you use WhatsApp, send it as a **Document**, not as a photo/video.
- Optional second opinion: upload the APK to virustotal.com. A clean app can still get one or two odd flags from
  little-known scanners, which is normal.

## 5. What your friends should do
1. Open the file. Android asks to allow **Install unknown apps** for the app they opened it from. Allow it.
2. If Play Protect says the app is **unrecognised**: tap **More details > Install anyway**,
   or tap **Scan app** first. After the scan Google marks it as having no harmful behaviour.
3. Afterwards they can turn the "Install unknown apps" permission off again.

A notice that says "unrecognised developer" is not the same as "harmful". Google only calls an app harmful when
it detects dangerous behaviour. A hard **Blocked** message usually means an unsigned or debug-signed file, so build the
release version in step 3.

## 6. Remove the warning completely
- **Publish on Google Play.** You can use the *Internal testing* or *Closed testing* track so only the friends you
  invite can install it. Needs a one-time Play developer fee and an **App Bundle**:
  **Build > Generate Signed App Bundle** instead of APK.
- **Android developer verification.** Google is rolling out a rule that apps installed on certified Android phones
  must come from verified developers: it starts in Brazil, Indonesia, Singapore and Thailand in September 2026
  and goes worldwide in 2027. When it applies to your country, register yourself and your app id and signing key in
  Google's Android developer console (see developer.android.com). Check there for the current dates for India and for
  the free option for small, non-Play apps, because these rules are still changing.

## 7. Updating the app later
Increase `versionCode` (1, 2, 3...) and `versionName` in `app/build.gradle.kts`, build with the **same** key and
the **same** `applicationId`. Friends then install it over the old version and keep their saved scans.
