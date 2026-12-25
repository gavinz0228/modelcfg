# modelcfg

给所有 coding agent 一键切换 LLM provider / model 的本地 Web App + CLI。零依赖（Node ≥ 18）。原名 llm-switcher。

## Quickstart

```bash
npm i -g modelcfg      # 安装（或 brew / scoop / winget，见下）
llms                   # 交互选 agent → provider → model
llms pi omlx/qwen4     # 或直接一行切（模型名模糊匹配）
llms ls                # 看所有 agent 当前用什么
```

Web UI：`npm start` → http://localhost:4517

## 安装

```bash
npm i -g modelcfg          # → 命令 modelcfg / llms / llm-switcher
brew install gavinz0228/modelcfg/modelcfg   # Homebrew tap（依赖 node）
scoop bucket add modelcfg https://github.com/gavinz0228/scoop-modelcfg && scoop install modelcfg
winget install GavinZ0228.modelcfg          # PR microsoft/winget-pkgs#516666 合并后
yay -S modelcfg                             # AUR（pkgbuild/ 已备好，待推）
```

开发 checkout：`npm link`；起 Web UI：`npm start` → http://localhost:4517

## CLI

不需要起服务，直接读写同一套配置文件。`modelcfg` / `llms` / `llm-switcher` 三个命令等价。

### 给 agent 设模型

```bash
modelcfg pi omlx/qwen4               # 一行切（模型名模糊匹配）
modelcfg pi omlx qwen4               # 空格分隔也行
modelcfg all deepseek/deepseek-chat  # 六个 agent 一起切
modelcfg pi                          # 交互：provider → model
modelcfg                             # 交互：agent → provider → model
```

交互流：先显示该 agent 当前配置 → 选 provider（当前项标 `← current` 并预选）→
列出该 provider 全部模型供选 → 写配置并打印文件路径。
TTY 里方向键 + 输入过滤；管道/脚本里自动回退编号列表。

### API keys

```bash
modelcfg keys                        # 列所有 provider 的 key（掩码）
modelcfg key nvidia nvapi-xxx        # 设/更新 key（不给值则交互输入）
modelcfg key-rm nvidia               # 清除 key
```

### Providers 与模型

```bash
modelcfg providers                   # provider 列表
modelcfg models [provider]           # 列模型（不给 provider 则交互选）
modelcfg test pi                     # 真发一条 ping 验证 pi 当前配置
modelcfg test nvidia                 # 测 provider（交互选 model）
modelcfg update                      # 自我更新（npm 装→npm i -g；git/link 开发装→git pull）
modelcfg add myprov url=.. key=.. label=.. api=..   # 新增 provider（set 同义）
modelcfg rm myprov
modelcfg ls                          # 所有 agent 当前模型
```

### 别名与优先级

- Agent 别名：`cc` / `claude-code` → claude，`codex-cli` → codex，`open-code` → opencode，`claw` → openclaw
- 派发顺序：动词（ls / keys / models / …）优先于 agent 名；撞名时启动会打印警告
- 兼容旧动词：`use <agent> <p>/<m>`、`use-all <p>/<m>`

## Web UI

`npm start` → http://localhost:4517：agent 卡片（当前模型 + provider/model 下拉 + 切换）、
provider 管理（点 chip 编辑 key/URL）、健康检查与模型拉取。

![modelcfg Web UI](docs/screenshot.png)

## 管理的 Agent

| Agent | 写入的配置 |
|---|---|
| pi | `~/.pi/agent/settings.json`（defaultProvider/defaultModel）+ `models-store.json` + `auth.json` |
| Codex CLI | `~/.codex/config.toml`（`model` + `model_provider` + `[model_providers.*]`）|
| OpenCode | `~/.config/opencode/opencode.json`（`model` + 自定义 provider 块）|
| Hermes | `~/.hermes/config.yaml`（model 块）+ `auth.json` credential pool |
| Claude Code | `~/.claude/settings.json`（`model`；第三方走 `ANTHROPIC_BASE_URL`）|
| OpenClaw | `~/.clawdbot/clawdbot.json`（`agents.defaults.model.primary` + `models.providers`）|

每次写入前自动备份为 `<file>.modelcfg.bak`。

## Providers

预设：Ollama、LM Studio、omlx、Anthropic、OpenAI、DeepSeek、MiniMax、NVIDIA NIM、OpenAI Codex (OAuth)。
CLI（`modelcfg add`）或 UI 里可增删改（id / label / base URL / API 类型 / key），存储在 `~/.modelcfg/state.json`。

- 本地服务（Ollama / LM Studio / omlx）会自动 `GET /v1/models` 拉模型列表 + 健康检查（绿点/红点）。
- 云端 provider 需要在 UI 里填 API key（或改 `state.json`）。

## API

```
GET  /api/state                      # providers + 各 agent 当前模型
GET  /api/models/:providerId         # 模型列表（5 分钟缓存）
PUT  /api/providers/:id              # 保存 provider
DELETE /api/providers/:id
POST /api/agents/:agentId/switch     # {provider, model}
```
