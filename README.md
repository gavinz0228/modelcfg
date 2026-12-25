# modelcfg

Switch the LLM provider and model for every coding agent — a zero-dependency CLI + local Web UI (Node ≥ 18). Formerly *llm-switcher* — the command is just `modelcfg`.

**→ [modelcfg.gavindev.com](https://modelcfg.gavindev.com/) · [live Web UI demo](https://modelcfg.gavindev.com/app/) · [llms.txt](https://modelcfg.gavindev.com/llms.txt)**

## Badge Matrix

| Distribution | Runtime & Quality | Project & Demo |
|---|---|---|
| [![npm](https://img.shields.io/npm/v/modelcfg?color=6ea8fe)](https://www.npmjs.com/package/modelcfg) | [![Node >= 18](https://img.shields.io/badge/node-%E2%89%A518-3fb950)](package.json) | [![Site](https://img.shields.io/badge/site-modelcfg.gavindev.com-0b0e14)](https://modelcfg.gavindev.com/) |
| [![npm downloads](https://img.shields.io/npm/dm/modelcfg)](https://www.npmjs.com/package/modelcfg) | [![Zero dependencies](https://img.shields.io/badge/dependencies-0-7ee2b8)](package.json) | [![Web UI demo](https://img.shields.io/badge/demo-Web%20UI-58a6ff)](https://modelcfg.gavindev.com/app/) |
| [![GitHub Release](https://img.shields.io/github/v/release/gavinz0228/modelcfg?color=6ea8fe)](https://github.com/gavinz0228/modelcfg/releases) | [![License MIT](https://img.shields.io/badge/license-MIT-7ee2b8)](LICENSE) | [![GitHub Stars](https://img.shields.io/github/stars/gavinz0228/modelcfg?style=flat)](https://github.com/gavinz0228/modelcfg) |
| [![Homebrew Tap](https://img.shields.io/badge/homebrew-tap-blueviolet)](https://github.com/gavinz0228/homebrew-modelcfg) | [![Scoop Bucket](https://img.shields.io/badge/scoop-bucket-58a6ff)](https://github.com/gavinz0228/scoop-modelcfg) | [![winget](https://img.shields.io/badge/winget-GavinZ0228.modelcfg-0078d4)](https://github.com/microsoft/winget-pkgs/pull/516879) |

## Quickstart

```bash
npm i -g modelcfg      # install (or brew / scoop / winget / AUR — see below)
modelcfg                   # interactive: agent → provider → model
modelcfg pi omlx/qwen4     # or one-liner (fuzzy model match)
modelcfg ls                # what is every agent using right now?
modelcfg ui                # launch the local Web UI on http://127.0.0.1:4517
```

## Install

```bash
npm i -g modelcfg                                        # npm (macOS / Linux / Windows)
brew install gavinz0228/modelcfg/modelcfg                # Homebrew tap
scoop bucket add modelcfg https://github.com/gavinz0228/scoop-modelcfg && scoop install modelcfg
winget install GavinZ0228.modelcfg                       # pending winget-pkgs#516879
yay -S modelcfg                                          # AUR (pkgbuild/ ready, pending registration)
```

Dev checkout: `npm link`; local Web UI: `modelcfg ui` or `npm start` → `http://127.0.0.1:4517`.

## CLI

No server needed — reads/writes each agent's native config file directly. There is just one command: `modelcfg`.

### Set an agent's model

```bash
modelcfg pi omlx/qwen4               # one-liner (fuzzy provider + model match)
modelcfg pi omlx qwen4               # space-separated works too
modelcfg all omlx/qwen4              # switch all six agents at once (fuzzy match)
modelcfg pi                          # interactive: provider → model
modelcfg                             # interactive: agent → provider → model
```

Interactive flow: shows the agent's current config → pick provider (current one is
pre-selected and marked `← current`) → list live models for that provider → write the
config and print the file path. Arrow keys + type-to-filter in a TTY; pipes/scripts
fall back to a numbered list.

### API keys

```bash
modelcfg keys                        # list all providers' keys (masked)
modelcfg key nvidia nvapi-xxx        # set/update a key (prompted if omitted)
modelcfg key-rm nvidia               # clear a key
```

### Providers, models, diagnostics & backups

```bash
modelcfg providers                   # list providers
modelcfg models [provider]           # list models (interactive provider pick if omitted)
modelcfg test pi                     # live round-trip ping for pi's current provider
modelcfg test nvidia                 # test any provider (pick model interactively)
modelcfg ui [--port 4517] [--open]   # start local Web UI server
modelcfg update                      # self-update (or show brew/scoop/winget upgrade command)
modelcfg add myprov url=.. key=.. label=.. api=.. [wire=responses|chat]
modelcfg reset openai                # reset a preset provider to factory defaults
modelcfg rm myprov
modelcfg ls                          # current model of every agent
modelcfg backups                     # list .modelcfg.bak original backups
modelcfg restore                     # put every config back to its pre-modelcfg state
modelcfg ls --json                   # machine-readable JSON (works with ls/providers/keys/models/backups/test)
```

### Aliases and precedence

- Agent aliases: `cc` / `claude-code` → `claude`, `codex-cli` → `codex`, `open-code` → `opencode`, `claw` → `openclaw`
- Dispatch order: verbs (`ls` / `keys` / `models` / `ui` / …) win over agent names; a shadowed agent prints a warning at startup
- Compat verbs: `use <agent> <p>/<m>`, `use-all <p>/<m>`, `undo` (`restore`), `ps` (`providers`)

## Web UI

`modelcfg ui` (or `npm start`) → `http://127.0.0.1:4517`:
- **Provider chips** with live health status (`online` model count, `no key`, `offline`/`timeout`), click to edit URL/key, test connection, reset preset, or delete
- **`all →` batch bar** to switch all six agents in one click
- **Agent cards** with searchable model comboboxes (filter live or enter custom IDs), inline live `Test` ping with latency, cache-busting model refresh, and a **Restore** dialog for `.modelcfg.bak` backups

![modelcfg Web UI](docs/screenshot.png)

Also hosted (simulated read-only demo — no real API keys or KV storage): https://modelcfg.gavindev.com/app/

## Managed agents

| Agent | Config written |
|---|---|
| pi | `~/.pi/agent/settings.json` (`defaultProvider`/`defaultModel`) + `models.json` + `models-store.json` + `auth.json` |
| Codex CLI | `~/.codex/config.toml` (`model` + `model_provider` + `[model_providers.*]`) |
| OpenCode | `~/.config/opencode/opencode.json` (`model` + `provider.*` block) |
| Hermes | `~/.hermes/config.yaml` (`model` block) + `auth.json` credential pool |
| Claude Code | `~/.claude/settings.json` (`model`; third-party via `ANTHROPIC_BASE_URL` with `/v1` stripped + `ANTHROPIC_MODEL`) |
| OpenClaw | `~/.clawdbot/clawdbot.json` (`agents.defaults.model.primary` + `models.providers`) |

Every first write to a config file saves a `<file>.modelcfg.bak` backup of the original pre-modelcfg file so `modelcfg restore` can always roll back cleanly.

## Providers

Built-in presets: Ollama, LM Studio, omlx, Anthropic, OpenAI, DeepSeek, MiniMax, NVIDIA NIM,
OpenAI Codex (OAuth). Add/edit/remove via CLI (`modelcfg add`) or the Web UI; state lives
in `~/.modelcfg/state.json`.

- Local services (Ollama / LM Studio / omlx) are health-checked and their model list
  is fetched from `GET /v1/models`.
- Cloud providers need an API key (CLI `modelcfg key` or the Web UI).

## Local HTTP API

```
GET    /api/state                    # providers (masked keys) + current model per agent + backup count
GET    /api/models/:providerId       # model list (5m cache; ?refresh=1 forces re-fetch)
PUT    /api/providers/:id            # create/update provider (omit key to keep existing)
POST   /api/providers/:id/reset      # reset built-in preset to defaults
DELETE /api/providers/:id
POST   /api/agents/:agentId/switch   # {provider, model} (use agentId="all" for all agents)
POST   /api/test                     # {provider, model} or {agent} → live latency + reply
GET    /api/backups                  # list .modelcfg.bak files
POST   /api/restore                  # restore all original configs
```

## Development & Testing

```bash
npm test            # run zero-dependency node:test suite (isolated via MODELCFG_HOME)
npm start           # start local Web UI server on http://127.0.0.1:4517
npm run build:sea   # bundle core.js + bin/cli.js into bundle.mjs for Windows SEA
```

## License

MIT
