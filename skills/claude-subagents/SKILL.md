---
name: claude-subagents
description: Delegate coding, review, or research subtasks to the user's separate Claude Code CLI subagents, inspect orchestrator settings, or open the Claude Subagents configuration panel. Use when the user asks to run a task with Claude Code, check Claude CLI status, inspect orchestrator mode/roles, or open the Claude Subagents UI.
---

# Claude Subagents (Bidirectional Gemini ⇄ Claude Pro)

This plugin exposes the user's separately billed **Claude Code CLI** as configurable subagents via MCP tools, AND attaches an `antigravity-gemini` MCP bridge (`server/gemini-bridge.mjs`) so Claude Code can also call Gemini subagents (`pro`, `flash`, `flash_lite`).

## Available Tools

- `open_claude_subagents`: Opens the interactive **Claude Subagents** control panel (`orchestrator`, `config`, `roles`, `runs` tabs).
- `get_orchestrator_config`: Reads the user's active orchestrator mode (`gemini`, `hybrid`, `claude_lead`), Antigravity lead profile, delegation policy (`auto`, `ask`, `manual`), bidirectional bridge status (`allowClaudeToCallGemini`, `geminiSubagentModel`), default coder/reviewer presets, and default Claude model & effort.
- `check_claude_status`: Checks whether `claude` is installed, its version, auth mode, and Gemini bridge readiness.
- `list_claude_presets`: Lists the user's configured subagent roles (including enabled state, model, effort, permission mode, and description).
- `run_claude_subagent`: Runs a headless `claude -p` subagent in a target working directory (`cwd`) using a configured `preset` (or explicit `model`, `effort`, `permission_mode`, `max_turns`, and `session_id`). Automatically attaches `--mcp-config` for `antigravity-gemini` when bidirectional mode is enabled.

## Supported Claude Model Aliases & Effort Tiers

- **Models:** `fable` (Fable 5.2 — Pro credits / Max / Ultra), `opus` (Opus 5.5), `sonnet` (Sonnet 5.5), `haiku` (Haiku 5.5), or a custom model ID.
- **Effort (`--effort`):** `low`, `medium`, `high`, `xhigh` (Extra), `max` (8×+ usage).

## Delegation Guidelines

1. **Read orchestrator & presets first** via `get_orchestrator_config` and `list_claude_presets`.
2. **Pass a clear `cwd`** pointing to the active project root. If `parallelWorktrees` is true and running multiple file-editing Claude subagents in parallel, create separate `git worktree` directories first and pass each worktree path as `cwd`.
3. **In `claude_lead` mode:** Hand the task to `run_claude_subagent` with `claudeLeadModel` / `claudeLeadEffort`; Claude will have `mcp__antigravity-gemini__run_gemini_subagent` available to call Gemini subagents.
4. **Resume sessions when iterating:** Pass `session_id` from a previous `run_claude_subagent` result instead of repeating long context.
