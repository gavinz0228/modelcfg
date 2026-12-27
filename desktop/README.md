# modelcfg for macOS • preview

Open the app to manage agents, providers, history and diagnostics. Close the
dashboard to leave the menu bar switcher running. Click the four bars to
pick an agent, choose a provider and model, review the affected files and
confirm. Use **Open dashboard → History** to review or undo a change.
Right-click the menu bar icon to open the dashboard or quit. Only one
instance runs at a time.

The switcher shows configured agents first. A green dot indicates that the
local models endpoint responded when checked. Hover for details. Refresh to
check again. The app does not poll while idle. Command-line flags, project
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
  Credentials use the CLI’s existing local file storage. No Keychain migration
  or automatic application update is included.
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
