#!/bin/bash
# A live child proves that the bundled WebKit page could invoke the Rust bridge.
set -euo pipefail
cd "$(dirname "$0")"
fixture=$(mktemp -d)
export MODELCFG_HOME="$fixture"
./dist/modelcfg.app/Contents/MacOS/modelcfg &
pid=$!
cleanup() {
  kill "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
  rm -rf "$fixture"
}
trap cleanup EXIT
for _ in {1..45}; do
  kill -0 "$pid"
  if pgrep -P "$pid" -f '/engine/bin/node' >/dev/null; then
    sleep 2
    pgrep -P "$pid" -f '/engine/bin/node' >/dev/null
    echo 'Desktop WebView started the bundled engine.'
    exit 0
  fi
  sleep 1
done
echo 'The desktop engine did not launch.' >&2
exit 1
