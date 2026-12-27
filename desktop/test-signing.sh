#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
umask 077
"$TAURI_CLI" signer generate --ci -p temporary -w "$work/key" >/dev/null
export MODELCFG_UPDATE_PUBLIC_KEY=$(cat "$work/key.pub")
export TAURI_SIGNING_PRIVATE_KEY=$(cat "$work/key")
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD=temporary
cd "$work"
file=modelcfg-aarch64.app.tar.gz
echo sample >"$file"
"$TAURI_CLI" signer sign --app-version 1.2.3 "$file" >/dev/null
node "$OLDPWD/feed.mjs" 1.2.3 aarch64
if node "$OLDPWD/feed.mjs" 1.2.4 aarch64 2>/dev/null; then exit 1; fi
echo tampered >>"$file"
if node "$OLDPWD/feed.mjs" 1.2.3 aarch64 2>/dev/null; then exit 1; fi
