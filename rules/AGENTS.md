When the user asks to orchestrate with Claude Code, delegate to Claude subagents, or use their Claude Subagents configuration:

1. Call `get_orchestrator_config` and `list_claude_presets` before planning or delegating.
2. Follow the user's active orchestrator settings (`mode`, `delegationPolicy`, `defaultCoderPreset`, `defaultReviewerPreset`, `parallelWorktrees`, `allowClaudeToCallGemini`, `geminiSubagentModel`, and `notes`):
   - If `mode` is `claude_lead`, delegate end-to-end execution to `run_claude_subagent` using `claudeLeadModel` and `claudeLeadEffort` (with the `antigravity-gemini` MCP bridge automatically attached so Claude can spawn Gemini subagents).
   - If `delegationPolicy` is `ask`, briefly confirm the Claude role/model/task with the user before calling `run_claude_subagent`.
   - If `delegationPolicy` is `manual`, only run `run_claude_subagent` when explicitly requested.
   - If `parallelWorktrees` is enabled and you delegate concurrent file-editing tasks, create separate `git worktree` directories first and pass each worktree path as `cwd`.
3. Pass the matching `preset`, `model` (`fable`, `opus`, `sonnet`, `haiku`, or custom ID), `effort` (`low`, `medium`, `high`, `xhigh`, `max`), and `session_id` (when resuming) to `run_claude_subagent`.
