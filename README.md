# modelcfg

[![npm](https://img.shields.io/npm/v/modelcfg?color=6ea8fe)](https://www.npmjs.com/package/modelcfg)
[![npm downloads](https://img.shields.io/npm/dm/modelcfg)](https://www.npmjs.com/package/modelcfg)
[![license](https://img.shields.io/badge/license-MIT-7ee2b8)](LICENSE)
[![site](https://img.shields.io/badge/site-modelcfg.gavindev.com-0b0e14)](https://modelcfg.gavindev.com/)
[![brew](https://img.shields.io/badge/homebrew-tap-blueviolet)](https://github.com/gavinz0228/homebrew-modelcfg)
[![winget](https://img.shields.io/badge/winget-GavinZ0228.modelcfg-0078d4)](https://github.com/microsoft/winget-pkgs/pull/516666)

Switch the LLM provider / model for every coding agent — a local Web UI + CLI. Zero dependencies (Node ≥ 18). Formerly *llm-switcher* — the command is just `modelcfg`.

**→ [modelcfg.gavindev.com](https://modelcfg.gavindev.com/) · [live Web UI demo](https://modelcfg.gavindev.com/app/)**

## Quickstart

```bash
npm i -g modelcfg      # install (or brew / scoop / winget / AUR — see below)
modelcfg                   # interactive: agent → provider → model
modelcfg pi omlx/qwen4     # or one-liner (fuzzy model match)
modelcfg ls                # what is every agent using right now?
```

Web UI: `npm start` → http://localhost:4517

## Install

```bash
npm i -g modelcfg                                        # one command: modelcfg
brew install gavinz0228/modelcfg/modelcfg                # Homebrew tap (needs node)
scoop bucket add modelcfg https://github.com/gavinz0228/scoop-modelcfg && scoop install modelcfg
winget install GavinZ0228.modelcfg                       # pending winget-pkgs#516666
yay -S modelcfg                                          # AUR (pkgbuild/ ready, pending registration)
```

Dev checkout: `npm link`; web UI: `npm start` → http://localhost:4517

## CLI

No server needed — reads/writes the same config files. There is just one command: `modelcfg`.

### Set an agent's model

```bash
modelcfg pi omlx/qwen4               # one-liner (fuzzy model match)
modelcfg pi omlx qwen4               # space-separated works too
modelcfg all deepseek/deepseek-chat  # switch all six agents at once
modelcfg pi                          # interactive: provider → model
modelcfg                             # interactive: agent → provider → model
```

Interactive flow: shows the agent's current config → pick provider (current one is
pre-selected and marked `← current`) → list all models for that provider → write the
config and print the file path. Arrow keys + type-to-filter in a TTY; pipes/scripts
fall back to a numbered list.

### API keys

```bash
modelcfg keys                        # list all providers' keys (masked)
modelcfg key nvidia nvapi-xxx        # set/update a key (prompted if omitted)
modelcfg key-rm nvidia               # clear a key
```

### Providers and models

```bash
modelcfg providers                   # list providers
modelcfg models [provider]           # list models (interactive provider pick if omitted)
modelcfg test pi                     # send a real ping to verify pi's current provider
modelcfg test nvidia                 # test a provider (pick model interactively)
modelcfg update                      # self-update (npm → npm i -g; git/link → git pull)
modelcfg add myprov url=.. key=.. label=.. api=..   # add provider (set is an alias)
modelcfg rm myprov
modelcfg ls                          # current model of every agent
modelcfg backups                     # list .modelcfg.bak backups
modelcfg restore                     # put every config back to its pre-modelcfg state
```

### Aliases and precedence

- Agent aliases: `cc` / `claude-code` → claude, `codex-cli` → codex, `open-code` → opencode, `claw` → openclaw
- Dispatch order: verbs (ls / keys / models / …) win over agent names; a shadowed agent prints a warning at startup
- Compat verbs: `use <agent> <p>/<m>`, `use-all <p>/<m>`

## Web UI

`npm start` → http://localhost:4517: agent cards (current model + provider/model
dropdowns + switch), provider management (click a chip to edit key/URL), health
checks and model fetching.

![modelcfg Web UI](docs/screenshot.png)

Also hosted (demo, state in Cloudflare KV): https://modelcfg.gavindev.com/app/

## Managed agents

| Agent | Config written |
|---|---|
| pi | `~/.pi/agent/settings.json` (defaultProvider/defaultModel) + `models-store.json` + `auth.json` |
| Codex CLI | `~/.codex/config.toml` (`model` + `model_provider` + `[model_providers.*]`) |
| OpenCode | `~/.config/opencode/opencode.json` (`model` + custom provider block) |
| Hermes | `~/.hermes/config.yaml` (model block) + `auth.json` credential pool |
| Claude Code | `~/.claude/settings.json` (`model`; third-party via `ANTHROPIC_BASE_URL`) |
| OpenClaw | `~/.clawdbot/clawdbot.json` (`agents.defaults.model.primary` + `models.providers`) |

Every write is backed up as `<file>.modelcfg.bak`.

## Providers

Presets: Ollama, LM Studio, omlx, Anthropic, OpenAI, DeepSeek, MiniMax, NVIDIA NIM,
OpenAI Codex (OAuth). Add/edit/remove via CLI (`modelcfg add`) or the UI; state lives
in `~/.modelcfg/state.json`.

- Local services (Ollama / LM Studio / omlx) are health-checked and their model list
  is fetched from `GET /v1/models`.
- Cloud providers need an API key (CLI `modelcfg key` or the UI).

## API

```
GET  /api/state                      # providers + current model per agent
GET  /api/models/:providerId         # model list (5 min cache)
PUT  /api/providers/:id              # save provider
DELETE /api/providers/:id
POST /api/agents/:agentId/switch     # {provider, model}
```

## License

MIT
