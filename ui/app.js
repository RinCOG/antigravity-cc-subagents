import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";

const app = new App({ name: "Claude Subagents", version: "1.2.0" }, {});

const EFFORT_CATALOG = [
  { id: "low", label: "Low", badge: "", hint: "Fastest & lightest reasoning for quick edits or simple queries." },
  { id: "medium", label: "Medium", badge: "Recommended", hint: "Balanced reasoning depth and usage speed for everyday tasks." },
  { id: "high", label: "High", badge: "", hint: "Deeper multi-step reasoning for debugging and careful refactors." },
  { id: "xhigh", label: "Extra", badge: "", hint: "Extended reasoning tokens for tough cross-file problems." },
  { id: "max", label: "Max", badge: "8×+ usage", warn: true, hint: "Maximum reasoning depth; uses limits significantly faster." },
];

const ORCH_MODES = [
  {
    id: "hybrid",
    title: "Hybrid (Recommended)",
    desc: "Gemini plans & verifies builds; Claude roles implement & review.",
  },
  {
    id: "gemini",
    title: "Gemini Orchestrator",
    desc: "Gemini leads everything and delegates targeted tasks to Claude on demand.",
  },
  {
    id: "claude_lead",
    title: "Claude Lead",
    desc: "Antigravity hands end-to-end execution to your chosen Lead Claude model.",
  },
];

const GEMINI_PROFILES = [
  "Gemini 4 Neon (High)",
  "Gemini 4 Neon (Medium)",
  "Gemini Pro",
  "Gemini Flash",
  "Active Antigravity Model",
];

const GEMINI_TIERS = [
  { id: "pro", label: "Gemini Pro" },
  { id: "flash", label: "Gemini Flash" },
  { id: "flash_lite", label: "Gemini Flash Lite" },
];

const uiState = {
  view: "dashboard",
  activeTab: "orchestrator",
  loading: true,
  toast: "",
  toastKind: "info",
  editingPresetId: null,
  showNewPresetForm: false,
  showCustomModel: false,
  data: null,
  runCard: null,
  capabilities: {},
};

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function modelLabel(id, catalog) {
  const hit = (catalog || []).find((m) => m.id === id);
  return hit ? hit.label : id || "sonnet";
}

function effortLabel(id) {
  const hit = EFFORT_CATALOG.find((e) => e.id === id);
  return hit ? hit.label : id || "Medium";
}

function orchModeLabel(id) {
  const hit = ORCH_MODES.find((m) => m.id === id);
  return hit ? hit.title.replace(" (Recommended)", "") : "Hybrid";
}

function geminiTierLabel(id) {
  const hit = GEMINI_TIERS.find((t) => t.id === id);
  return hit ? hit.label : "Gemini Flash";
}

function showToast(msg, kind = "info") {
  uiState.toast = msg;
  uiState.toastKind = kind;
  render();
  setTimeout(() => {
    if (uiState.toast === msg) {
      uiState.toast = "";
      render();
    }
  }, 2400);
}

async function copyText(text, btn) {
  let ok = false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      ok = true;
    }
  } catch {
    ok = false;
  }
  if (!ok) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    document.body.removeChild(ta);
  }
  if (btn) {
    const prev = btn.textContent;
    btn.textContent = ok ? "Copied" : "Failed";
    setTimeout(() => {
      btn.textContent = prev;
    }, 1400);
  }
}

async function callAppTool(name, args = {}) {
  const res = await app.callServerTool({ name, arguments: args });
  if (res && res.structuredContent) {
    return res.structuredContent;
  }
  return null;
}

function applyPayload(sc) {
  if (!sc || typeof sc !== "object") return;
  uiState.loading = false;
  if (sc.view === "run_card" && sc.run) {
    uiState.view = "run_card";
    uiState.runCard = sc.run;
  } else {
    uiState.view = "dashboard";
    uiState.data = sc;
    if (sc.initialTab && ["orchestrator", "config", "roles", "runs"].includes(sc.initialTab)) {
      uiState.activeTab = sc.initialTab;
    }
  }
  render();
}

function applyHostCtx(ctx) {
  if (!ctx) return;
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
}

function buildOrchestratorPrompt(data) {
  const orch = data.orchestrator || {};
  const cfg = data.config || {};
  const catalog = data.modelCatalog || [];
  const enabled = (data.presets || []).filter((p) => p.enabled);
  return [
    `Use my saved Claude Subagents orchestrator setup:`,
    `- Mode: ${orchModeLabel(orch.mode)} (${orch.geminiProfile || "Gemini 4 Neon (High)"})`,
    orch.mode === "claude_lead"
      ? `- Claude Lead: ${modelLabel(orch.claudeLeadModel, catalog)} (${effortLabel(orch.claudeLeadEffort)} effort)`
      : null,
    `- Delegation policy: ${orch.delegationPolicy || "auto"}`,
    `- Bidirectional Bridge (Claude -> Gemini): ${orch.allowClaudeToCallGemini ? `enabled (${geminiTierLabel(orch.geminiSubagentModel)})` : "disabled"}`,
    `- Default Claude model: ${modelLabel(cfg.defaultModel, catalog)} (${effortLabel(cfg.defaultEffort)} effort, ${cfg.permissionMode})`,
    `- Parallel git worktrees: ${orch.parallelWorktrees ? "enabled" : "disabled"}`,
    `- Active roles: ${enabled.map((p) => `${p.id} [${modelLabel(p.model, catalog)}/${effortLabel(p.effort)}]`).join(", ") || "none"}`,
    orch.notes ? `- Extra instructions: ${orch.notes}` : null,
    `Call get_orchestrator_config and list_claude_presets, then wait for or execute my next task.`,
  ]
    .filter(Boolean)
    .join("\n");
}

function buildClaudeDesktopMcpSnippet(bridgePath) {
  return JSON.stringify(
    {
      mcpServers: {
        "antigravity-gemini": {
          command: "node",
          args: [bridgePath || "~/.gemini/config/plugins/antigravity-cc-subagents/server/gemini-bridge.mjs"],
        },
      },
    },
    null,
    2
  );
}

function renderRunCard(run, catalog) {
  const isNotInstalled = run.status === "not_installed";
  const badgeClass =
    run.status === "success"
      ? "badge-success"
      : run.status === "not_installed"
      ? "badge-warning"
      : "badge-danger";

  return `
    <div class="card">
      <div class="row-between" style="margin-bottom:8px;">
        <div class="row-gap">
          <span class="title-sm">${esc(run.presetName || "Claude Subagent")}</span>
          <span class="pill">${esc(modelLabel(run.model, catalog))}</span>
          <span class="pill">${esc(effortLabel(run.effort || "medium"))}</span>
          <span class="pill">${esc(run.permissionMode)}</span>
        </div>
        <span class="pill ${badgeClass}">${esc(run.status)}</span>
      </div>
      ${
        isNotInstalled
          ? `<div class="banner banner-warning" style="margin-bottom:4px;">
               <div class="banner-title">Claude Code CLI not installed yet</div>
               <div class="muted" style="margin-bottom:6px;">Install and sign in once in PowerShell, then re-run:</div>
               <div class="cmd-row"><code>npm install -g @anthropic-ai/claude-code</code><button type="button" class="btn btn-sm" data-copy="npm install -g @anthropic-ai/claude-code">Copy</button></div>
               <div class="cmd-row" style="margin-top:4px;"><code>claude</code><button type="button" class="btn btn-sm" data-copy="claude">Copy</button></div>
             </div>`
          : `<div class="muted meta-line" style="margin-bottom:6px;">
               <span>${(Number(run.durationMs || 0) / 1000).toFixed(1)}s</span>
               ${run.numTurns ? `<span>· ${run.numTurns} turns</span>` : ""}
               ${run.costUsd !== null && run.costUsd !== undefined ? `<span>· $${Number(run.costUsd).toFixed(4)}</span>` : ""}
               ${run.sessionId ? `<span>· <code class="mono">${esc(run.sessionId)}</code></span>` : ""}
             </div>
             <pre class="output-box">${esc(run.output)}</pre>`
      }
    </div>
  `;
}

function renderOrchestratorTab(data) {
  const orch = data.orchestrator || {};
  const presets = data.presets || [];
  const catalog = data.modelCatalog || [];
  const bridge = data.geminiBridge || {};
  const canMessage = Boolean(uiState.capabilities?.message);
  const desktopJson = buildClaudeDesktopMcpSnippet(bridge.bridgeScriptPath);

  return `
    <div class="section-label">Orchestrator Mode</div>
    <div class="grid-3" style="margin-bottom:10px;">
      ${ORCH_MODES.map((m) => {
        const active = orch.mode === m.id;
        return `
          <button type="button" class="select-card ${active ? "selected" : ""}" data-orch-mode="${esc(m.id)}">
            <div class="row-between" style="margin-bottom:4px;">
              <span class="title-sm">${esc(m.title)}</span>
              ${active ? `<span class="check-dot">✓</span>` : ""}
            </div>
            <div class="muted">${esc(m.desc)}</div>
          </button>
        `;
      }).join("")}
    </div>

    <div class="card">
      <div class="grid-2" style="margin-bottom:${orch.mode === "claude_lead" ? "10px" : "0"};">
        <div>
          <label class="field-label" for="orch-gemini">Antigravity Lead Model Profile</label>
          <select id="orch-gemini" class="input">
            ${GEMINI_PROFILES.map(
              (p) => `<option value="${esc(p)}" ${orch.geminiProfile === p ? "selected" : ""}>${esc(p)}</option>`
            ).join("")}
          </select>
          <div class="hint-text">Select this same model in Antigravity's chat model picker; this panel controls delegation routing &amp; handoff rules.</div>
        </div>
        <div>
          <label class="field-label">Delegation Policy</label>
          <div class="segmented" style="width:100%;">
            ${[
              { id: "auto", label: "Auto" },
              { id: "ask", label: "Ask First" },
              { id: "manual", label: "Manual Only" },
            ]
              .map(
                (pol) =>
                  `<button type="button" class="seg-btn ${orch.delegationPolicy === pol.id ? "active" : ""}" style="flex:1;" data-orch-policy="${pol.id}">${pol.label}</button>`
              )
              .join("")}
          </div>
          <div class="hint-text">Controls whether Gemini delegates automatically or asks before spawning Claude.</div>
        </div>
      </div>

      ${
        orch.mode === "claude_lead"
          ? `<div class="grid-2" style="padding-top:8px;border-top:1px solid var(--color-border-primary, #2a2f3a);">
               <div>
                 <label class="field-label" for="orch-lead-model">Lead Claude Model</label>
                 <select id="orch-lead-model" class="input">
                   ${catalog
                     .map(
                       (m) =>
                         `<option value="${esc(m.id)}" ${orch.claudeLeadModel === m.id ? "selected" : ""}>${esc(m.label)} (${esc(m.tier)})</option>`
                     )
                     .join("")}
                 </select>
               </div>
               <div>
                 <label class="field-label" for="orch-lead-effort">Lead Effort Level</label>
                 <select id="orch-lead-effort" class="input">
                   ${EFFORT_CATALOG.map(
                     (e) =>
                       `<option value="${esc(e.id)}" ${orch.claudeLeadEffort === e.id ? "selected" : ""}>${esc(e.label)}${e.badge ? ` (${esc(e.badge)})` : ""}</option>`
                   ).join("")}
                 </select>
               </div>
             </div>`
          : ""
      }
    </div>

    <div class="card">
      <div class="row-between" style="margin-bottom:8px;">
        <div>
          <div class="title-sm">Bidirectional Bridge (Claude → Gemini)</div>
          <div class="muted">Attach <code class="mono">antigravity-gemini</code> MCP so Claude Pro can call Gemini subagents too.</div>
        </div>
        <button type="button" id="orch-bridge-toggle" class="switch ${orch.allowClaudeToCallGemini ? "on" : ""}" aria-pressed="${Boolean(orch.allowClaudeToCallGemini)}">
          <span class="switch-knob"></span>
        </button>
      </div>
      <div class="grid-2" style="margin-bottom:10px;">
        <div>
          <label class="field-label" for="orch-gemini-tier">Gemini Subagent Tier (for Claude)</label>
          <select id="orch-gemini-tier" class="input">
            ${GEMINI_TIERS.map(
              (t) =>
                `<option value="${esc(t.id)}" ${(orch.geminiSubagentModel || "flash") === t.id ? "selected" : ""}>${esc(t.label)}</option>`
            ).join("")}
          </select>
        </div>
        <div>
          <label class="field-label">Bridge Status</label>
          <div class="pill ${bridge.ready ? "badge-success" : "badge-warning"}" style="margin-top:4px;">
            ${
              bridge.antigravityReady
                ? "Antigravity ConversationService Ready"
                : bridge.geminiCliReady
                ? "Standalone Gemini CLI Ready"
                : "Standby (works inside Antigravity)"
            }
          </div>
        </div>
      </div>

      <div class="grid-2" style="margin-bottom:10px;padding-top:8px;border-top:1px solid var(--color-border-primary, #2a2f3a);">
        <div>
          <label class="field-label" for="orch-coder">Default Coder Role</label>
          <select id="orch-coder" class="input">
            ${presets
              .map(
                (p) =>
                  `<option value="${esc(p.id)}" ${orch.defaultCoderPreset === p.id ? "selected" : ""}>${esc(p.name)} (${esc(modelLabel(p.model, catalog))})</option>`
              )
              .join("")}
          </select>
        </div>
        <div>
          <label class="field-label" for="orch-reviewer">Default Reviewer Role</label>
          <select id="orch-reviewer" class="input">
            ${presets
              .map(
                (p) =>
                  `<option value="${esc(p.id)}" ${orch.defaultReviewerPreset === p.id ? "selected" : ""}>${esc(p.name)} (${esc(modelLabel(p.model, catalog))})</option>`
              )
              .join("")}
          </select>
        </div>
      </div>

      <div class="row-between" style="padding:8px 0;border-top:1px solid var(--color-border-primary, #2a2f3a);border-bottom:1px solid var(--color-border-primary, #2a2f3a);margin-bottom:10px;">
        <div>
          <div class="title-sm">Parallel Git Worktrees</div>
          <div class="muted">Isolate concurrent Claude file-editing subagents into separate worktrees.</div>
        </div>
        <button type="button" id="orch-worktrees-toggle" class="switch ${orch.parallelWorktrees ? "on" : ""}" aria-pressed="${Boolean(orch.parallelWorktrees)}">
          <span class="switch-knob"></span>
        </button>
      </div>

      <div>
        <label class="field-label" for="orch-notes">Custom Orchestrator Instructions (optional)</label>
        <textarea id="orch-notes" class="input" rows="2" placeholder="e.g. Always run ./gradlew assembleDebug after Claude edits Kotlin files.">${esc(orch.notes || "")}</textarea>
        <div class="row-between" style="margin-top:8px;">
          <div class="row-gap">
            <button type="button" id="copy-orch-prompt-btn" class="btn btn-sm">Copy Orchestrator Prompt</button>
            ${
              canMessage
                ? `<button type="button" id="send-orch-prompt-btn" class="btn btn-sm btn-primary">Send to Active Chat</button>`
                : ""
            }
          </div>
          <button type="button" id="save-orch-notes-btn" class="btn btn-sm btn-primary">Save Notes</button>
        </div>
      </div>
    </div>

    <details class="card">
      <summary class="title-sm" style="cursor:pointer;">Use Inside Claude Desktop App (Optional MCP Config)</summary>
      <div class="muted" style="margin:6px 0;">Paste this into Claude Desktop's <code class="mono">claude_desktop_config.json</code> if you also want Claude Desktop to call Gemini CLI subagents directly:</div>
      <pre class="output-box" style="margin-bottom:6px;">${esc(desktopJson)}</pre>
      <button type="button" class="btn btn-sm" data-copy="${esc(desktopJson)}">Copy MCP Config JSON</button>
    </details>
  `;
}

function renderConfigTab(data) {
  const cfg = data.config || {};
  const catalog = data.modelCatalog || [];
  const isKnownModel = catalog.some((m) => m.id === cfg.defaultModel);
  const selectedEffort = EFFORT_CATALOG.find((e) => e.id === (cfg.defaultEffort || "medium")) || EFFORT_CATALOG[1];

  return `
    <div class="row-between" style="margin-bottom:6px;">
      <span class="section-label" style="margin:0;">Default Claude Model</span>
      <button type="button" id="toggle-custom-model-btn" class="btn-link">
        ${uiState.showCustomModel || !isKnownModel ? "Hide custom ID" : "More models (Custom ID)"}
      </button>
    </div>

    <div class="grid-2" style="margin-bottom:8px;">
      ${catalog
        .map((m) => {
          const active = cfg.defaultModel === m.id;
          return `
            <button type="button" class="select-card ${active ? "selected" : ""}" data-select-model="${esc(m.id)}">
              <div class="row-between" style="margin-bottom:3px;">
                <span class="title-sm">${esc(m.label)}</span>
                <span class="pill ${m.id === "fable" ? "badge-info" : ""}">${esc(m.tier)}</span>
              </div>
              <div class="muted">${esc(m.subtitle)}</div>
            </button>
          `;
        })
        .join("")}
    </div>

    ${
      uiState.showCustomModel || !isKnownModel
        ? `<div class="card row-gap" style="margin-bottom:10px;">
             <input id="cfg-model-custom" class="input" style="flex:1;" placeholder="Custom model ID (e.g. claude-sonnet-4-5)" value="${esc(!isKnownModel ? cfg.defaultModel : "")}" />
             <button type="button" id="save-custom-model-btn" class="btn btn-primary btn-sm">Use Custom</button>
           </div>`
        : ""
    }

    <div class="card">
      <div class="row-between" style="margin-bottom:6px;">
        <span class="field-label" style="margin:0;">Effort Level</span>
        <span class="muted">${esc(selectedEffort.label)}</span>
      </div>
      <div class="effort-row">
        ${EFFORT_CATALOG.map((e) => {
          const active = (cfg.defaultEffort || "medium") === e.id;
          return `
            <button type="button" class="effort-pill ${active ? "selected" : ""}" data-select-effort="${esc(e.id)}">
              <span>${esc(e.label)}</span>
              ${
                e.badge
                  ? `<span class="mini-badge ${e.warn ? "warn" : ""}">${e.warn ? "⚠ " : ""}${esc(e.badge)}</span>`
                  : ""
              }
            </button>
          `;
        }).join("")}
      </div>
      <div class="hint-text" style="margin-top:6px;">${esc(selectedEffort.hint)}</div>
    </div>

    <div class="grid-2" style="margin-bottom:10px;">
      <div class="card" style="margin-bottom:0;">
        <label class="field-label" for="cfg-perm">Permission Mode</label>
        <select id="cfg-perm" class="input">
          <option value="acceptEdits" ${cfg.permissionMode === "acceptEdits" ? "selected" : ""}>acceptEdits (Recommended)</option>
          <option value="plan" ${cfg.permissionMode === "plan" ? "selected" : ""}>plan (Read-only)</option>
          <option value="dontAsk" ${cfg.permissionMode === "dontAsk" ? "selected" : ""}>dontAsk</option>
          <option value="bypassPermissions" ${cfg.permissionMode === "bypassPermissions" ? "selected" : ""}>dangerously-skip-permissions</option>
        </select>
      </div>

      <div class="card" style="margin-bottom:0;">
        <div class="row-between" style="margin-bottom:6px;">
          <label class="field-label" for="cfg-turns" style="margin:0;">Max Turns</label>
          <span id="cfg-turns-val" class="mono strong">${Number(cfg.maxTurns || 15)} turns</span>
        </div>
        <input id="cfg-turns" type="range" min="1" max="50" value="${Number(cfg.maxTurns || 15)}" class="range-input" />
      </div>
    </div>

    <div class="card">
      <div class="row-between" style="margin-bottom:8px;">
        <span class="field-label" style="margin:0;">Authentication &amp; CLI Paths</span>
        <span class="muted">${cfg.hasApiKey ? "API key stored" : "Using Claude Pro CLI login"}</span>
      </div>
      <div class="segmented" style="margin-bottom:8px;">
        <button type="button" class="seg-btn ${cfg.authMode !== "apiKey" ? "active" : ""}" data-auth-mode="cli">Claude CLI Login (Pro/Max)</button>
        <button type="button" class="seg-btn ${cfg.authMode === "apiKey" ? "active" : ""}" data-auth-mode="apiKey">Anthropic API Key</button>
      </div>
      <div id="api-key-box" style="display:${cfg.authMode === "apiKey" ? "flex" : "none"};gap:6px;align-items:center;margin-bottom:8px;">
        <input id="cfg-apikey" type="password" class="input" placeholder="${cfg.hasApiKey ? "•••••••• (enter new key to replace)" : "sk-ant-..."}" />
        <button type="button" id="save-apikey-btn" class="btn btn-primary btn-sm">Save Key</button>
        ${cfg.hasApiKey ? `<button type="button" id="clear-apikey-btn" class="btn btn-sm">Clear</button>` : ""}
      </div>
      <div class="grid-2" style="margin-bottom:8px;">
        <div>
          <label class="field-label" for="cfg-timeout">Timeout (seconds)</label>
          <input id="cfg-timeout" type="number" min="15" max="1800" value="${Number(cfg.timeoutSeconds || 300)}" class="input" />
        </div>
        <div>
          <label class="field-label" for="cfg-path">Custom <code class="mono">claude</code> Path (optional)</label>
          <input id="cfg-path" type="text" class="input" placeholder="Auto-detect from PATH" value="${esc(cfg.claudePath || "")}" />
        </div>
      </div>
      <div class="row-gap">
        <input id="cfg-gemini-path" type="text" class="input" style="flex:1;" placeholder="Optional custom gemini CLI path (for standalone Claude Desktop)" value="${esc(cfg.geminiPath || "")}" />
        <button type="button" id="save-config-btn" class="btn btn-primary">Save</button>
      </div>
    </div>
  `;
}

function renderPresetForm(preset, isNew, catalog) {
  const p = preset || {
    id: "",
    name: "",
    model: "sonnet",
    effort: "medium",
    permissionMode: "acceptEdits",
    description: "",
    systemPrompt: "",
    enabled: true,
  };
  const isKnown = (catalog || []).some((m) => m.id === p.model);

  return `
    <div class="card" style="border-color:var(--color-ring-primary, #6366f1);">
      <div class="row-between" style="margin-bottom:8px;">
        <span class="title-sm">${isNew ? "New Subagent Role" : `Edit Role: ${esc(p.name)}`}</span>
        <button type="button" id="cancel-preset-btn" class="btn btn-sm">Cancel</button>
      </div>
      <div class="grid-2" style="margin-bottom:8px;">
        <div>
          <label class="field-label">Role Name</label>
          <input id="pr-name" class="input" placeholder="e.g. Test Runner" value="${esc(p.name)}" />
        </div>
        <div>
          <label class="field-label">Model</label>
          <select id="pr-model-sel" class="input">
            ${(catalog || [])
              .map(
                (m) =>
                  `<option value="${esc(m.id)}" ${p.model === m.id ? "selected" : ""}>${esc(m.label)} (${esc(m.id)})</option>`
              )
              .join("")}
            <option value="__custom__" ${!isKnown ? "selected" : ""}>Custom model ID…</option>
          </select>
          <input id="pr-model-custom" class="input" style="margin-top:4px;display:${!isKnown ? "block" : "none"};"
            placeholder="Custom model ID" value="${esc(!isKnown ? p.model : "")}" />
        </div>
      </div>
      <div class="grid-2" style="margin-bottom:8px;">
        <div>
          <label class="field-label">Effort</label>
          <select id="pr-effort" class="input">
            ${EFFORT_CATALOG.map(
              (e) =>
                `<option value="${esc(e.id)}" ${(p.effort || "medium") === e.id ? "selected" : ""}>${esc(e.label)}${e.badge ? ` (${esc(e.badge)})` : ""}</option>`
            ).join("")}
          </select>
        </div>
        <div>
          <label class="field-label">Permission Mode</label>
          <select id="pr-perm" class="input">
            <option value="acceptEdits" ${p.permissionMode === "acceptEdits" ? "selected" : ""}>acceptEdits</option>
            <option value="plan" ${p.permissionMode === "plan" ? "selected" : ""}>plan (read-only)</option>
            <option value="dontAsk" ${p.permissionMode === "dontAsk" ? "selected" : ""}>dontAsk</option>
            <option value="bypassPermissions" ${p.permissionMode === "bypassPermissions" ? "selected" : ""}>dangerously-skip-permissions</option>
          </select>
        </div>
      </div>
      <div style="margin-bottom:8px;">
        <label class="field-label">Description</label>
        <input id="pr-desc" class="input" placeholder="Short summary shown to Gemini" value="${esc(p.description)}" />
      </div>
      <div style="margin-bottom:8px;">
        <label class="field-label">System Prompt</label>
        <textarea id="pr-sys" class="input" rows="3" placeholder="Role instructions appended via --append-system-prompt">${esc(p.systemPrompt)}</textarea>
      </div>
      <div class="row-between">
        <span class="muted">${p.id ? `ID: ${esc(p.id)}` : "ID auto-generated from name"}</span>
        <button type="button" id="save-preset-btn" data-preset-id="${esc(p.id)}" class="btn btn-primary">Save Role</button>
      </div>
    </div>
  `;
}

function renderRolesTab(data) {
  const presets = data.presets || [];
  const catalog = data.modelCatalog || [];
  const editing = uiState.editingPresetId
    ? presets.find((p) => p.id === uiState.editingPresetId)
    : null;
  const canMessage = Boolean(uiState.capabilities?.message);

  return `
    <div class="row-between" style="margin-bottom:8px;">
      <span class="muted">${presets.filter((p) => p.enabled).length} active of ${presets.length} role${presets.length === 1 ? "" : "s"}</span>
      <button type="button" id="new-preset-btn" class="btn btn-primary btn-sm">+ New Role</button>
    </div>
    ${uiState.showNewPresetForm ? renderPresetForm(null, true, catalog) : ""}
    ${editing ? renderPresetForm(editing, false, catalog) : ""}
    <div class="stack">
      ${presets
        .map(
          (p) => `
          <div class="card">
            <div class="row-between">
              <div class="row-gap">
                <span class="title-sm">${esc(p.name)}</span>
                <span class="pill">${esc(modelLabel(p.model, catalog))}</span>
                <span class="pill">${esc(effortLabel(p.effort || "medium"))}</span>
                <span class="pill">${esc(p.permissionMode)}</span>
              </div>
              <div class="row-gap">
                ${
                  canMessage
                    ? `<button type="button" class="btn btn-sm" data-use-preset="${esc(p.id)}">Use in Chat</button>`
                    : ""
                }
                <button type="button" class="btn btn-sm" data-edit-preset="${esc(p.id)}">Edit</button>
                <button type="button" class="switch ${p.enabled ? "on" : ""}" data-toggle-preset="${esc(p.id)}" aria-pressed="${Boolean(p.enabled)}" title="Enable/disable role">
                  <span class="switch-knob"></span>
                </button>
                <button type="button" class="btn btn-sm btn-danger" data-del-preset="${esc(p.id)}">Delete</button>
              </div>
            </div>
            <div class="muted" style="margin-top:4px;">${esc(p.description || "No description")}</div>
          </div>
        `
        )
        .join("")}
    </div>
  `;
}

function renderRunsTab(data) {
  const runs = data.runs || [];
  const catalog = data.modelCatalog || [];
  return `
    <div class="row-between" style="margin-bottom:8px;">
      <span class="muted">${runs.length} recorded run${runs.length === 1 ? "" : "s"}</span>
      ${runs.length > 0 ? `<button type="button" id="clear-runs-btn" class="btn btn-sm">Clear History</button>` : ""}
    </div>
    ${
      runs.length === 0
        ? `<div class="card muted">No Claude Code delegations yet. Open your project workspace in Antigravity, choose your orchestrator mode, and ask Gemini to delegate a task to Claude (or let Claude Lead orchestrate Gemini).</div>`
        : `<div class="stack" style="margin-bottom:10px;">
            ${runs
              .map(
                (r) => `
              <div class="card">
                <div class="row-between" style="margin-bottom:4px;">
                  <div class="row-gap">
                    <span class="title-sm">${esc(r.presetName || "Direct Run")}</span>
                    <span class="pill">${esc(modelLabel(r.model, catalog))}</span>
                    <span class="pill">${esc(effortLabel(r.effort || "medium"))}</span>
                    <span class="pill ${r.status === "success" ? "badge-success" : "badge-danger"}">${esc(r.status)}</span>
                  </div>
                  <span class="muted">${(Number(r.durationMs || 0) / 1000).toFixed(1)}s${r.numTurns ? ` · ${r.numTurns}t` : ""}</span>
                </div>
                <div class="muted" style="margin-bottom:6px;">${esc(r.promptPreview)}</div>
                <div class="row-between">
                  <span class="muted mono">${r.sessionId ? `session: ${esc(r.sessionId)}` : ""}</span>
                  ${r.sessionId ? `<button type="button" class="btn btn-sm" data-copy="${esc(r.sessionId)}">Copy Session ID</button>` : ""}
                </div>
                <details style="margin-top:6px;">
                  <summary class="muted" style="cursor:pointer;">View output</summary>
                  <pre class="output-box" style="margin-top:6px;">${esc(r.output)}</pre>
                </details>
              </div>
            `
              )
              .join("")}
          </div>`
    }

    <details class="card">
      <summary class="title-sm" style="cursor:pointer;">Quick Start &amp; CLI Setup</summary>
      <div class="muted" style="margin:6px 0;">1. Install Claude Code &amp; sign in once in PowerShell:</div>
      <div class="cmd-row"><code>npm install -g @anthropic-ai/claude-code</code><button type="button" class="btn btn-sm" data-copy="npm install -g @anthropic-ai/claude-code">Copy</button></div>
      <div class="cmd-row" style="margin-top:4px;"><code>claude</code><button type="button" class="btn btn-sm" data-copy="claude">Copy</button></div>
      <div class="muted" style="margin-top:8px;">2. Click <strong>Re-check</strong> above, pick your <strong>Orchestrator</strong> &amp; <strong>Models</strong>, then open your repo in Antigravity and start orchestrating.</div>
    </details>
  `;
}

function render() {
  const root = document.getElementById("root");
  if (!root) return;

  if (uiState.loading) {
    root.innerHTML = `<div class="container"><div class="card muted">Loading Claude Subagents…</div></div>`;
    return;
  }

  if (uiState.view === "run_card" && uiState.runCard) {
    root.innerHTML = `<div class="container">${renderRunCard(uiState.runCard, uiState.data?.modelCatalog || [])}</div>`;
    wireEvents();
    return;
  }

  const data = uiState.data || {};
  const cli = data.cliStatus || {};
  const bridge = data.geminiBridge || {};
  const orch = data.orchestrator || {};
  const cfg = data.config || {};
  const catalog = data.modelCatalog || [];
  const activeRoles = (data.presets || []).filter((p) => p.enabled).length;

  const statusPill = cli.installed
    ? `<span class="pill badge-success"><span class="dot dot-ok"></span>claude ${esc(cli.version || "")}</span>`
    : `<span class="pill badge-warning"><span class="dot dot-warn"></span>CLI not installed</span>`;

  const bridgePill = bridge.ready
    ? `<span class="pill badge-info">Gemini Bridge: ${bridge.activeBackend === "antigravity" ? "Antigravity" : "CLI"}</span>`
    : `<span class="pill">Gemini Bridge: Standby</span>`;

  let topoHtml = "";
  if (orch.mode === "claude_lead") {
    topoHtml = `
      <span class="topo-node"><strong>Claude Lead:</strong> ${esc(modelLabel(orch.claudeLeadModel, catalog))} · ${esc(effortLabel(orch.claudeLeadEffort))}</span>
      <span class="topo-arrow">→</span>
      <span class="topo-node"><strong>Gemini Subagents:</strong> ${esc(geminiTierLabel(orch.geminiSubagentModel))}</span>
      <span class="topo-arrow">·</span>
      <span class="topo-node"><strong>${activeRoles}</strong> active role${activeRoles === 1 ? "" : "s"}</span>
    `;
  } else {
    const arrow = orch.allowClaudeToCallGemini && orch.mode === "hybrid" ? "⇄" : "→";
    topoHtml = `
      <span class="topo-node"><strong>${esc(orch.geminiProfile || "Gemini 4 Neon")}</strong></span>
      <span class="topo-arrow">${arrow}</span>
      <span class="topo-node"><strong>Claude Pro:</strong> ${esc(modelLabel(cfg.defaultModel, catalog))} · ${esc(effortLabel(cfg.defaultEffort))}</span>
      <span class="topo-arrow">→</span>
      <span class="topo-node"><strong>${activeRoles}</strong> active role${activeRoles === 1 ? "" : "s"}</span>
    `;
  }

  root.innerHTML = `
    <div class="container">
      <div class="header-bar">
        <div class="row-gap">
          <svg width="26" height="26" viewBox="0 0 128 128" fill="none" aria-hidden="true">
            <rect x="10" y="10" width="108" height="108" rx="26" stroke="#6366F1" stroke-width="7" fill="#6366F1" fill-opacity="0.14"/>
            <path d="M44 46 C44 68, 84 60, 84 82" stroke="#D97706" stroke-width="7" stroke-linecap="round"/>
            <circle cx="44" cy="46" r="14" fill="#6366F1"/>
            <circle cx="84" cy="82" r="14" fill="#D97706"/>
          </svg>
          <div>
            <div class="title">Claude Subagents</div>
            <div class="muted">Bidirectional Gemini ⇄ Claude Pro orchestration</div>
          </div>
        </div>
        <div class="row-gap">
          ${statusPill}
          ${bridgePill}
          <button type="button" id="recheck-cli-btn" class="btn btn-sm">Re-check</button>
        </div>
      </div>

      <div class="topology-bar">${topoHtml}</div>

      ${
        !cli.installed
          ? `<div class="banner banner-warning" style="margin-bottom:10px;">
               <div class="banner-title">Claude Code CLI not installed yet</div>
               <div class="muted" style="margin-bottom:6px;">Configure your orchestrator, models, and roles below now. When ready, run in PowerShell then click <strong>Re-check</strong>:</div>
               <div class="cmd-row"><code>npm install -g @anthropic-ai/claude-code</code><button type="button" class="btn btn-sm" data-copy="npm install -g @anthropic-ai/claude-code">Copy</button></div>
               <div class="cmd-row" style="margin-top:4px;"><code>claude</code><button type="button" class="btn btn-sm" data-copy="claude">Copy</button></div>
             </div>`
          : ""
      }

      <div class="row-between" style="margin-bottom:10px;">
        <div class="tabs">
          <button type="button" class="tab-btn ${uiState.activeTab === "orchestrator" ? "active" : ""}" data-tab="orchestrator">Orchestrator</button>
          <button type="button" class="tab-btn ${uiState.activeTab === "config" ? "active" : ""}" data-tab="config">Models &amp; Config</button>
          <button type="button" class="tab-btn ${uiState.activeTab === "roles" ? "active" : ""}" data-tab="roles">Roles</button>
          <button type="button" class="tab-btn ${uiState.activeTab === "runs" ? "active" : ""}" data-tab="runs">Runs</button>
        </div>
        ${uiState.toast ? `<span class="pill ${uiState.toastKind === "error" ? "badge-danger" : "badge-success"}">${esc(uiState.toast)}</span>` : ""}
      </div>

      ${
        uiState.activeTab === "orchestrator"
          ? renderOrchestratorTab(data)
          : uiState.activeTab === "config"
          ? renderConfigTab(data)
          : uiState.activeTab === "roles"
          ? renderRolesTab(data)
          : renderRunsTab(data)
      }
    </div>
  `;

  wireEvents();
}

function wireEvents() {
  document.querySelectorAll("[data-copy]").forEach((btn) => {
    btn.addEventListener("click", () => copyText(btn.getAttribute("data-copy"), btn));
  });

  document.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      uiState.activeTab = btn.getAttribute("data-tab");
      render();
    });
  });

  const recheckBtn = document.getElementById("recheck-cli-btn");
  if (recheckBtn) {
    recheckBtn.addEventListener("click", async () => {
      recheckBtn.textContent = "Checking…";
      try {
        const res = await callAppTool("app_test_cli", {});
        if (res && uiState.data) {
          if (res.cliStatus) uiState.data.cliStatus = res.cliStatus;
          if (res.geminiBridge) uiState.data.geminiBridge = res.geminiBridge;
          showToast(
            res.cliStatus?.installed ? "Claude CLI ready!" : "Claude CLI still not found",
            res.cliStatus?.installed ? "info" : "error"
          );
        }
      } catch (err) {
        showToast(err.message || "Check failed", "error");
      }
    });
  }

  // Orchestrator tab events
  document.querySelectorAll("[data-orch-mode]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const mode = btn.getAttribute("data-orch-mode");
      const sc = await callAppTool("app_save_orchestrator", { mode });
      if (sc) {
        uiState.data = sc;
        showToast(`Orchestrator: ${orchModeLabel(mode)}`);
      }
    });
  });

  document.querySelectorAll("[data-orch-policy]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const delegationPolicy = btn.getAttribute("data-orch-policy");
      const sc = await callAppTool("app_save_orchestrator", { delegationPolicy });
      if (sc) {
        uiState.data = sc;
        showToast(`Policy: ${delegationPolicy}`);
      }
    });
  });

  const orchBindings = [
    ["orch-gemini", "geminiProfile"],
    ["orch-lead-model", "claudeLeadModel"],
    ["orch-lead-effort", "claudeLeadEffort"],
    ["orch-gemini-tier", "geminiSubagentModel"],
    ["orch-coder", "defaultCoderPreset"],
    ["orch-reviewer", "defaultReviewerPreset"],
  ];
  orchBindings.forEach(([elId, key]) => {
    const el = document.getElementById(elId);
    if (el) {
      el.addEventListener("change", async () => {
        const sc = await callAppTool("app_save_orchestrator", { [key]: el.value });
        if (sc) {
          uiState.data = sc;
          showToast("Orchestrator updated");
        }
      });
    }
  });

  const bridgeToggle = document.getElementById("orch-bridge-toggle");
  if (bridgeToggle) {
    bridgeToggle.addEventListener("click", async () => {
      const cur = Boolean(uiState.data?.orchestrator?.allowClaudeToCallGemini);
      const sc = await callAppTool("app_save_orchestrator", { allowClaudeToCallGemini: !cur });
      if (sc) {
        uiState.data = sc;
        showToast(!cur ? "Claude → Gemini bridge enabled" : "Claude → Gemini bridge off");
      }
    });
  }

  const wtToggle = document.getElementById("orch-worktrees-toggle");
  if (wtToggle) {
    wtToggle.addEventListener("click", async () => {
      const cur = Boolean(uiState.data?.orchestrator?.parallelWorktrees);
      const sc = await callAppTool("app_save_orchestrator", { parallelWorktrees: !cur });
      if (sc) {
        uiState.data = sc;
        showToast(!cur ? "Worktrees enabled" : "Worktrees disabled");
      }
    });
  }

  const saveOrchNotesBtn = document.getElementById("save-orch-notes-btn");
  if (saveOrchNotesBtn) {
    saveOrchNotesBtn.addEventListener("click", async () => {
      const notes = document.getElementById("orch-notes")?.value || "";
      const sc = await callAppTool("app_save_orchestrator", { notes });
      if (sc) {
        uiState.data = sc;
        showToast("Notes saved");
      }
    });
  }

  const copyOrchBtn = document.getElementById("copy-orch-prompt-btn");
  if (copyOrchBtn && uiState.data) {
    copyOrchBtn.addEventListener("click", () =>
      copyText(buildOrchestratorPrompt(uiState.data), copyOrchBtn)
    );
  }

  const sendOrchBtn = document.getElementById("send-orch-prompt-btn");
  if (sendOrchBtn && uiState.data) {
    sendOrchBtn.addEventListener("click", async () => {
      try {
        await app.sendMessage({
          role: "user",
          content: [{ type: "text", text: buildOrchestratorPrompt(uiState.data) }],
        });
        showToast("Sent to chat");
      } catch (err) {
        showToast(err.message || "Unable to send", "error");
      }
    });
  }

  // Models & Config tab events
  document.querySelectorAll("[data-select-model]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const defaultModel = btn.getAttribute("data-select-model");
      uiState.showCustomModel = false;
      const sc = await callAppTool("app_save_config", { defaultModel });
      if (sc) {
        uiState.data = sc;
        showToast(`Model: ${modelLabel(defaultModel, sc.modelCatalog)}`);
      }
    });
  });

  const toggleCustomBtn = document.getElementById("toggle-custom-model-btn");
  if (toggleCustomBtn) {
    toggleCustomBtn.addEventListener("click", () => {
      uiState.showCustomModel = !uiState.showCustomModel;
      render();
    });
  }

  const saveCustomModelBtn = document.getElementById("save-custom-model-btn");
  if (saveCustomModelBtn) {
    saveCustomModelBtn.addEventListener("click", async () => {
      const val = document.getElementById("cfg-model-custom")?.value.trim();
      if (!val) {
        showToast("Enter a model ID", "error");
        return;
      }
      const sc = await callAppTool("app_save_config", { defaultModel: val });
      if (sc) {
        uiState.data = sc;
        showToast(`Model: ${val}`);
      }
    });
  }

  document.querySelectorAll("[data-select-effort]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const defaultEffort = btn.getAttribute("data-select-effort");
      const sc = await callAppTool("app_save_config", { defaultEffort });
      if (sc) {
        uiState.data = sc;
        showToast(`Effort: ${effortLabel(defaultEffort)}`);
      }
    });
  });

  const permSel = document.getElementById("cfg-perm");
  if (permSel) {
    permSel.addEventListener("change", async () => {
      const sc = await callAppTool("app_save_config", { permissionMode: permSel.value });
      if (sc) {
        uiState.data = sc;
        showToast(`Mode: ${permSel.value}`);
      }
    });
  }

  const turnsSlider = document.getElementById("cfg-turns");
  const turnsVal = document.getElementById("cfg-turns-val");
  if (turnsSlider && turnsVal) {
    turnsSlider.addEventListener("input", () => {
      turnsVal.textContent = `${turnsSlider.value} turns`;
    });
    turnsSlider.addEventListener("change", async () => {
      const sc = await callAppTool("app_save_config", { maxTurns: Number(turnsSlider.value) });
      if (sc) {
        uiState.data = sc;
        showToast(`Max turns: ${turnsSlider.value}`);
      }
    });
  }

  document.querySelectorAll("[data-auth-mode]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const authMode = btn.getAttribute("data-auth-mode");
      const sc = await callAppTool("app_save_config", { authMode });
      if (sc) {
        uiState.data = sc;
        showToast(`Auth: ${authMode}`);
      }
    });
  });

  const saveKeyBtn = document.getElementById("save-apikey-btn");
  if (saveKeyBtn) {
    saveKeyBtn.addEventListener("click", async () => {
      const val = document.getElementById("cfg-apikey")?.value.trim() || "";
      if (!val) {
        showToast("Enter an API key first", "error");
        return;
      }
      const sc = await callAppTool("app_save_config", { authMode: "apiKey", apiKey: val });
      if (sc) {
        uiState.data = sc;
        showToast("API key saved");
      }
    });
  }

  const clearKeyBtn = document.getElementById("clear-apikey-btn");
  if (clearKeyBtn) {
    clearKeyBtn.addEventListener("click", async () => {
      const sc = await callAppTool("app_save_config", { clearApiKey: true });
      if (sc) {
        uiState.data = sc;
        showToast("API key cleared");
      }
    });
  }

  const saveCfgBtn = document.getElementById("save-config-btn");
  if (saveCfgBtn) {
    saveCfgBtn.addEventListener("click", async () => {
      const sc = await callAppTool("app_save_config", {
        timeoutSeconds: Number(document.getElementById("cfg-timeout")?.value || 300),
        claudePath: document.getElementById("cfg-path")?.value || "",
        geminiPath: document.getElementById("cfg-gemini-path")?.value || "",
      });
      if (sc) {
        uiState.data = sc;
        showToast("Settings saved");
      }
    });
  }

  // Roles tab events
  const newPresetBtn = document.getElementById("new-preset-btn");
  if (newPresetBtn) {
    newPresetBtn.addEventListener("click", () => {
      uiState.showNewPresetForm = true;
      uiState.editingPresetId = null;
      render();
    });
  }

  const cancelPresetBtn = document.getElementById("cancel-preset-btn");
  if (cancelPresetBtn) {
    cancelPresetBtn.addEventListener("click", () => {
      uiState.showNewPresetForm = false;
      uiState.editingPresetId = null;
      render();
    });
  }

  const prModelSel = document.getElementById("pr-model-sel");
  const prModelCustom = document.getElementById("pr-model-custom");
  if (prModelSel && prModelCustom) {
    prModelSel.addEventListener("change", () => {
      prModelCustom.style.display = prModelSel.value === "__custom__" ? "block" : "none";
    });
  }

  const savePresetBtn = document.getElementById("save-preset-btn");
  if (savePresetBtn) {
    savePresetBtn.addEventListener("click", async () => {
      const id = savePresetBtn.getAttribute("data-preset-id") || undefined;
      const name = document.getElementById("pr-name")?.value.trim();
      if (!name) {
        showToast("Role name is required", "error");
        return;
      }
      const model =
        prModelSel?.value === "__custom__"
          ? prModelCustom?.value.trim() || "sonnet"
          : prModelSel?.value || "sonnet";
      const sc = await callAppTool("app_save_preset", {
        id,
        name,
        model,
        effort: document.getElementById("pr-effort")?.value || "medium",
        permissionMode: document.getElementById("pr-perm")?.value || "acceptEdits",
        description: document.getElementById("pr-desc")?.value.trim() || "",
        systemPrompt: document.getElementById("pr-sys")?.value.trim() || "",
        enabled: true,
      });
      if (sc) {
        uiState.showNewPresetForm = false;
        uiState.editingPresetId = null;
        uiState.data = sc;
        showToast("Role saved");
      }
    });
  }

  document.querySelectorAll("[data-edit-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      uiState.editingPresetId = btn.getAttribute("data-edit-preset");
      uiState.showNewPresetForm = false;
      render();
    });
  });

  document.querySelectorAll("[data-toggle-preset]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-toggle-preset");
      const preset = (uiState.data?.presets || []).find((p) => p.id === id);
      if (!preset) return;
      const sc = await callAppTool("app_save_preset", { ...preset, enabled: !preset.enabled });
      if (sc) {
        uiState.data = sc;
        render();
      }
    });
  });

  document.querySelectorAll("[data-del-preset]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-del-preset");
      const sc = await callAppTool("app_delete_preset", { id });
      if (sc) {
        uiState.data = sc;
        showToast("Role deleted");
      }
    });
  });

  document.querySelectorAll("[data-use-preset]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-use-preset");
      try {
        await app.sendMessage({
          role: "user",
          content: [{ type: "text", text: `Use the Claude Subagents '${id}' role for the next task.` }],
        });
        showToast(`Sent '${id}' to chat`);
      } catch (err) {
        showToast(err.message || "Unable to send", "error");
      }
    });
  });

  const clearRunsBtn = document.getElementById("clear-runs-btn");
  if (clearRunsBtn) {
    clearRunsBtn.addEventListener("click", async () => {
      const sc = await callAppTool("app_clear_runs", {});
      if (sc) {
        uiState.data = sc;
        showToast("History cleared");
      }
    });
  }
}

app.ontoolinput = () => {
  if (!uiState.data && !uiState.runCard) {
    uiState.loading = true;
    render();
  }
};

app.ontoolresult = (result) => {
  if (result?.structuredContent) {
    applyPayload(result.structuredContent);
  }
};

app.onhostcontextchanged = (ctx) => applyHostCtx(ctx);

async function boot() {
  render();
  await app.connect();
  applyHostCtx(app.getHostContext());
  uiState.capabilities = app.getHostCapabilities() || {};

  if (!uiState.data && !uiState.runCard) {
    try {
      const sc = await callAppTool("app_get_state", {});
      if (sc) applyPayload(sc);
    } catch (err) {
      uiState.loading = false;
      render();
      showToast(err.message || "Failed to load state", "error");
    }
  }
}

boot();
