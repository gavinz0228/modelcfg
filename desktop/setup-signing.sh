#!/bin/bash
# Run once on the maintainer's Mac, outside CI. Never upload these files to git.
set -euo pipefail
umask 077
repo=gavinz0228/modelcfg
dir="$HOME/.tauri/modelcfg"
key="$dir/updater.key"
gh auth status >/dev/null
if [[ -n $(gh variable list -R "$repo" --json name --jq '.[]|select(.name=="MODELCFG_UPDATE_PUBLIC_KEY")') ]]; then
  echo "Update public key already configured. Refusing replacement." >&2
  exit 1
fi
secrets=$(gh secret list -R "$repo" --json name --jq '.[].name')
if grep -q '^TAURI_SIGNING_PRIVATE_KEY' <<<"$secrets"; then
  echo "Update secrets exist. Refusing replacement." >&2
  exit 1
fi
mkdir -p "$dir"
if [[ -e "$key" || -e "$key.pub" || -e "$dir/password" ]]; then
  echo "Existing signing material found. Keep it and finish setup manually." >&2
  exit 1
fi
openssl rand -hex 32 > "$dir/password"
npm exec --yes --package=@tauri-apps/cli@2.13.1 -- tauri signer generate --ci -p "$(cat "$dir/password")" -w "$key" >/dev/null
gh secret set TAURI_SIGNING_PRIVATE_KEY -R "$repo" < "$key"
gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD -R "$repo" < "$dir/password"
gh variable set MODELCFG_UPDATE_PUBLIC_KEY -R "$repo" --body "$(cat "$key.pub")"
echo "Back up $dir securely before releasing."
