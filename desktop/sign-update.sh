#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/dist"
: "${MODELCFG_UPDATE_PUBLIC_KEY:?Update public key missing}"
: "${TAURI_SIGNING_PRIVATE_KEY:?Update signing key missing}"
version=$(node -p "require('../../package.json').version")
arch=$(uname -m)
if [[ $arch == arm64 ]]; then arch=aarch64; fi
file="modelcfg-$arch.app.tar.gz"
COPYFILE_DISABLE=1 tar -czf "$file" modelcfg.app
"$TAURI_CLI" signer sign --app-version "$version" "$file" >/dev/null
node ../feed.mjs "$version" "$arch"
