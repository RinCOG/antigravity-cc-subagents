# Antigravity Claude Code Subagents (`antigravity-cc-subagents`)

Run your separate **Claude Code CLI** (Claude Pro / Max / Ultra subscription or Anthropic API key) as configurable subagents inside **Google Antigravity**, with a built-in native UI panel and bidirectional **Gemini ⇄ Claude** orchestration.

## Features
- **Native Antigravity UI Panel:** Opens full-page from the **Left Sidebar**, side-by-side in the **Side Pane (`+`)**, and renders **inline run cards** in chat.
- **Orchestrator Tab:** Choose between **Hybrid**, **Gemini Orchestrator**, and **Claude Lead**, set your **Delegation Policy** (`Auto`, `Ask First`, `Manual Only`), default Coder/Reviewer roles, **Parallel Git Worktrees**, and **Bidirectional Bridge (Claude → Gemini)**.
- **All Claude Models & Effort Tiers:** Select **Fable 5.2** (`fable`), **Opus 5.5** (`opus`), **Sonnet 5.5** (`sonnet`), **Haiku 5.5** (`haiku`), or a custom model ID, paired with **Low**, **Medium**, **High**, **Extra** (`xhigh`), or **Max** (`max`) effort.
- **Roles & Run History:** Customize reusable subagent presets and inspect past runs with resumable `session_id`s.

## Installation
1. Clone this repository into your global Antigravity plugins directory:
   - **Windows:**
     ```powershell
     git clone https://github.com/RinCOG/antigravity-cc-subagents.git "$env:USERPROFILE\.gemini\config\plugins\antigravity-cc-subagents"
     ```
   - **macOS / Linux:**
     ```bash
     git clone https://github.com/RinCOG/antigravity-cc-subagents.git ~/.gemini/config/plugins/antigravity-cc-subagents
     ```
2. Install dependencies inside the plugin directory:
   ```bash
   cd ~/.gemini/config/plugins/antigravity-cc-subagents
   npm install
   ```
3. Install & sign into **Claude Code CLI** (if you haven't already):
   ```bash
   npm install -g @anthropic-ai/claude-code
   claude
   ```
   *(Sign in with your Claude Pro / Max / Ultra account, then type `/exit`.)*
4. Open **Antigravity** — **Claude Subagents** appears automatically in the **Left Sidebar** and **Side Pane (`+`)**.

## Security & Privacy
- **100% local execution:** Both MCP servers run strictly over local stdio with zero open network ports and zero telemetry.
- **Credentials stay local & isolated:** Your Claude login stays in `~/.claude`; plugin settings and run logs are stored outside the plugin repository in Antigravity's per-plugin data directory (`${PLUGIN_DATA}/state.json`, written with owner-only `0600` permissions on POSIX).
- **Masked API keys & transient bridge cleanup:** Optional Anthropic API keys are never returned to the model or UI, prompts are passed over `stdin` (avoiding shell injection), and temporary MCP bridge configs are deleted immediately after each run.
