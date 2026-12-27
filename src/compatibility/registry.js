// Version floors are test targets. Only exact versions from successful probes
// may be listed in verified. Never infer compatibility from a package update.
export const registry = {
  copilot:{repo:'github/copilot-cli',npm:'@github/copilot',floor:'1.0.128'},
  qwen:{repo:'QwenLM/qwen-code',npm:'@qwen-code/qwen-code',floor:'0.31.1'},
  pi:{repo:'earendil-works/pi',npm:'@earendil-works/pi-coding-agent',floor:'1.11.0'},
  codex:{repo:'openai/codex',npm:'@openai/codex',floor:'0.120.0'},
  opencode:{repo:'anomalyco/opencode',npm:'opencode-ai',floor:'1.2.27'},
  hermes:{repo:'NousResearch/hermes-agent',floor:'1.1.0'},
  claude:{repo:'anthropics/claude-code',npm:'@anthropic-ai/claude-code',floor:'2.1.352'},
  openclaw:{repo:'openclaw/openclaw',npm:'openclaw',floor:'2026.12.18'}
};
