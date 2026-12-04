#!/bin/sh
# Builds "NAS Transfer.app" (own name and icon in the Dock) from the Electron that is already installed.
# Output: dist/NAS Transfer.app   (not signed by Apple: first open = right-click > Open)
set -e
cd "$(dirname "$0")/.."
APP="dist/NAS Transfer.app"
rm -rf "$APP"; mkdir -p dist
cp -R node_modules/electron/dist/Electron.app "$APP"
# icon
ICS=$(mktemp -d)/icon.iconset; mkdir -p "$ICS"
for s in 16 32 128 256 512; do
  sips -z $s $s build/icon.png --out "$ICS/icon_${s}x${s}.png" >/dev/null
  sips -z $((s*2)) $((s*2)) build/icon.png --out "$ICS/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$ICS" -o "$APP/Contents/Resources/electron.icns"
# app code
mkdir -p "$APP/Contents/Resources/app"
cp -R main.js preload.js package.json lib renderer build "$APP/Contents/Resources/app/"
rm -f "$APP/Contents/Resources/app/build/icon.svg"
# names
mv "$APP/Contents/MacOS/Electron" "$APP/Contents/MacOS/NAS Transfer"
P="$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleExecutable NAS Transfer" -c "Set :CFBundleName NAS Transfer" -c "Set :CFBundleDisplayName NAS Transfer" -c "Set :CFBundleIdentifier com.nastransfer.app" "$P"
V=$(node -p "require('./package.json').version")
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $V" -c "Set :CFBundleVersion $V" "$P"
/usr/libexec/PlistBuddy -c "Delete :ElectronAsarIntegrity" "$P" 2>/dev/null || true
codesign --force --deep --sign - "$APP" 2>&1 | tail -2
echo "Built $APP"
ditto -c -k --sequesterRsrc --keepParent "$APP" "dist/NAS-Transfer-$V-mac-arm64.zip"
echo "Zip: dist/NAS-Transfer-$V-mac-arm64.zip"
