#!/usr/bin/env bash
# Creates YOUR private signing key. Do this once and back the .jks file up safely.
# If you lose it you cannot publish updates that install over the old version.
set -e
cd "$(dirname "$0")/.."
if [ -f toolpage-release.jks ]; then echo "toolpage-release.jks already exists. Not overwriting."; exit 1; fi
keytool -genkeypair -v -keystore toolpage-release.jks -alias toolpage \
  -keyalg RSA -keysize 4096 -validity 36500
[ -f keystore.properties ] || cp keystore.properties.example keystore.properties
echo
echo "Now open keystore.properties and type the same password you just chose into storePassword and keyPassword."
