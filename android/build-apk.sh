#!/usr/bin/env bash
set -euo pipefail

# Reproducible pure-SDK Android build script for CK Play (com.chouaibe.ckplay)
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
SDK="${ANDROID_HOME:-/opt/android-sdk}"
BUILD_TOOLS="$SDK/build-tools/35.0.0"
ANDROID_JAR="$SDK/platforms/android-35/android.jar"

BUILD_DIR="/tmp/ck-play-android-build"
KEYSTORE_DIR="$HOME/.android"
KEYSTORE="$KEYSTORE_DIR/ck-play-release.jks"
OUT_APK="$REPO_ROOT/apks/CK-Play.apk"

rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR/res_flat" "$BUILD_DIR/gen" "$BUILD_DIR/classes" "$BUILD_DIR/dex" "$KEYSTORE_DIR"

echo "1/6 Compiling Android resources (aapt2)..."
"$BUILD_TOOLS/aapt2" compile --dir "$SCRIPT_DIR/res" -o "$BUILD_DIR/res_flat/resources.zip"

echo "2/6 Linking resources & generating R.java..."
"$BUILD_TOOLS/aapt2" link \
  -o "$BUILD_DIR/unsigned.apk" \
  -I "$ANDROID_JAR" \
  --manifest "$SCRIPT_DIR/AndroidManifest.xml" \
  --java "$BUILD_DIR/gen" \
  --min-sdk-version 24 \
  --target-sdk-version 35 \
  --version-code 1 \
  --version-name "1.0.0" \
  "$BUILD_DIR/res_flat/resources.zip"

echo "3/6 Compiling Java sources (JDK 11 bytecode target)..."
javac -source 11 -target 11 \
  -classpath "$ANDROID_JAR" \
  -d "$BUILD_DIR/classes" \
  "$BUILD_DIR/gen/com/chouaibe/ckplay/R.java" \
  "$SCRIPT_DIR/src/com/chouaibe/ckplay/ApkFileProvider.java" \
  "$SCRIPT_DIR/src/com/chouaibe/ckplay/MainActivity.java"

echo "4/6 Dexing bytecode (d8)..."
"$BUILD_TOOLS/d8" \
  --release \
  --min-api 24 \
  --lib "$ANDROID_JAR" \
  --output "$BUILD_DIR/dex" \
  $(find "$BUILD_DIR/classes" -name "*.class")

echo "5/6 Packaging & zipaligning APK..."
python3 - <<PY
import zipfile, shutil
shutil.copy2("$BUILD_DIR/unsigned.apk", "$BUILD_DIR/packaged.apk")
with zipfile.ZipFile("$BUILD_DIR/packaged.apk", "a", compression=zipfile.ZIP_DEFLATED) as zf:
    zf.write("$BUILD_DIR/dex/classes.dex", "classes.dex")
PY

"$BUILD_TOOLS/zipalign" -f -p 4 "$BUILD_DIR/packaged.apk" "$BUILD_DIR/aligned.apk"

echo "6/6 Signing APK (v1 + v2 + v3)..."
if [ ! -f "$KEYSTORE" ]; then
  keytool -genkeypair -v \
    -keystore "$KEYSTORE" \
    -storepass ckplay2026 \
    -keypass ckplay2026 \
    -alias ckplay \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -dname "CN=CK Play, OU=Antigravity, O=Chouaibe, L=Port Louis, C=MU"
fi

"$BUILD_TOOLS/apksigner" sign \
  --ks "$KEYSTORE" \
  --ks-key-alias ckplay \
  --ks-pass pass:ckplay2026 \
  --key-pass pass:ckplay2026 \
  --v1-signing-enabled true \
  --v2-signing-enabled true \
  --v3-signing-enabled true \
  --out "$OUT_APK" \
  "$BUILD_DIR/aligned.apk"

echo "Verifying APK signature & badging..."
"$BUILD_TOOLS/apksigner" verify --verbose "$OUT_APK"
"$BUILD_TOOLS/aapt" dump badging "$OUT_APK" | head -n 5
ls -lh "$OUT_APK"
sha256sum "$OUT_APK"
