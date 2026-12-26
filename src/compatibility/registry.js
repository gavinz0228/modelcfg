// Version floors are test targets. Only exact versions from successful probes
// may be listed in verified. Never infer compatibility from a package update.
export const registry = {
  pi:{repo:'earendil-works/pi',npm:'@earendil-works/pi-coding-agent',floor:'1.12.0'},
  codex:{repo:'openai/codex',npm:'@openai/codex',floor:'0.180.0'},
  opencode:{repo:'anomalyco/opencode',npm:'opencode-ai',floor:'2.6.7'},
  hermes:{repo:'NousResearch/hermes-agent',floor:'1.1.1'},
  claude:{repo:'anthropics/claude-code',npm:'@anthropic-ai/claude-code',floor:'2.1.358'},
  openclaw:{repo:'openclaw/openclaw',npm:'openclaw',floor:'2026.12.21'}
};
