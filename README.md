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

Dev checkout (Node 22 or 24): `npm ci && npm link`; local Web UI: `modelcfg ui` or `npm start` → `http://127.0.0.1:4517`.

## CLI

No server needed — reads/writes each agent's native config file directly. There is just one command: `modelcfg`.

### Set an agent's model

```bash
modelcfg pi omlx/qwen4               # one-liner (fuzzy provider + model match)
modelcfg pi omlx qwen4               # space-separated works too
modelcfg all omlx/qwen4              # switch installed agents together (fuzzy match)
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
modelcfg key-rm nvidia --purge       # also delete snapshots that may hold it
```

### Providers, models, diagnostics & backups

```bash
modelcfg providers                   # list providers
modelcfg models [provider] [--free]  # list models (--free: only those marked free)
modelcfg test pi                     # live round-trip ping for pi's current provider
modelcfg test nvidia                 # test any provider (pick model interactively)
modelcfg ui [--port 4517] [--open]   # start local Web UI server
modelcfg update                      # self-update (or show brew/scoop/winget upgrade command)
modelcfg add myprov url=.. key=.. label=.. api=.. [wire=responses|chat] [anthropic_url=..]
modelcfg reset openai                # reset a preset provider to factory defaults
modelcfg rm myprov
modelcfg ls                          # current model of every agent
modelcfg backups                     # list .modelcfg.bak original backups
modelcfg restore                     # restore original agent files if unchanged
modelcfg history purge               # delete all snapshots (they can contain keys)
modelcfg ls --json                   # machine-readable JSON (works with ls/providers/keys/models/backups/test)
```

### Profiles

Save the provider and model of every agent under a name and switch back to them together.

```bash
modelcfg profile save work           # record the current assignments
modelcfg profile ls
modelcfg profile diff work           # what would change
modelcfg profile use work            # accepts --dry-run and --revision=<hash>
modelcfg profile rm work
```

Profiles live in `~/.modelcfg/profiles.json` and hold no keys. Agents on a provider modelcfg does
not manage, such as Copilot's GitHub login, are left out and named when you save.

### Aliases and precedence

- Agent aliases: `cc` / `claude-code` → `claude`, `codex-cli` → `codex`, `open-code` → `opencode`, `claw` → `openclaw`
- Dispatch order: verbs (`ls` / `keys` / `models` / `ui` / …) win over agent names; a shadowed agent prints a warning at startup
- Compat verbs: `use <agent> <p>/<m>`, `use-all <p>/<m>`, `ps` (`providers`)

## Review a switch

Run `modelcfg doctor` to check installed agent versions and configuration paths.
A verified version passed an isolated configuration test. Your provider still
needs to support the agent's protocol. Use `modelcfg test` for a live API request.

```sh
modelcfg doctor --json
modelcfg diff all omlx/qwen4
modelcfg all omlx/qwen4 --dry-run --json
modelcfg all omlx/qwen4 --revision=<hash-from-preview>
modelcfg history
modelcfg undo
modelcfg restore <snapshot-id> --dry-run
```

Replace angle-bracket placeholders with actual values. A preview reports file
names, operations and field paths. It hides values and writes no config or
snapshot. Model discovery can contact your selected endpoint.

- **Verified** versions accept a direct switch.
- **Unverified** versions in a supported family require a reviewed revision.
  Repeat the preview if the plan changes. You can also review it in the UI.
- **Missing** agents are skipped by `all`. Use `--include-missing` only for explicit
  provisioning. Unknown versions, incompatible layouts and invalid files block the batch.
- **Isolated** mode redirects all paths into `MODELCFG_HOME` and skips native
  tool detection for test fixtures. Point it only at a disposable directory.

## macOS desktop preview

[Build the menu bar app](desktop/README.md) to switch models, preview
configuration changes and open the full dashboard without a browser.
This preview is separate from the CLI packages.

## Web UI

Run `modelcfg ui --open`. Choose an agent or **Switch all**, pick a provider,
type or select a model, then **Review** and **Apply changes**. **Providers**
manages endpoints, credentials and protocols. **History** offers snapshot
restore and undo. **Diagnostics** displays config paths and version status.
The server accepts loopback hosts only. Forward the port over SSH for remote use.

On phones, tap an agent to open the switcher at the bottom of the screen.
Use the arrow in **Model** to see every detected model or type a custom ID.
Cancel **Review** to keep editing. Closing the switcher leaves the configuration unchanged.

![Agent list and model switcher](docs/screenshot.png)

[Mobile dark theme](docs/mobile.png) · [Mobile switcher](docs/mobile-switch.png)

The [hosted demo](https://modelcfg.gavindev.com/app/)
uses simulated providers and never asks for credentials.

## Managed agents

| Agent | Config written |
|---|---|
| pi | `~/.pi/agent/settings.json` (`defaultProvider`/`defaultModel`) + `models.json` + `models-store.json` + `auth.json` |
| Codex CLI | `~/.codex/config.toml` (`model` + `model_provider` + `[model_providers.*]`) |
| OpenCode | JSON or JSONC in `~/.config/opencode`, with v1 `provider.*` or v2 `providers.*` |
| Hermes | `~/.hermes/config.yaml` (`model` block) + `auth.json` credential pool |
| Claude Code | `~/.claude/settings.json` (`model`; third-party via `ANTHROPIC_BASE_URL`, `ANTHROPIC_MODEL`, `ANTHROPIC_DEFAULT_HAIKU_MODEL` and a token) |
| GitHub Copilot CLI | `~/.copilot/settings.json` and `providers.json` (respects `COPILOT_HOME` and `COPILOT_PROVIDERS_CONFIG`) |
| Qwen Code | `~/.qwen/settings.json` (model, protocol and provider-specific environment key) |
| OpenClaw | Path reported by `openclaw config file` (`agents.defaults.model.primary` + `models.providers`) |

Use `modelcfg copilot omlx/qwen4 --dry-run` or `modelcfg qwen ollama/qwen3`.
Aliases are `copilot-cli` and `qwen-code`. Restart the CLI after switching.
Session flags, environment settings and project overrides can take precedence.
These adapters configure API endpoints, not Copilot subscriptions or Qwen account logins.
Copilot uses a `modelcfg-` provider namespace. Qwen uses a dedicated
`MODELCFG_QWEN_…` variable in user settings to avoid sharing a global API key.
When provided, API keys are copied as plaintext to these private configuration
files. Keep them and backups private. Existing conflicting routes are rejected.
Use a new provider ID when changing an endpoint with previously saved routes.

## Snapshot and recovery behavior

Changes are planned in memory under a writer lock. Each file is replaced
atomically after conflict checks. The journal in `~/.modelcfg/history` records the
previous bytes, existence, mode, hashes, field paths and detected versions.
A failed write or verification rolls back matching files. An interrupted write
is recovered at the next mutation. A file changed independently during recovery
is protected and requires manual review. Another process can observe intermediate
files during a batch. Avoid editing the same files concurrently.

`undo` reverses the most recent transaction, including provider edits.
`restore ID` restores the files touched by that snapshot to their previous state.
`restore` returns agent files to the first recorded state, including removal of
files created by modelcfg. Legacy `.modelcfg.bak` files without tracked hashes
require preview and revision confirmation. Review changes before restoring old
snapshots, especially after a major agent upgrade.

**Secrets** may be present in agent files, backups, state and history in plain
text. Keep these private. New private files use mode 0600 on Unix. Windows
uses the parent directory's access controls. Key cleanup tracks the values
written by this release and skips independent edits. Older untracked copies and
historical snapshots may still contain keys. Rotate a revoked key at its provider.
Restoring a snapshot can restore a previous credential.

## Protocols

Agents speak different APIs, so modelcfg checks that a provider serves the one
an agent needs. Codex needs OpenAI Responses and Claude Code needs Anthropic
Messages. `all` leaves incompatible agents unchanged and says why.

| Provider | Chat Completions | Responses | Anthropic Messages |
|---|---|---|---|
| Ollama, LM Studio, omlx, custom endpoints | yes | yes | yes, at the address without `/v1` |
| Anthropic | | | yes |
| OpenAI | yes | yes | |
| DeepSeek, MiniMax | yes | yes | yes, at `/anthropic` |
| NVIDIA NIM, Google Gemini, Cerebras, Mistral | yes | | |
| Groq | yes | yes | |
| OpenRouter | yes | yes | yes |
| Kilo Gateway | yes | yes | yes |
| OpenAI Codex (OAuth) | | yes (Codex and pi only) | |

Custom endpoints are assumed to serve all three. Narrow that with
`wire=chat` or `wire=responses`, and set `anthropic_url=` when the Anthropic
route lives elsewhere. `modelcfg test <agent>` sends a request in that agent's
protocol.

When you point Claude Code at another endpoint without a key, modelcfg writes a
placeholder token so your claude.ai login is not sent there.

## Providers

Built-in presets: Ollama, LM Studio, omlx, Anthropic, OpenAI, DeepSeek, MiniMax, NVIDIA NIM,
Kilo Gateway, OpenRouter, Google Gemini, Groq, Cerebras, Mistral, OpenAI Codex (OAuth). Add/edit/remove via CLI (`modelcfg add`) or the Web UI; state lives
in `~/.modelcfg/state.json`.

- Local services (Ollama / LM Studio / omlx) are health-checked and their model list
  is fetched from `GET /v1/models`.
- Cloud providers need an API key (CLI `modelcfg key` or the Web UI), except Kilo Gateway.
- Kilo Gateway's free models work without an account: `modelcfg claude kilo/kilo-auto/free`.
  Without a key only free models are listed. They are rate limited per IP address, and
  prompts and code may be logged or used for training, so do not send anything confidential.

- OpenRouter, Google Gemini, Groq, Cerebras and Mistral have a free tier but need a key from the
  provider. Limits change; check the provider's site. Beyond OpenRouter's `:free` models, a
  request can be billed if your account has billing enabled. modelcfg never switches to a paid model by itself.

## Local HTTP API

```
GET    /api/state                    # providers (masked keys) + current model per agent + backup count
GET    /api/models/:providerId       # model list (5m cache; ?refresh=1 forces re-fetch, ?free=1 only free models)
PUT    /api/providers/:id            # create/update provider (omit key to keep existing)
POST   /api/providers/:id/reset      # reset built-in preset to defaults
DELETE /api/providers/:id
POST   /api/agents/:agentId/switch   # {provider, model} (use agentId="all" for all agents)
POST   /api/test                     # {provider, model} or {agent} → live latency + reply
GET    /api/backups                  # list .modelcfg.bak files
POST   /api/history/purge            # delete all snapshots
GET    /api/profiles                 # saved profiles
PUT    /api/profiles/:name           # save current assignments, or {agents}
GET    /api/profiles/:name/diff
POST   /api/profiles/:name/use       # {dryRun, revision}
DELETE /api/profiles/:name
GET    /api/doctor                   # refresh version and config checks
GET    /api/history                  # redacted summaries
POST   /api/restore                  # {id, dryRun, revision} with optional id
```

For switches and restores, send `dryRun: true` first. Include the returned
`revision` with the same request and `dryRun: false` to commit it. Recompute
the plan on HTTP 409.

## Tracking upstream releases

[Agent compatibility](.github/workflows/upstream.yml) checks stable
releases hourly at minute 17 UTC. New or unverified targets trigger the full
matrix. The 09:17 UTC and manual runs always test the full matrix. Discovery
and schema downloads retry transient errors three times. Incomplete runs
leave the verified list unchanged and update a shared tracking issue. Each agent runs in a separate Linux job at its
latest, previous and configured baseline versions, with duplicate versions removed.
See [the registry](src/compatibility/registry.js) and [recorded passes](src/compatibility/verified.js).

The job runs the installed CLI against a disposable configuration, validates
Codex and Pi against release-tagged schemas and checks rollback. Local runtime
validation uses the managed-field contracts plus native OpenClaw validation.
These checks cover configuration acceptance. They do not run paid inference,
test every login mechanism or guarantee every provider/model combination.

On main, a separate reporting job proposes exact-version changes via PR and
opens or updates a compatibility issue on failure. It needs GitHub Actions
permission to create pull requests. If PR creation fails, the issue points to
the proposed branch. Adapter changes require review and a new release.
Already installed copies use their bundled compatibility list until upgraded.

### Optional AI repair and patch releases

Both features default to off. In repository Settings → Secrets and variables →
Actions, set the following independently. Never put credentials in Variables.

| Kind | Name | Purpose |
| --- | --- | --- |
| Secret | `OPENAI_API_KEY` | Dedicated OpenAI API project key for the proposal step only |
| Variable | `MODELCFG_AI_REPAIR` | Set to `true` to allow paid repair requests |
| Variable | `MODELCFG_PATCH_RELEASE` | Set to `true` to publish eligible human-merged bot changes |

The repair workflow processes at most one eligible failed configuration job
per failed scheduled or manual main run. It skips discovery, installation and
schema-download failures. It sends the last 5,000 characters of the public CI
job log, release notes, adapter, format helpers, previous regression test and
probe source to GPT-6.3 Astra with storage disabled. Keep secrets out of CI logs.
The generated adapter and regression test run in a separate read-only job
without the API key. Only passing candidates get a PR. Inspect the entire
diff, including test code, before merging. No automated approval or merge.

The budget ledger lives on `automation/repair-budget`. Do not delete or edit it.
A reservation is made before each call, including calls that fail. Subsequent
failed upstream runs can try again up to three total calls per agent/version,
with 15 calls across the repository per UTC month. Existing repair branches
block new proposals for that version. With a 30,000-byte prompt limit and
9,000 output tokens at standard $8/$40 per million tokens, the estimated
ceiling before protocol overhead is $0.60 per call, $1.80 per target and
$9 per month. These are conservative estimates at those rates, not billing
limits. Review pricing before enabling. Disable the variable to stop new runs.

After a human merges a same-repository GitHub Actions PR that only changes
the verified list or one adapter and its matching test, the release workflow
reruns platform checks. It requires the merge to remain the main tip and
the repository to permit the workflow's atomic version commit and tag push.
Branch rules are respected. The workflow dispatches npm, Windows/GitHub
Release jobs on the tag. Check each publisher separately.
The Homebrew tap and Scoop bucket each pull the latest release on their own
schedule and install it before publishing. If permissions or concurrent changes
block a release, inspect the run before retrying.
Website, docs and ordinary contributor PRs do not trigger this workflow's
publish steps.

## Development & Testing

```bash
npm ci              # build the bundled parsers from pinned development tools
npm test            # isolated node:test suite
npm start           # start local Web UI server on http://127.0.0.1:4517
npm run build:sea   # bundle the CLI into bundle.cjs for Windows SEA
```

## License

MIT

## Optional usage reporting

Usage reports are off by default. Run `modelcfg telemetry status`, `modelcfg telemetry on`
or `modelcfg telemetry off`. Opted-in clients attempt one version-only report per
UTC day. CI, dry runs and nonempty `DO_NOT_TRACK` or `MODELCFG_NO_TELEMETRY`
skip reporting. The npm update notice is independent. See [privacy](https://modelcfg.gavindev.com/privacy/).

### Operator setup

Deploy the Worker with the SQLite Durable Object migration in wrangler.jsonc.
Set a unique random 10–128 character printable ASCII password (no spaces) via
`npx wrangler secret put STATS_PASSWORD`. Never commit the value. Visit
`https://modelcfg.gavindev.com/admin/usage` over HTTPS with username `admin`
in a private window. Close the window to clear cached HTTP Basic credentials.
Without the secret the page returns 404. Do not cache the admin route.
Counts start on deployment and are approximate. Public reports can be forged.
Consider a Cloudflare rate limit on POST /api/usage. Only daily totals are stored
by the counter. Worker request logs have separate settings and retention.
