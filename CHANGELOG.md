# Changelog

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
