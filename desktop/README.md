# modelcfg for macOS • preview

Open the app to manage agents, providers, history and diagnostics. Close the
dashboard to leave the menu bar switcher running. Click the four bars to
pick an agent, choose a provider and model, review the affected files and
confirm. Use **Open dashboard → History** to review or undo a change.
Right-click the menu bar icon to open the dashboard or quit. Only one
instance runs at a time.

The switcher shows configured agents first. A green dot indicates that the
local models endpoint responded when checked. Hover for details. Refresh to
check again. Visible windows check file metadata every three seconds. Command-line flags, project
settings and already-running sessions can override the displayed defaults.

## Build on a Mac

Use macOS 13 or newer, Xcode command line tools, stable Rust with Cargo and
the official Node.js 24 distribution for your architecture. From the repository root:

```sh
npm ci
bash desktop/build-macos.sh
open desktop/dist/modelcfg.app
```

The archive targets the build Mac’s architecture. Its bundled Node runtime
runs the same configuration engine as the CLI without a local HTTP server.
The preview is ad-hoc signed and has no Apple notarization. Gatekeeper can
block downloaded builds. Prefer building locally for development.

## Safety and testing

- The app shares configuration, credentials and snapshots with the CLI.
  Credentials use the CLI’s existing local file storage. No Keychain migration is included.
- Launching from Finder may omit shell-only environment overrides. Review
  the paths in Diagnostics before applying changes. A terminal launch of
  the executable inherits the terminal environment.
- To experiment with disposable files, quit any running instance and run
  `MODELCFG_HOME="$(mktemp -d)" desktop/dist/modelcfg.app/Contents/MacOS/modelcfg`.
  This isolates configuration files. Provider discovery and explicit connection
  tests can still make network requests.
- `node --test test/desktop.test.js` exercises the private engine protocol.
  `node tools/desktop-check.js` uses Playwright Core with Chrome and a
  simulated Tauri window API to exercise switching and restoration.
  CI launches the assembled application on a Mac with an isolated home.

## Using Desktop alongside npm

Diagnostics reads CLI package metadata in the app's PATH and ~/.local/bin.
It never runs discovered commands. Finder may not see shell-only paths
such as nvm. Compare with `command -v modelcfg` in your shell.
With the app in /Applications and no CLI detected, Diagnostics can create
a symlink at ~/.local/bin/modelcfg. Add ~/.local/bin to PATH if needed.
Remove only that symlink to uninstall the shortcut. It follows upgrades
to the app at the same path. Existing npm commands are never replaced.

Both clients use the same write lock and atomic file replacements when
pointed at the same home. Refresh before retrying a conflict. Schema 1
accepts unversioned state and history. Upgrade older clients before using
a newer data format, since already shipped clients lack this check.

The npm release workflow builds and smoke-tests a DMG for the runner's
architecture. Tag vX.Y.Z must match package.json. Once npm succeeds, the
DMG and checksum are attached to that GitHub Release. PR builds only
upload temporary artifacts. This does not provide Developer ID signing
or notarization.

## Desktop updates

Right-click the menu bar icon and choose **Check for Updates…**. The dashboard
checks on launch and every 24 hours while running. These checks contact
GitHub even with anonymous usage reporting disabled. Previews without a
public key only read release metadata. Install the first build with the
pinned key manually in /Applications/modelcfg.app.

Signed builds use the stable latest.json release feed. Select **Install and
restart** or opt into automatic installation. Automatic mode downloads in
the background and waits for both windows to close and the engine to be
idle. The update replaces the application bundle including its embedded
CLI. It leaves the separate npm installation and user data alone.

### One-time maintainer setup

From a trusted checkout on a Mac with npm and GitHub CLI signed in as a
repository administrator, run `bash desktop/setup-signing.sh` before
tagging the first update-enabled release. Back up ~/.tauri/modelcfg
securely. Losing this key requires manual reinstallation to trust a new key.
Keep signing material out of chat, logs and git. The script sets the
MODELCFG_UPDATE_PUBLIC_KEY Actions variable and TAURI_SIGNING_PRIVATE_KEY
and TAURI_SIGNING_PRIVATE_KEY_PASSWORD Actions secrets. If setup is interrupted,
finish setting missing values from the saved files instead of regenerating.

Only tagged releases use the private key. PR tests use ephemeral keys.
The updater validates signatures and the signed version. This signature
is independent of Apple Developer ID signing and notarization. Before
rolling out, test the previous signed app against the next signed release
on a Mac, including both manual restart and idle auto-install.
