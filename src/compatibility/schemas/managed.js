// Offline contracts for fields owned by modelcfg. Unknown siblings are preserved.
// The release monitor also checks generated configurations against upstream schemas.
export const schemas={
  pi:[{'defaultProvider':'string','defaultModel':'string'},{providers:'object'},{},{}],
  codex:[{model:'string',model_provider:'string',model_providers:'object'}],
  opencode:[{model:'string',provider:'object',providers:'object'}],
  hermes:[{'model.default':'string','model.provider':'string'},{credential_pool:'object'}],
  claude:[{model:'string',env:'object','env.ANTHROPIC_MODEL':'string','env.ANTHROPIC_BASE_URL':'string'}],
  openclaw:[{'agents.defaults.model':'object','agents.defaults.model.primary':'string','models.providers':'object'}]
};
