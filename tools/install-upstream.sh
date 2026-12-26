#!/usr/bin/env bash
set -eo pipefail
if [[ "$PACKAGE" == opencode-ai && "$VERSION" == 2.* ]]; then
  archive=opencode-linux-x64.tar.gz
  curl -fsSL "https://github.com/anomalyco/opencode/releases/download/v$VERSION/$archive" -o "$RUNNER_TEMP/$archive"
  echo "${digest#sha256:}  $RUNNER_TEMP/$archive" | sha256sum -c -
  mkdir -p "$RUNNER_TEMP/opencode-bin"
  tar xzf "$RUNNER_TEMP/$archive" -C "$RUNNER_TEMP/opencode-bin"
  echo "$RUNNER_TEMP/opencode-bin" >> "$GITHUB_PATH"
elif [ -n "$PACKAGE" ]; then
  npm install --global "$PACKAGE@$VERSION"
else
  git clone --depth 1 --branch "v$VERSION" https://github.com/NousResearch/hermes-agent.git "$RUNNER_TEMP/hermes"
  uv venv --python 3.14 "$RUNNER_TEMP/venv"
  uv pip install --python "$RUNNER_TEMP/venv/bin/python" -e "$RUNNER_TEMP/hermes"
  echo "$RUNNER_TEMP/venv/bin" >> "$GITHUB_PATH"
fi
