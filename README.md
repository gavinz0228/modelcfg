# LLM Switcher

给所有 coding agent 一键切换 LLM provider / model 的本地 Web App。零依赖（Node ≥ 18）。

## 启动

```bash
cd ~/Projects/llm-switcher
npm start          # → http://localhost:4517
```

## CLI

不需要起服务，直接读写同一套配置文件：

```bash
llm-switcher                          # 交互：方向键选 agent → provider → model
llm-switcher pi                       # 交互选 pi 的 provider/model
llm-switcher pi omlx/qwen4            # 直接切，模型名模糊匹配
llm-switcher pi deepseek              # 选 provider 后交互选 model
llm-switcher all omlx/qwen4           # 六个 agent 一起切
llm-switcher ls                       # 所有 agent 当前模型
llm-switcher providers                # provider 列表
llm-switcher models omlx              # 拉模型列表
llm-switcher set nvidia key=nvapi-xxx # 新增/更新 provider
llm-switcher rm testprov
```

全局安装：`npm link` 之后可直接 `llm-switcher ...`，别名 `sw` / `llms` 同样可用（如 `sw pi omlx/qwen4`）。

## 管理的 Agent

| Agent | 写入的配置 |
|---|---|
| pi | `~/.pi/agent/settings.json`（defaultProvider/defaultModel）+ `models-store.json` + `auth.json` |
| Codex CLI | `~/.codex/config.toml`（`model` + `model_provider` + `[model_providers.*]`）|
| OpenCode | `~/.config/opencode/opencode.json`（`model` + 自定义 provider 块）|
| Hermes | `~/.hermes/config.yaml`（model 块）+ `auth.json` credential pool |
| Claude Code | `~/.claude/settings.json`（`model`；第三方走 `ANTHROPIC_BASE_URL`）|
| OpenClaw | `~/.clawdbot/clawdbot.json`（`agents.defaults.model.primary` + `models.providers`）|

每次写入前自动备份为 `<file>.llm-switcher.bak`。

## Providers

预设：Ollama、LM Studio、omlx、Anthropic、OpenAI、DeepSeek、MiniMax、NVIDIA NIM。
UI 里可增删改（id / label / base URL / API 类型 / key），存储在 `~/.llm-switcher/state.json`。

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
