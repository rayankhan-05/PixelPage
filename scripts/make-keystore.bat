@echo off
REM Creates YOUR private signing key. Do this once and back the .jks file up safely.
cd /d "%~dp0\.."
if exist toolpage-release.jks (echo toolpage-release.jks already exists. Not overwriting. & exit /b 1)
keytool -genkeypair -v -keystore toolpage-release.jks -alias toolpage -keyalg RSA -keysize 4096 -validity 36500 || exit /b 1
if not exist keystore.properties copy keystore.properties.example keystore.properties >nul
echo.
echo Now open keystore.properties and type the same password you just chose into storePassword and keyPassword.
