import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, "..");
const GEMINI_BRIDGE_PATH = path.join(PLUGIN_ROOT, "server", "gemini-bridge.mjs");

const APP_URI = "ui://claude-subagents/app.html";
const MAX_OUTPUT_CHARS = 32 * 1024;
const MAX_RUNS_HISTORY = 50;

const MODEL_CATALOG = [
  {
    id: "fable",
    label: "Fable 5.2",
    tier: "Pro credits / Max / Ultra",
    subtitle: "For your toughest challenges",
  },
  {
    id: "opus",
    label: "Opus 5.5",
    tier: "Pro",
    subtitle: "For complex work and everyday tasks",
  },
  {
    id: "sonnet",
    label: "Sonnet 5.5",
    tier: "Pro",
    subtitle: "Most efficient for simpler tasks",
  },
  {
    id: "haiku",
    label: "Haiku 5.5",
    tier: "Pro",
    subtitle: "Fastest for quick answers",
  },
];

const VALID_EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);
const VALID_ORCH_MODES = new Set(["gemini", "hybrid", "claude_lead"]);
const VALID_DELEGATION_POLICIES = new Set(["auto", "ask", "manual"]);
const VALID_GEMINI_MODELS = new Set(["pro", "flash", "flash_lite"]);
const VALID_PERMISSION_MODES = new Set([
  "acceptEdits",
  "plan",
  "dontAsk",
  "bypassPermissions",
]);

const PANE_META = {
  ui: { resourceUri: APP_URI },
  "com.google.antigravity/ui": {
    entrypoints: [
      { type: "aux_pane", title: "Claude Subagents" },
      { type: "global", title: "Claude Subagents" },
    ],
  },
};

const INLINE_META = {
  ui: { resourceUri: APP_URI },
};

const APP_ONLY_META = {
  ui: { visibility: ["app"] },
};

function parseDataDir(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--data-dir" && argv[i + 1]) {
      return path.resolve(argv[i + 1]);
    }
    if (arg.startsWith("--data-dir=")) {
      const val = arg.slice("--data-dir=".length);
      if (val) return path.resolve(val);
    }
  }
  return path.join(PLUGIN_ROOT, "data");
}

const DATA_DIR = parseDataDir(process.argv.slice(2));
fs.mkdirSync(DATA_DIR, { recursive: true });
const STATE_PATH = path.join(DATA_DIR, "state.json");
const BRIDGE_MCP_CONFIG_PATH = path.join(DATA_DIR, "claude-gemini-bridge.mcp.json");

function defaultState() {
  return {
    config: {
      defaultModel: "sonnet",
      defaultEffort: "medium",
      permissionMode: "acceptEdits",
      maxTurns: 15,
      timeoutSeconds: 300,
      claudePath: "",
      geminiPath: "",
      authMode: "cli",
      apiKey: "",
    },
    orchestrator: {
      mode: "hybrid",
      geminiProfile: "Gemini 4 Neon (High)",
      claudeLeadModel: "opus",
      claudeLeadEffort: "high",
      delegationPolicy: "auto",
      defaultCoderPreset: "code-author",
      defaultReviewerPreset: "reviewer",
      parallelWorktrees: true,
      allowClaudeToCallGemini: true,
      geminiSubagentModel: "flash",
      notes: "",
    },
    presets: [
      {
        id: "architect",
        name: "Architect",
        model: "fable",
        effort: "high",
        permissionMode: "plan",
        description: "Deep architectural planning & tough debugging (Fable 5.2, read-only).",
        systemPrompt:
          "You are a principal software architect subagent. Analyze trade-offs deeply, produce an actionable technical plan without modifying files, and surface edge cases clearly.",
        enabled: false,
      },
      {
        id: "code-author",
        name: "Code Author",
        model: "sonnet",
        effort: "medium",
        permissionMode: "acceptEdits",
        description: "Implements multi-file code changes and writes/runs tests.",
        systemPrompt:
          "You are a focused implementation subagent. Make clean, minimal, well-tested changes for the assigned task and summarize modified files and verification results.",
        enabled: true,
      },
      {
        id: "reviewer",
        name: "Reviewer",
        model: "opus",
        effort: "high",
        permissionMode: "plan",
        description: "Read-only architecture, security, and edge-case reviewer.",
        systemPrompt:
          "You are a strict read-only code reviewer. Do not modify files. Inspect the codebase and report concrete bugs, risks, and edge cases with file/line references.",
        enabled: true,
      },
      {
        id: "quick-fixer",
        name: "Quick Fixer",
        model: "haiku",
        effort: "low",
        permissionMode: "acceptEdits",
        description: "Fast lint, import, and small targeted bugfix subagent.",
        systemPrompt:
          "You are a fast, concise bugfix subagent. Fix only the specific issue requested and verify compilation or tests.",
        enabled: true,
      },
    ],
    runs: [],
  };
}

function loadState() {
  const base = defaultState();
  try {
    if (!fs.existsSync(STATE_PATH)) {
      saveState(base);
      return base;
    }
    const raw = fs.readFileSync(STATE_PATH, "utf8");
    const parsed = JSON.parse(raw);
    const mergedConfig = { ...base.config, ...(parsed.config || {}) };
    if (!VALID_EFFORTS.has(mergedConfig.defaultEffort)) {
      mergedConfig.defaultEffort = base.config.defaultEffort;
    }
    const mergedOrch = { ...base.orchestrator, ...(parsed.orchestrator || {}) };
    if (!VALID_ORCH_MODES.has(mergedOrch.mode)) {
      mergedOrch.mode = base.orchestrator.mode;
    }
    if (!VALID_DELEGATION_POLICIES.has(mergedOrch.delegationPolicy)) {
      mergedOrch.delegationPolicy = base.orchestrator.delegationPolicy;
    }
    if (!VALID_EFFORTS.has(mergedOrch.claudeLeadEffort)) {
      mergedOrch.claudeLeadEffort = base.orchestrator.claudeLeadEffort;
    }
    if (!VALID_GEMINI_MODELS.has(mergedOrch.geminiSubagentModel)) {
      mergedOrch.geminiSubagentModel = base.orchestrator.geminiSubagentModel;
    }
    if (typeof mergedOrch.allowClaudeToCallGemini !== "boolean") {
      mergedOrch.allowClaudeToCallGemini = base.orchestrator.allowClaudeToCallGemini;
    }
    const rawPresets = Array.isArray(parsed.presets) ? parsed.presets : base.presets;
    const migratedPresets = rawPresets.map((p) => ({
      ...p,
      effort: VALID_EFFORTS.has(p.effort) ? p.effort : "medium",
    }));

    return {
      config: mergedConfig,
      orchestrator: mergedOrch,
      presets: migratedPresets,
      runs: Array.isArray(parsed.runs) ? parsed.runs.slice(0, MAX_RUNS_HISTORY) : [],
    };
  } catch {
    return base;
  }
}

function saveState(state) {
  const payload = JSON.stringify(
    {
      config: state.config,
      orchestrator: state.orchestrator,
      presets: state.presets,
      runs: (state.runs || []).slice(0, MAX_RUNS_HISTORY),
    },
    null,
    2
  );
  const tmpPath = `${STATE_PATH}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmpPath, payload, { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmpPath, STATE_PATH);
  } catch {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup errors
    }
    fs.writeFileSync(STATE_PATH, payload, { encoding: "utf8", mode: 0o600 });
  }
}

function publicConfig(cfg) {
  const { apiKey, ...rest } = cfg;
  return {
    ...rest,
    hasApiKey: Boolean(apiKey && String(apiKey).trim().length > 0),
  };
}

function resolveNpmNodeScript(candidatePath) {
  if (!candidatePath) return null;
  if (/\.(mjs|js)$/i.test(candidatePath) && fs.existsSync(candidatePath)) {
    return candidatePath;
  }
  const dirs = [path.dirname(candidatePath)];
  if (process.env.APPDATA) {
    dirs.push(path.join(process.env.APPDATA, "npm"));
  }
  for (const dir of dirs) {
    const cliJs = path.join(dir, "node_modules", "@anthropic-ai", "claude-code", "cli.js");
    if (fs.existsSync(cliJs)) {
      return cliJs;
    }
  }
  return null;
}

function scanClaudeDesktopCliPaths() {
  const results = [];
  if (process.platform !== "win32") return results;

  const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const roots = [path.join(appData, "Claude", "claude-code")];

  const packagesDir = path.join(localAppData, "Packages");
  if (fs.existsSync(packagesDir)) {
    try {
      for (const entry of fs.readdirSync(packagesDir)) {
        if (entry.startsWith("Claude_")) {
          roots.push(path.join(packagesDir, entry, "LocalCache", "Roaming", "Claude", "claude-code"));
        }
      }
    } catch {
      // ignore
    }
  }

  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    try {
      const versions = fs.readdirSync(root).sort().reverse();
      for (const ver of versions) {
        const exe = path.join(root, ver, "claude.exe");
        if (fs.existsSync(exe)) results.push(exe);
      }
    } catch {
      // ignore
    }
  }
  return results;
}

function findClaudeCandidates(config) {
  const candidates = [];
  const custom = (config.claudePath || "").trim();
  if (custom) {
    candidates.push(custom);
  }

  const locator = process.platform === "win32" ? "where.exe" : "which";
  const res = spawnSync(locator, ["claude"], {
    encoding: "utf8",
    timeout: 3000,
    windowsHide: true,
  });
  if (res.status === 0 && res.stdout) {
    for (const line of res.stdout.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed) candidates.push(trimmed);
    }
  }

  if (process.platform === "win32") {
    const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    candidates.push(
      path.join(appData, "npm", "claude.cmd"),
      path.join(appData, "npm", "claude.exe"),
      path.join(localAppData, "Programs", "claude", "claude.exe"),
      path.join(os.homedir(), ".local", "bin", "claude.exe"),
      path.join(os.homedir(), ".claude", "local", "claude.exe"),
      path.join(os.homedir(), ".claude", "local", "node_modules", ".bin", "claude.cmd"),
      ...scanClaudeDesktopCliPaths()
    );
  } else {
    candidates.push(
      "/usr/local/bin/claude",
      path.join(os.homedir(), ".local", "bin", "claude"),
      path.join(os.homedir(), ".npm-global", "bin", "claude"),
      path.join(os.homedir(), ".claude", "local", "claude")
    );
  }

  const seen = new Set();
  const unique = [];
  for (const item of candidates) {
    const normalized = path.normalize(item);
    if (!seen.has(normalized) && fs.existsSync(normalized)) {
      seen.add(normalized);
      unique.push(normalized);
    }
  }
  return unique;
}

function detectClaudeCli(config) {
  const hasApiKey = Boolean(config.apiKey && String(config.apiKey).trim().length > 0);
  const candidates = findClaudeCandidates(config);
  if (candidates.length === 0) {
    return {
      installed: false,
      path: null,
      version: null,
      nodeScript: null,
      authMode: config.authMode || "cli",
      hasApiKey,
      error: "Claude Code CLI (`claude`) was not found on PATH or standard install locations.",
    };
  }

  for (const binPath of candidates) {
    const nodeScript = resolveNpmNodeScript(binPath);
    const isWinCmd = process.platform === "win32" && /\.(cmd|bat)$/i.test(binPath);
    const res = nodeScript
      ? spawnSync(process.execPath, [nodeScript, "--version"], {
          encoding: "utf8",
          timeout: 4000,
          windowsHide: true,
        })
      : spawnSync(binPath, ["--version"], {
          encoding: "utf8",
          timeout: 4000,
          shell: isWinCmd,
          windowsHide: true,
        });

    if (res.status === 0) {
      const version = (res.stdout || res.stderr || "").trim().split(/\r?\n/)[0] || "unknown";
      return {
        installed: true,
        path: binPath,
        version,
        nodeScript,
        authMode: config.authMode || "cli",
        hasApiKey,
        error: null,
      };
    }
  }

  return {
    installed: false,
    path: candidates[0],
    version: null,
    nodeScript: resolveNpmNodeScript(candidates[0]),
    authMode: config.authMode || "cli",
    hasApiKey,
    error: `Found binary at ${candidates[0]}, but running --version failed.`,
  };
}

function detectGeminiBridge(config) {
  const antigravityReady = Boolean(
    process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN
  );

  const candidates = [];
  if (config.geminiPath && config.geminiPath.trim()) {
    candidates.push(config.geminiPath.trim());
  }
  const locator = process.platform === "win32" ? "where.exe" : "which";
  const res = spawnSync(locator, ["gemini"], {
    encoding: "utf8",
    timeout: 3000,
    windowsHide: true,
  });
  if (res.status === 0 && res.stdout) {
    for (const line of res.stdout.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed) candidates.push(trimmed);
    }
  }
  if (process.platform === "win32") {
    const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    candidates.push(
      path.join(appData, "npm", "gemini.cmd"),
      path.join(appData, "npm", "gemini.exe")
    );
  }
  const geminiCliPath = candidates.find((p) => fs.existsSync(path.normalize(p))) || null;

  return {
    ready: antigravityReady || Boolean(geminiCliPath),
    antigravityReady,
    geminiCliReady: Boolean(geminiCliPath),
    geminiCliPath,
    activeBackend: antigravityReady ? "antigravity" : geminiCliPath ? "gemini_cli" : "none",
    bridgeScriptPath: GEMINI_BRIDGE_PATH,
  };
}

function writeClaudeGeminiBridgeConfig() {
  const env = {};
  for (const key of [
    "ANTIGRAVITY_LS_ADDRESS",
    "ANTIGRAVITY_CSRF_TOKEN",
    "ANTIGRAVITY_APP_DATA_DIR",
    "ANTIGRAVITY_PROJECT_ID",
  ]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const mcpConfig = {
    mcpServers: {
      "antigravity-gemini": {
        command: process.execPath,
        args: [GEMINI_BRIDGE_PATH, "--data-dir", DATA_DIR],
        env,
      },
    },
  };
  fs.writeFileSync(BRIDGE_MCP_CONFIG_PATH, JSON.stringify(mcpConfig, null, 2), {
    encoding: "utf8",
    mode: 0o600,
  });
  return BRIDGE_MCP_CONFIG_PATH;
}

function buildDashboardPayload(state, cliStatus) {
  return {
    view: "dashboard",
    cliStatus: cliStatus || detectClaudeCli(state.config),
    geminiBridge: detectGeminiBridge(state.config),
    modelCatalog: MODEL_CATALOG,
    orchestrator: state.orchestrator,
    config: publicConfig(state.config),
    presets: state.presets,
    runs: state.runs,
  };
}

function truncateText(text, maxChars = MAX_OUTPUT_CHARS) {
  if (!text) return "";
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n\n... [truncated ${text.length - maxChars} chars]`;
}

function slugifyId(name) {
  return (
    String(name || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || `role-${Date.now()}`
  );
}

function parseClaudeJsonOutput(stdout) {
  const trimmed = (stdout || "").trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      const resultMsg = [...parsed].reverse().find((m) => m && m.type === "result");
      return resultMsg || parsed[parsed.length - 1] || null;
    }
    return parsed;
  } catch {
    const lines = trimmed.split(/\r?\n/).filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      try {
        const obj = JSON.parse(lines[i]);
        if (obj && typeof obj === "object") return obj;
      } catch {
        // continue scanning lines
      }
    }
    return null;
  }
}

function executeClaudeSubagent({ binPath, nodeScript, args, prompt, cwd, env, timeoutMs }) {
  return new Promise((resolve) => {
    const isWinCmd = process.platform === "win32" && /\.(cmd|bat)$/i.test(binPath);
    const child = nodeScript
      ? spawn(process.execPath, [nodeScript, ...args], {
          cwd,
          env,
          shell: false,
          windowsHide: true,
          stdio: ["pipe", "pipe", "pipe"],
        })
      : spawn(binPath, args, {
          cwd,
          env,
          shell: isWinCmd,
          windowsHide: true,
          stdio: ["pipe", "pipe", "pipe"],
        });

    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill("SIGTERM");
      } catch {
        // ignore
      }
      setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore
        }
      }, 2000);
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      if (stdout.length < MAX_OUTPUT_CHARS * 2) {
        stdout += chunk.toString("utf8");
      }
    });
    child.stderr.on("data", (chunk) => {
      if (stderr.length < MAX_OUTPUT_CHARS) {
        stderr += chunk.toString("utf8");
      }
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ code: -1, timedOut, stdout, stderr: err.message });
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? -1, timedOut, stdout, stderr });
    });

    try {
      child.stdin.write(prompt);
      child.stdin.end();
    } catch {
      // stdin might close early if process failed immediately
    }
  });
}

function readAppHtml() {
  const htmlPath = process.env.CLAUDE_SUBAGENTS_APP_HTML || path.join(PLUGIN_ROOT, "ui", "dist", "app.html");
  if (!fs.existsSync(htmlPath)) {
    throw new Error(`MCP App HTML not found at ${htmlPath}. Run "npm run build:ui" inside ${PLUGIN_ROOT}.`);
  }
  return fs.readFileSync(htmlPath, "utf8");
}

const server = new Server(
  { name: "claude-subagents", version: "1.2.0" },
  { capabilities: { tools: {}, resources: {} } }
);

server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: [
    {
      uri: APP_URI,
      name: "Claude Subagents Control Panel",
      description:
        "Interactive UI for bidirectional Gemini ⇄ Claude Pro orchestration, models, effort, roles, and run history.",
      mimeType: "text/html;profile=mcp-app",
      _meta: { ui: { prefersBorder: false } },
    },
  ],
}));

server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  if (request.params.uri !== APP_URI) {
    throw new Error(`Unknown resource URI: ${request.params.uri}`);
  }
  const html = readAppHtml();
  return {
    contents: [
      {
        uri: APP_URI,
        mimeType: "text/html;profile=mcp-app",
        text: html,
      },
    ],
  };
});

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "open_claude_subagents",
      title: "Claude Subagents",
      description:
        "Open the interactive Claude Subagents control panel to configure bidirectional Gemini ⇄ Claude Pro orchestration, models, effort, roles, and run history.",
      inputSchema: {
        type: "object",
        properties: {
          tab: {
            type: "string",
            enum: ["orchestrator", "config", "roles", "runs"],
            description: "Optional initial tab to open.",
          },
        },
      },
      _meta: PANE_META,
    },
    {
      name: "get_orchestrator_config",
      title: "Get Orchestrator Configuration",
      description:
        "Read the user's configured orchestrator mode, lead profile, delegation policy, bidirectional Gemini bridge settings, default Claude model & effort, and enabled subagent presets.",
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "check_claude_status",
      title: "Check Claude CLI Status",
      description:
        "Check whether the local Claude Code CLI (`claude`) is installed, its version, auth mode, and Gemini bridge readiness.",
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "list_claude_presets",
      title: "List Claude Subagent Presets",
      description:
        "List all configured Claude Code subagent role presets (model, effort, permission mode, enabled status, and description).",
      inputSchema: {
        type: "object",
        properties: {
          include_disabled: {
            type: "boolean",
            description: "Whether to include disabled presets (default: true).",
          },
        },
      },
    },
    {
      name: "run_claude_subagent",
      title: "Run Claude Subagent",
      description:
        "Delegate a coding, review, or research task to a headless Claude Code (`claude -p`) subagent and return its output plus resumable session_id. Automatically attaches the Gemini bridge MCP when bidirectional mode is enabled.",
      inputSchema: {
        type: "object",
        required: ["prompt"],
        properties: {
          prompt: {
            type: "string",
            description: "Clear task specification and expected deliverable for Claude Code.",
          },
          cwd: {
            type: "string",
            description: "Working directory for Claude Code (defaults to current directory).",
          },
          preset: {
            type: "string",
            description: "Optional preset ID or name (e.g. 'architect', 'code-author', 'reviewer', 'quick-fixer').",
          },
          model: {
            type: "string",
            description: "Optional Claude model override (e.g. 'fable', 'opus', 'sonnet', 'haiku', or custom ID).",
          },
          effort: {
            type: "string",
            enum: ["low", "medium", "high", "xhigh", "max"],
            description: "Optional reasoning effort level override.",
          },
          permission_mode: {
            type: "string",
            enum: ["acceptEdits", "plan", "dontAsk", "bypassPermissions"],
            description: "Optional permission mode override.",
          },
          max_turns: {
            type: "number",
            description: "Optional max agentic turns override.",
          },
          session_id: {
            type: "string",
            description: "Optional previous session_id to resume with --resume.",
          },
        },
      },
      _meta: INLINE_META,
    },
    {
      name: "app_get_state",
      title: "Get Claude Subagents State",
      description: "Internal app tool: returns full dashboard state.",
      inputSchema: { type: "object", properties: {} },
      _meta: APP_ONLY_META,
    },
    {
      name: "app_save_orchestrator",
      title: "Save Orchestrator Config",
      description: "Internal app tool: updates and persists orchestrator preferences.",
      inputSchema: {
        type: "object",
        properties: {
          mode: { type: "string", enum: ["gemini", "hybrid", "claude_lead"] },
          geminiProfile: { type: "string" },
          claudeLeadModel: { type: "string" },
          claudeLeadEffort: { type: "string", enum: ["low", "medium", "high", "xhigh", "max"] },
          delegationPolicy: { type: "string", enum: ["auto", "ask", "manual"] },
          defaultCoderPreset: { type: "string" },
          defaultReviewerPreset: { type: "string" },
          parallelWorktrees: { type: "boolean" },
          allowClaudeToCallGemini: { type: "boolean" },
          geminiSubagentModel: { type: "string", enum: ["pro", "flash", "flash_lite"] },
          notes: { type: "string" },
        },
      },
      _meta: APP_ONLY_META,
    },
    {
      name: "app_save_config",
      title: "Save Claude Subagents Config",
      description: "Internal app tool: updates and persists global Claude subagent configuration.",
      inputSchema: {
        type: "object",
        properties: {
          defaultModel: { type: "string" },
          defaultEffort: { type: "string", enum: ["low", "medium", "high", "xhigh", "max"] },
          permissionMode: { type: "string" },
          maxTurns: { type: "number" },
          timeoutSeconds: { type: "number" },
          claudePath: { type: "string" },
          geminiPath: { type: "string" },
          authMode: { type: "string", enum: ["cli", "apiKey"] },
          apiKey: { type: "string" },
          clearApiKey: { type: "boolean" },
        },
      },
      _meta: APP_ONLY_META,
    },
    {
      name: "app_save_preset",
      title: "Save Claude Subagent Preset",
      description: "Internal app tool: creates or updates a Claude subagent role preset.",
      inputSchema: {
        type: "object",
        required: ["name"],
        properties: {
          id: { type: "string" },
          name: { type: "string" },
          model: { type: "string" },
          effort: { type: "string", enum: ["low", "medium", "high", "xhigh", "max"] },
          permissionMode: { type: "string" },
          description: { type: "string" },
          systemPrompt: { type: "string" },
          enabled: { type: "boolean" },
        },
      },
      _meta: APP_ONLY_META,
    },
    {
      name: "app_delete_preset",
      title: "Delete Claude Subagent Preset",
      description: "Internal app tool: deletes a Claude subagent role preset by ID.",
      inputSchema: {
        type: "object",
        required: ["id"],
        properties: { id: { type: "string" } },
      },
      _meta: APP_ONLY_META,
    },
    {
      name: "app_test_cli",
      title: "Test Claude CLI",
      description: "Internal app tool: re-checks Claude CLI and Gemini bridge status.",
      inputSchema: { type: "object", properties: {} },
      _meta: APP_ONLY_META,
    },
    {
      name: "app_clear_runs",
      title: "Clear Claude Run History",
      description: "Internal app tool: clears recorded Claude subagent run history.",
      inputSchema: { type: "object", properties: {} },
      _meta: APP_ONLY_META,
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: rawArgs } = request.params;
  const args = rawArgs && typeof rawArgs === "object" ? rawArgs : {};
  const state = loadState();

  if (name === "open_claude_subagents") {
    const cliStatus = detectClaudeCli(state.config);
    const payload = buildDashboardPayload(state, cliStatus);
    if (args.tab) payload.initialTab = args.tab;
    const enabledCount = state.presets.filter((p) => p.enabled).length;
    const cliText = cliStatus.installed
      ? `Claude CLI ready (${cliStatus.version}) at ${cliStatus.path}.`
      : "Claude CLI is not installed yet (`npm install -g @anthropic-ai/claude-code` then `claude`).";
    return {
      content: [
        {
          type: "text",
          text: `Claude Subagents panel ready. ${cliText} Orchestrator: ${state.orchestrator.mode}, Claude->Gemini bridge: ${state.orchestrator.allowClaudeToCallGemini ? "enabled" : "off"} (${payload.geminiBridge.activeBackend}). Enabled roles: ${enabledCount}/${state.presets.length}.`,
        },
      ],
      structuredContent: payload,
    };
  }

  if (name === "get_orchestrator_config") {
    const enabledPresets = state.presets.filter((p) => p.enabled);
    const orch = state.orchestrator;
    const geminiBridge = detectGeminiBridge(state.config);
    const lines = [
      `Mode: ${orch.mode}`,
      `Antigravity Lead Profile: ${orch.geminiProfile}`,
      orch.mode === "claude_lead"
        ? `Claude Lead: model=${orch.claudeLeadModel}, effort=${orch.claudeLeadEffort}`
        : null,
      `Delegation Policy: ${orch.delegationPolicy}`,
      `Bidirectional Bridge (Claude -> Gemini): ${orch.allowClaudeToCallGemini} (tier=${orch.geminiSubagentModel}, backend=${geminiBridge.activeBackend})`,
      `Default Coder Role: ${orch.defaultCoderPreset}`,
      `Default Reviewer Role: ${orch.defaultReviewerPreset}`,
      `Parallel Worktrees: ${orch.parallelWorktrees}`,
      `Default Claude Model & Effort: ${state.config.defaultModel} (${state.config.defaultEffort}), permission=${state.config.permissionMode}`,
      `Enabled Presets: ${enabledPresets.map((p) => `${p.id}[${p.model}/${p.effort}]`).join(", ") || "none"}`,
      orch.notes ? `Custom Notes: ${orch.notes}` : null,
    ].filter(Boolean);

    return {
      content: [{ type: "text", text: lines.join("\n") }],
      structuredContent: {
        orchestrator: orch,
        geminiBridge,
        defaults: {
          model: state.config.defaultModel,
          effort: state.config.defaultEffort,
          permissionMode: state.config.permissionMode,
        },
        enabledPresets,
      },
    };
  }

  if (name === "check_claude_status") {
    const cliStatus = detectClaudeCli(state.config);
    const geminiBridge = detectGeminiBridge(state.config);
    const lines = [
      `Installed: ${cliStatus.installed}`,
      `Version: ${cliStatus.version || "none"}`,
      `Path: ${cliStatus.path || "not found"}`,
      `Auth mode: ${cliStatus.authMode} (API key stored: ${cliStatus.hasApiKey})`,
      `Gemini Bridge: ${geminiBridge.ready ? `ready (${geminiBridge.activeBackend})` : "not detected"}`,
    ];
    if (!cliStatus.installed) {
      lines.push("Install with: npm install -g @anthropic-ai/claude-code && claude");
    }
    return {
      content: [{ type: "text", text: lines.join("\n") }],
      structuredContent: { cliStatus, geminiBridge },
    };
  }

  if (name === "list_claude_presets") {
    const includeDisabled = args.include_disabled !== false;
    const presets = includeDisabled ? state.presets : state.presets.filter((p) => p.enabled);
    const summary = presets.map(
      (p) => `- ${p.id} (${p.name}): model=${p.model}, effort=${p.effort || "medium"}, mode=${p.permissionMode}, enabled=${p.enabled} — ${p.description}`
    );
    return {
      content: [
        {
          type: "text",
          text: summary.length > 0 ? summary.join("\n") : "No Claude subagent presets configured.",
        },
      ],
      structuredContent: { presets },
    };
  }

  if (name === "run_claude_subagent") {
    const prompt = String(args.prompt || "").trim();
    if (!prompt) {
      return {
        isError: true,
        content: [{ type: "text", text: "Missing required `prompt` argument." }],
      };
    }

    const presetObj = args.preset
      ? state.presets.find(
          (p) =>
            p.id === args.preset ||
            p.name.toLowerCase() === String(args.preset).toLowerCase()
        )
      : null;

    const model = String(args.model || presetObj?.model || state.config.defaultModel || "sonnet").trim();
    const rawEffort = args.effort || presetObj?.effort || state.config.defaultEffort || "medium";
    const effort = VALID_EFFORTS.has(rawEffort) ? rawEffort : "medium";
    const rawPerm = args.permission_mode || presetObj?.permissionMode || state.config.permissionMode || "acceptEdits";
    const permissionMode = VALID_PERMISSION_MODES.has(rawPerm) ? rawPerm : "acceptEdits";
    const maxTurns = Math.max(1, Math.min(100, Number(args.max_turns || state.config.maxTurns || 15)));
    const timeoutSeconds = Math.max(15, Math.min(1800, Number(state.config.timeoutSeconds || 300)));
    const targetCwd = args.cwd ? path.resolve(String(args.cwd)) : process.cwd();

    if (!fs.existsSync(targetCwd)) {
      return {
        isError: true,
        content: [{ type: "text", text: `Working directory does not exist: ${targetCwd}` }],
      };
    }

    const cliStatus = detectClaudeCli(state.config);
    if (!cliStatus.installed) {
      const notInstalledRun = {
        id: `run_${Date.now()}`,
        timestamp: new Date().toISOString(),
        status: "not_installed",
        preset: presetObj?.id || null,
        presetName: presetObj?.name || null,
        model,
        effort,
        permissionMode,
        cwd: targetCwd,
        durationMs: 0,
        numTurns: 0,
        costUsd: null,
        sessionId: null,
        promptPreview: truncateText(prompt, 240),
        output:
          "Claude Code CLI (`claude`) is not installed yet.\n\n1. Run: npm install -g @anthropic-ai/claude-code\n2. Run: claude (to sign in)\n3. Click 'Re-check' in the Claude Subagents panel.",
        installCommands: ["npm install -g @anthropic-ai/claude-code", "claude"],
      };
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: "Claude Code CLI (`claude`) is not installed. Ask the user to run `npm install -g @anthropic-ai/claude-code` and `claude` to sign in, then re-try.",
          },
        ],
        structuredContent: { view: "run_card", run: notInstalledRun },
      };
    }

    const cliArgs = [
      "-p",
      "--output-format",
      "json",
      "--model",
      model,
      "--effort",
      effort,
      "--max-turns",
      String(maxTurns),
    ];

    if (permissionMode === "bypassPermissions") {
      cliArgs.push("--dangerously-skip-permissions");
    } else {
      cliArgs.push("--permission-mode", permissionMode);
    }

    const attachGeminiBridge =
      Boolean(state.orchestrator.allowClaudeToCallGemini) ||
      state.orchestrator.mode === "claude_lead";

    let mcpConfigPath = null;
    if (attachGeminiBridge) {
      mcpConfigPath = writeClaudeGeminiBridgeConfig();
      cliArgs.push("--mcp-config", mcpConfigPath);
    }

    const systemPrompts = [];
    if (presetObj?.systemPrompt) systemPrompts.push(presetObj.systemPrompt);
    if (attachGeminiBridge) {
      systemPrompts.push(
        `You have access to Gemini subagents via MCP tool mcp__antigravity-gemini__run_gemini_subagent (default model tier: ${state.orchestrator.geminiSubagentModel || "flash"}). Use it whenever you want to delegate research, second opinions, or parallel subtasks to Gemini.`
      );
    }
    if (systemPrompts.length > 0) {
      cliArgs.push("--append-system-prompt", systemPrompts.join("\n\n"));
    }

    if (args.session_id) {
      cliArgs.push("--resume", String(args.session_id));
    }

    const childEnv = {
      ...process.env,
      CLAUDE_CODE_EFFORT_LEVEL: effort,
    };
    if (state.config.authMode === "apiKey" && state.config.apiKey) {
      childEnv.ANTHROPIC_API_KEY = state.config.apiKey;
    }

    const startedAt = Date.now();
    let execRes;
    try {
      execRes = await executeClaudeSubagent({
        binPath: cliStatus.path,
        nodeScript: cliStatus.nodeScript,
        args: cliArgs,
        prompt,
        cwd: targetCwd,
        env: childEnv,
        timeoutMs: timeoutSeconds * 1000,
      });
    } finally {
      if (mcpConfigPath) {
        try {
          if (fs.existsSync(mcpConfigPath)) fs.unlinkSync(mcpConfigPath);
        } catch {
          // ignore cleanup errors
        }
      }
    }
    const durationMs = Date.now() - startedAt;

    const parsed = parseClaudeJsonOutput(execRes.stdout);
    const resultText =
      (parsed && typeof parsed.result === "string" && parsed.result) ||
      execRes.stdout.trim() ||
      execRes.stderr.trim() ||
      (execRes.timedOut ? `Timed out after ${timeoutSeconds}s.` : "No output returned.");

    const isError =
      execRes.timedOut ||
      execRes.code !== 0 ||
      Boolean(parsed && parsed.is_error);

    const runRecord = {
      id: `run_${startedAt}`,
      timestamp: new Date(startedAt).toISOString(),
      status: execRes.timedOut ? "timeout" : isError ? "error" : "success",
      preset: presetObj?.id || null,
      presetName: presetObj?.name || null,
      model,
      effort,
      permissionMode,
      cwd: targetCwd,
      durationMs: Number(parsed?.duration_ms || durationMs),
      numTurns: Number(parsed?.num_turns || 0),
      costUsd: typeof parsed?.total_cost_usd === "number" ? parsed.total_cost_usd : null,
      sessionId: parsed?.session_id ? String(parsed.session_id) : args.session_id || null,
      promptPreview: truncateText(prompt, 240),
      output: truncateText(resultText, MAX_OUTPUT_CHARS),
    };

    state.runs = [runRecord, ...state.runs].slice(0, MAX_RUNS_HISTORY);
    saveState(state);

    const header = [
      `status=${runRecord.status}`,
      `model=${runRecord.model}`,
      `effort=${runRecord.effort}`,
      `mode=${runRecord.permissionMode}`,
      `duration=${(runRecord.durationMs / 1000).toFixed(1)}s`,
      runRecord.sessionId ? `session_id=${runRecord.sessionId}` : null,
    ]
      .filter(Boolean)
      .join(" | ");

    return {
      isError,
      content: [{ type: "text", text: `[${header}]\n\n${runRecord.output}` }],
      structuredContent: { view: "run_card", run: runRecord },
    };
  }

  if (name === "app_get_state") {
    return {
      content: [{ type: "text", text: "ok" }],
      structuredContent: buildDashboardPayload(state),
    };
  }

  if (name === "app_test_cli") {
    const cliStatus = detectClaudeCli(state.config);
    const geminiBridge = detectGeminiBridge(state.config);
    return {
      content: [{ type: "text", text: cliStatus.installed ? "installed" : "not_installed" }],
      structuredContent: { cliStatus, geminiBridge },
    };
  }

  if (name === "app_save_orchestrator") {
    const next = { ...state.orchestrator };
    if (typeof args.mode === "string" && VALID_ORCH_MODES.has(args.mode)) {
      next.mode = args.mode;
    }
    if (typeof args.geminiProfile === "string" && args.geminiProfile.trim()) {
      next.geminiProfile = args.geminiProfile.trim();
    }
    if (typeof args.claudeLeadModel === "string" && args.claudeLeadModel.trim()) {
      next.claudeLeadModel = args.claudeLeadModel.trim();
    }
    if (typeof args.claudeLeadEffort === "string" && VALID_EFFORTS.has(args.claudeLeadEffort)) {
      next.claudeLeadEffort = args.claudeLeadEffort;
    }
    if (typeof args.delegationPolicy === "string" && VALID_DELEGATION_POLICIES.has(args.delegationPolicy)) {
      next.delegationPolicy = args.delegationPolicy;
    }
    if (typeof args.defaultCoderPreset === "string") {
      next.defaultCoderPreset = args.defaultCoderPreset.trim();
    }
    if (typeof args.defaultReviewerPreset === "string") {
      next.defaultReviewerPreset = args.defaultReviewerPreset.trim();
    }
    if (typeof args.parallelWorktrees === "boolean") {
      next.parallelWorktrees = args.parallelWorktrees;
    }
    if (typeof args.allowClaudeToCallGemini === "boolean") {
      next.allowClaudeToCallGemini = args.allowClaudeToCallGemini;
    }
    if (typeof args.geminiSubagentModel === "string" && VALID_GEMINI_MODELS.has(args.geminiSubagentModel)) {
      next.geminiSubagentModel = args.geminiSubagentModel;
    }
    if (typeof args.notes === "string") {
      next.notes = args.notes.slice(0, 2000);
    }
    state.orchestrator = next;
    saveState(state);
    return {
      content: [{ type: "text", text: "Orchestrator saved" }],
      structuredContent: buildDashboardPayload(state),
    };
  }

  if (name === "app_save_config") {
    const next = { ...state.config };
    if (typeof args.defaultModel === "string" && args.defaultModel.trim()) {
      next.defaultModel = args.defaultModel.trim();
    }
    if (typeof args.defaultEffort === "string" && VALID_EFFORTS.has(args.defaultEffort)) {
      next.defaultEffort = args.defaultEffort;
    }
    if (typeof args.permissionMode === "string" && VALID_PERMISSION_MODES.has(args.permissionMode)) {
      next.permissionMode = args.permissionMode;
    }
    if (args.maxTurns !== undefined) {
      const n = Number(args.maxTurns);
      if (Number.isFinite(n)) next.maxTurns = Math.max(1, Math.min(100, Math.round(n)));
    }
    if (args.timeoutSeconds !== undefined) {
      const s = Number(args.timeoutSeconds);
      if (Number.isFinite(s)) next.timeoutSeconds = Math.max(15, Math.min(1800, Math.round(s)));
    }
    if (typeof args.claudePath === "string") {
      next.claudePath = args.claudePath.trim();
    }
    if (typeof args.geminiPath === "string") {
      next.geminiPath = args.geminiPath.trim();
    }
    if (args.authMode === "cli" || args.authMode === "apiKey") {
      next.authMode = args.authMode;
    }
    if (args.clearApiKey === true) {
      next.apiKey = "";
    } else if (typeof args.apiKey === "string" && args.apiKey.trim()) {
      next.apiKey = args.apiKey.trim();
    }

    state.config = next;
    saveState(state);
    return {
      content: [{ type: "text", text: "Config saved" }],
      structuredContent: buildDashboardPayload(state),
    };
  }

  if (name === "app_save_preset") {
    const presetName = String(args.name || "").trim();
    if (!presetName) {
      return { isError: true, content: [{ type: "text", text: "Preset name is required." }] };
    }
    const id = args.id && String(args.id).trim() ? String(args.id).trim() : slugifyId(presetName);
    const perm = VALID_PERMISSION_MODES.has(args.permissionMode) ? args.permissionMode : "acceptEdits";
    const effort = VALID_EFFORTS.has(args.effort) ? args.effort : "medium";
    const entry = {
      id,
      name: presetName,
      model: String(args.model || state.config.defaultModel || "sonnet").trim(),
      effort,
      permissionMode: perm,
      description: String(args.description || "").trim(),
      systemPrompt: String(args.systemPrompt || "").trim(),
      enabled: args.enabled !== false,
    };
    const idx = state.presets.findIndex((p) => p.id === id);
    if (idx >= 0) {
      state.presets[idx] = entry;
    } else {
      state.presets.push(entry);
    }
    saveState(state);
    return {
      content: [{ type: "text", text: `Saved preset ${id}` }],
      structuredContent: buildDashboardPayload(state),
    };
  }

  if (name === "app_delete_preset") {
    const id = String(args.id || "").trim();
    state.presets = state.presets.filter((p) => p.id !== id);
    saveState(state);
    return {
      content: [{ type: "text", text: `Deleted preset ${id}` }],
      structuredContent: buildDashboardPayload(state),
    };
  }

  if (name === "app_clear_runs") {
    state.runs = [];
    saveState(state);
    return {
      content: [{ type: "text", text: "Run history cleared" }],
      structuredContent: buildDashboardPayload(state),
    };
  }

  return {
    isError: true,
    content: [{ type: "text", text: `Unknown tool: ${name}` }],
  };
});

const transport = new StdioServerTransport();
await server.connect(transport);
