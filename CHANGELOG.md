# Changelog

## 0.7.0

- Add profiles: `modelcfg profile save work` records the provider and model of every agent, and `profile use work` switches them together. Also in the Web UI and the Mac app.
- Add presets for OpenRouter, Google Gemini, Groq, Cerebras and Mistral, with notes on their free tiers. `modelcfg models openrouter --free` lists only free models.
- Web UI: purge history, and test every configured agent at once from Diagnostics.
- Accept OpenClaw releases from 2027 on, which were reported as incompatible. Compare prerelease versions correctly.
- `modelcfg test hermes` works with endpoints defined in Hermes' `config.yaml`.
- Codex: never replace a hand-written `Authorization` header or send it to another address. Clearing a key no longer leaves an empty table.
- OpenClaw: replace or remove placeholder keys when a provider's address changes.
- `key`, `key-rm`, `models` and `test` report an ambiguous provider prefix instead of `unknown provider`.
- The Web UI's provider editor shows the saved protocol.

## 0.6.0

- Add a Kilo Gateway preset. Its free models need no account or key: `modelcfg claude kilo/kilo-auto/free`. Prompts and code may be logged or used for training.
- Fix switching Hermes to a custom endpoint, which failed with `Unknown provider`.

## 0.2.0

### Safer model switching

- Plan and validate configuration edits before writing. Preserve unrelated settings, reject stale or invalid edits, journal multi-file changes and roll back failed batches.
- Recover interrupted writes, including files created by modelcfg. Protect independent edits during restore.
- Add `doctor`, `diff`, dry runs, reviewed revisions, operation history, snapshot restore and undo. Mask sensitive values in previews and track managed credentials.
- Improve provider connection checks, including the Responses API.

### Redesigned Web UI

- Responsive agent switcher, provider manager, diagnostics, history and review step, with light and dark themes.
- The public demo uses simulated state and does not accept API keys.

### Compatibility and distribution

- Track exact tested versions across Pi, Codex, OpenCode, Hermes, Claude Code and OpenClaw. Daily upstream checks propose registry updates and report incompatible releases.
- Bundle parsers for npm and the Windows executable. Run cross-platform and browser checks before publishing.

Known limitations: unknown or unsupported configurations can block writes; native compatibility tests use isolated Linux homes and do not perform paid inference. Backups and journals may contain secrets. Multi-file updates use rollback and per-file atomic replacement; other processes may see intermediate state. Legacy untracked credentials are not removed automatically.

## Earlier releases

See [GitHub Releases](https://github.com/gavinz0228/modelcfg/releases).
