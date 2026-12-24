# LLM Switcher

给所有 coding agent 一键切换 LLM provider / model 的本地 Web App。零依赖（Node ≥ 18）。

## 启动

```bash
cd ~/Projects/llm-switcher
npm start          # → http://localhost:4517
```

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
