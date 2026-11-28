import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, "..");

function parseDataDir(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--data-dir" && argv[i + 1]) return path.resolve(argv[i + 1]);
    if (arg.startsWith("--data-dir=")) {
      const val = arg.slice("--data-dir=".length);
      if (val) return path.resolve(val);
    }
  }
  return path.join(PLUGIN_ROOT, "data");
}

const DATA_DIR = parseDataDir(process.argv.slice(2));
const STATE_PATH = path.join(DATA_DIR, "state.json");

function loadBridgeConfig() {
  try {
    if (fs.existsSync(STATE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(STATE_PATH, "utf8"));
      return {
        geminiPath: parsed?.config?.geminiPath || "",
        defaultGeminiModel: parsed?.orchestrator?.geminiSubagentModel || "flash",
      };
    }
  } catch {
    // ignore
  }
  return { geminiPath: "", defaultGeminiModel: "flash" };
}

function findGeminiCli(customPath) {
  const candidates = [];
  if (customPath && customPath.trim()) candidates.push(customPath.trim());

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
  } else {
    candidates.push("/usr/local/bin/gemini", path.join(os.homedir(), ".npm-global", "bin", "gemini"));
  }

  for (const c of candidates) {
    const norm = path.normalize(c);
    if (fs.existsSync(norm)) return norm;
  }
  return null;
}

function getAntigravityEnv() {
  const lsAddress = process.env.ANTIGRAVITY_LS_ADDRESS || "";
  const csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN || "";
  const appDataDir =
    process.env.ANTIGRAVITY_APP_DATA_DIR ||
    path.join(os.homedir(), ".gemini", "antigravity");
  const projectId = process.env.ANTIGRAVITY_PROJECT_ID || "";
  return {
    ready: Boolean(lsAddress && csrfToken),
    lsAddress,
    csrfToken,
    appDataDir,
    projectId,
  };
}

async function callConversationService(lsAddress, csrfToken, method, body) {
  const res = await fetch(
    `http://${lsAddress}/product.v1.ConversationService/${method}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Connect-Protocol-Version": "1",
        "x-antigravity-csrf-token": csrfToken,
      },
      body: JSON.stringify(body),
    }
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`ConversationService/${method} HTTP ${res.status}: ${errText}`);
  }
  return res.json();
}

function readTranscriptResponse(appDataDir, conversationId) {
  const logsDir = path.join(appDataDir, "brain", conversationId, ".system_generated", "logs");
  const compactPath = path.join(logsDir, "transcript.jsonl");
  const fullPath = path.join(logsDir, "transcript_full.jsonl");
  if (!fs.existsSync(compactPath)) return null;

  const lines = fs.readFileSync(compactPath, "utf8").split(/\r?\n/).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try {
      const entry = JSON.parse(lines[i]);
      if (entry?.type === "PLANNER_RESPONSE" && typeof entry.content === "string") {
        if (
          Array.isArray(entry.truncated_fields) &&
          entry.truncated_fields.includes("content") &&
          fs.existsSync(fullPath)
        ) {
          const fullLines = fs.readFileSync(fullPath, "utf8").split(/\r?\n/).filter(Boolean);
          for (let j = fullLines.length - 1; j >= 0; j -= 1) {
            try {
              const fullEntry = JSON.parse(fullLines[j]);
              if (
                fullEntry?.step_index === entry.step_index &&
                typeof fullEntry.content === "string"
              ) {
                return fullEntry.content;
              }
            } catch {
              // ignore malformed line
            }
          }
        }
        return entry.content;
      }
    } catch {
      // ignore malformed line
    }
  }
  return null;
}

function runGeminiCli(binPath, prompt, model, cwd, timeoutMs) {
  return new Promise((resolve) => {
    const args = ["-p"];
    if (model) args.push("-m", model);
    const isWinCmd = process.platform === "win32" && /\.(cmd|bat)$/i.test(binPath);
    const child = spawn(binPath, args, {
      cwd: cwd || process.cwd(),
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
    }, timeoutMs);

    child.stdout.on("data", (d) => {
      stdout += d.toString("utf8");
    });
    child.stderr.on("data", (d) => {
      stderr += d.toString("utf8");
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
      // ignore
    }
  });
}

const server = new Server(
  { name: "antigravity-gemini-bridge", version: "1.0.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "list_gemini_models",
      description:
        "List available Gemini subagent tiers (pro, flash, flash_lite) and check which Gemini backend is active (Antigravity ConversationService or standalone gemini CLI).",
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "run_gemini_subagent",
      description:
        "Delegate a subtask from Claude Code to a Gemini subagent via Antigravity ConversationService (or standalone gemini CLI fallback) and return its response.",
      inputSchema: {
        type: "object",
        required: ["prompt"],
        properties: {
          prompt: {
            type: "string",
            description: "Clear task instruction for the Gemini subagent.",
          },
          model: {
            type: "string",
            description: "Gemini tier alias ('pro', 'flash', 'flash_lite') or model ID.",
          },
          title: {
            type: "string",
            description: "Optional short title for the Antigravity subagent conversation.",
          },
          cwd: {
            type: "string",
            description: "Optional working directory context.",
          },
          wait: {
            type: "boolean",
            description: "Wait for the Gemini subagent to finish (default: true).",
          },
          timeout_seconds: {
            type: "number",
            description: "Max seconds to wait when wait=true (default: 300).",
          },
        },
      },
    },
    {
      name: "get_gemini_subagent_status",
      description:
        "Check the status and output of a previously launched Antigravity Gemini subagent conversation.",
      inputSchema: {
        type: "object",
        required: ["conversation_id"],
        properties: {
          conversation_id: {
            type: "string",
            description: "Conversation ID returned by run_gemini_subagent.",
          },
        },
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: rawArgs } = request.params;
  const args = rawArgs && typeof rawArgs === "object" ? rawArgs : {};
  const cfg = loadBridgeConfig();
  const agy = getAntigravityEnv();
  const geminiCli = findGeminiCli(cfg.geminiPath);

  if (name === "list_gemini_models") {
    const activeBackend = agy.ready ? "antigravity" : geminiCli ? "gemini_cli" : "none";
    const models = [
      { id: "pro", label: "Gemini Pro", description: "Best for complex reasoning & architecture" },
      { id: "flash", label: "Gemini Flash", description: "Fast, balanced everyday subagent" },
      { id: "flash_lite", label: "Gemini Flash Lite", description: "Lightest & fastest for quick lookups" },
    ];
    return {
      content: [
        {
          type: "text",
          text: `Active Gemini backend: ${activeBackend}\nDefault tier: ${cfg.defaultGeminiModel}\nAvailable tiers: ${models.map((m) => `${m.id} (${m.label})`).join(", ")}`,
        },
      ],
      structuredContent: {
        activeBackend,
        antigravityReady: agy.ready,
        geminiCliReady: Boolean(geminiCli),
        defaultModel: cfg.defaultGeminiModel,
        models,
      },
    };
  }

  if (name === "get_gemini_subagent_status") {
    const conversationId = String(args.conversation_id || "").trim();
    if (!conversationId) {
      return { isError: true, content: [{ type: "text", text: "Missing conversation_id." }] };
    }
    if (!agy.ready) {
      return {
        isError: true,
        content: [{ type: "text", text: "Antigravity ConversationService env vars are not available in this session." }],
      };
    }
    const conv = await callConversationService(agy.lsAddress, agy.csrfToken, "GetConversation", {
      conversationId,
    });
    const runState = conv?.state?.runState || "UNKNOWN";
    const transcriptText =
      runState === "RUN_STATE_IDLE" ? readTranscriptResponse(agy.appDataDir, conversationId) : null;
    const output = transcriptText || conv?.state?.summary || "";
    return {
      content: [{ type: "text", text: `conversationId=${conversationId} | state=${runState}\n\n${output}` }],
      structuredContent: { conversationId, runState, summary: conv?.state?.summary || "", output },
    };
  }

  if (name === "run_gemini_subagent") {
    const prompt = String(args.prompt || "").trim();
    if (!prompt) {
      return { isError: true, content: [{ type: "text", text: "Missing required `prompt`." }] };
    }
    const model = String(args.model || cfg.defaultGeminiModel || "flash").trim();
    const wait = args.wait !== false;
    const timeoutSeconds = Math.max(10, Math.min(1800, Number(args.timeout_seconds || 300)));
    const finalPrompt = args.cwd ? `Working directory: ${args.cwd}\n\n${prompt}` : prompt;

    if (agy.ready) {
      const body = {
        title: String(args.title || "Claude → Gemini Subagent"),
        model,
        tags: ["claude-subagent-bridge"],
        prompt: [{ text: finalPrompt }],
      };
      if (agy.projectId && agy.projectId !== "outside-of-project") {
        body.projectId = agy.projectId;
      }

      const created = await callConversationService(agy.lsAddress, agy.csrfToken, "CreateConversation", body);
      const conversationId = created?.conversation?.id;
      if (!conversationId) {
        return {
          isError: true,
          content: [{ type: "text", text: "Antigravity CreateConversation did not return a conversation ID." }],
        };
      }

      if (!wait) {
        return {
          content: [{ type: "text", text: `Started Gemini subagent (${model}): conversationId=${conversationId}` }],
          structuredContent: { backend: "antigravity", conversationId, model, status: "running", output: "" },
        };
      }

      const deadline = Date.now() + timeoutSeconds * 1000;
      let runState = created?.conversation?.state?.runState || "RUN_STATE_RUNNING";
      let summary = created?.conversation?.state?.summary || "";

      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 1500));
        const conv = await callConversationService(agy.lsAddress, agy.csrfToken, "GetConversation", {
          conversationId,
        });
        runState = conv?.state?.runState || runState;
        summary = conv?.state?.summary || summary;
        if (runState === "RUN_STATE_IDLE") break;
      }

      const transcriptText = readTranscriptResponse(agy.appDataDir, conversationId);
      const output = transcriptText || summary || `Completed with state ${runState}.`;
      const timedOut = runState !== "RUN_STATE_IDLE";

      return {
        isError: timedOut,
        content: [
          {
            type: "text",
            text: `[backend=antigravity | model=${model} | conversationId=${conversationId} | state=${runState}]\n\n${output}`,
          },
        ],
        structuredContent: {
          backend: "antigravity",
          conversationId,
          model,
          status: timedOut ? "timeout" : "success",
          output,
        },
      };
    }

    if (geminiCli) {
      const res = await runGeminiCli(geminiCli, finalPrompt, model, args.cwd, timeoutSeconds * 1000);
      const output = (res.stdout || res.stderr || "").trim() || "No output returned.";
      const isError = res.timedOut || res.code !== 0;
      return {
        isError,
        content: [{ type: "text", text: `[backend=gemini_cli | model=${model}]\n\n${output}` }],
        structuredContent: {
          backend: "gemini_cli",
          conversationId: null,
          model,
          status: res.timedOut ? "timeout" : isError ? "error" : "success",
          output,
        },
      };
    }

    return {
      isError: true,
      content: [
        {
          type: "text",
          text: "No Gemini backend available. Run inside Antigravity (which provides ANTIGRAVITY_LS_ADDRESS + ANTIGRAVITY_CSRF_TOKEN) or install Gemini CLI (`npm install -g @google/gemini-cli`).",
        },
      ],
    };
  }

  return { isError: true, content: [{ type: "text", text: `Unknown tool: ${name}` }] };
});

const transport = new StdioServerTransport();
await server.connect(transport);
