#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
[[ "$(uname -s)" == Darwin ]] || { echo "Build on a Mac with Xcode command line tools."; exit 1; }
export MACOSX_DEPLOYMENT_TARGET=13.0
node icon.mjs
cargo build --locked --release
app="dist/modelcfg.app"
out="$app/Contents"
engine="$out/Resources/engine"
rm -rf "$app"
mkdir -p "$out/MacOS" "$engine/bin" "$engine/desktop" icons/modelcfg.iconset
cp target/release/modelcfg-desktop "$out/MacOS/modelcfg"
cp "$(node -p 'process.execPath')" "$engine/bin/node"
cp ../{package.json,core.js,server.js,LICENSE} "$engine/"
cp -R ../src "$engine/"
cp launcher clients.mjs engine.mjs "$engine/desktop/"
chmod +x "$engine/desktop/launcher"
cp ../bin/cli.js "$engine/bin/"
mkdir -p "$engine/site"
cp -R ../site/app "$engine/site/"
test -s "$engine/src/vendor.js"
node_root="$(dirname "$(node -p 'process.execPath')")/.."
if [[ -f "$node_root/LICENSE" ]]; then
  cp "$node_root/LICENSE" "$engine/NODE-LICENSE"
else
  curl -fsSL "https://raw.githubusercontent.com/nodejs/node/$(node -v)/LICENSE" -o "$engine/NODE-LICENSE"
fi
for n in 16 32 128 256 512; do
  base="icons/modelcfg.iconset/icon_${n}x${n}"
  sips -z "$n" "$n" icons/icon.png --out "$base.png" >/dev/null
  sips -z "$((2*n))" "$((2*n))" icons/icon.png --out "$base@2x.png" >/dev/null
done
iconutil -c icns icons/modelcfg.iconset -o "$out/Resources/modelcfg.icns"
version=$(node -p "require('../package.json').version")
cat > "$out/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.gavindev.modelcfg</string>
<key>CFBundleExecutable</key><string>modelcfg</string>
<key>CFBundleName</key><string>modelcfg</string>
<key>CFBundleIconFile</key><string>modelcfg</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$version</string>
<key>CFBundleVersion</key><string>$version</string>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>LSUIElement</key><true/>
</dict></plist>
PLIST
plutil -lint "$out/Info.plist"
codesign --force --sign - "$engine/bin/node"
codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"
fixture=$(mktemp -d)
trap 'rm -rf "$fixture"' EXIT
export MODELCFG_HOME="$fixture"
echo '{"route":"state","method":"GET"}' | "$engine/bin/node" "$engine/desktop/engine.mjs" | node -e '
  const r=JSON.parse(require("fs").readFileSync(0,"utf8"));
  if(r.status!==200||!r.body.agents.some(a=>a.id==="copilot"))process.exit(1)'
"$engine/bin/node" "$engine/bin/cli.js" --version | grep -Fx "modelcfg@$version"
stage=$(mktemp -d)
trap 'rm -rf "$fixture" "$stage"' EXIT
ditto "$app" "$stage/modelcfg.app"
ln -s /Applications "$stage/Applications"
dmg="dist/modelcfg-macos-$(uname -m).dmg"
hdiutil create -ov -volname modelcfg -srcfolder "$stage" -format UDZO "$dmg"
hdiutil verify "$dmg"
