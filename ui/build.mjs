import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const entryFile = path.join(__dirname, "app.js");
const outDir = path.join(__dirname, "dist");
const outFile = path.join(outDir, "app.html");

const result = await esbuild.build({
  entryPoints: [entryFile],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["es2020"],
  minify: true,
  write: false,
});

const bundledJs = result.outputFiles[0].text.replace(/<\/script>/gi, "<\\/script>");

const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Claude Subagents</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      background: var(--color-background-primary, #0f1115);
      color: var(--color-text-primary, #f3f4f6);
      font-family: var(--font-sans, system-ui, -apple-system, sans-serif);
      font-size: 13px;
      line-height: 1.45;
    }
    .container { padding: 14px 16px; max-width: 860px; margin: 0 auto; }
    .header-bar {
      display: flex; align-items: center; justify-content: space-between;
      gap: 10px; flex-wrap: wrap; padding-bottom: 10px; margin-bottom: 10px;
      border-bottom: 1px solid var(--color-border-primary, #2a2f3a);
    }
    .topology-bar {
      display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
      padding: 7px 10px; margin-bottom: 10px; border-radius: 8px;
      background: var(--color-background-secondary, #171a21);
      border: 1px solid var(--color-border-primary, #2a2f3a);
      font-size: 12px; color: var(--color-text-secondary, #9ca3af);
    }
    .topo-node strong { color: var(--color-text-primary, #f3f4f6); font-weight: 600; }
    .topo-arrow { color: var(--color-ring-primary, #6366f1); font-weight: 700; }
    .title { font-size: 15px; font-weight: 600; }
    .title-sm { font-size: 13px; font-weight: 600; }
    .section-label { font-size: 12px; font-weight: 600; color: var(--color-text-secondary, #9ca3af); margin-bottom: 6px; }
    .muted { font-size: 12px; color: var(--color-text-secondary, #9ca3af); }
    .hint-text { font-size: 12px; color: var(--color-text-tertiary, #6b7280); margin-top: 4px; }
    .strong { font-weight: 600; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }
    .stack { display: flex; flex-direction: column; gap: 8px; }
    .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 8px; }
    .grid-3 { display: grid; grid-template-columns: repeat(auto-fit, minmax(185px, 1fr)); gap: 8px; }
    .row-between { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
    .row-gap { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .card {
      background: var(--color-background-secondary, #171a21);
      border: 1px solid var(--color-border-primary, #2a2f3a);
      border-radius: 10px;
      padding: 10px 12px;
      margin-bottom: 10px;
    }
    .stack .card { margin-bottom: 0; }
    .select-card {
      text-align: left; width: 100%; cursor: pointer; font-family: inherit;
      background: var(--color-background-secondary, #171a21);
      border: 1px solid var(--color-border-primary, #2a2f3a);
      border-radius: 10px; padding: 10px 12px; color: inherit;
      transition: border-color 0.15s ease, background 0.15s ease;
    }
    .select-card:hover { border-color: var(--color-border-secondary, #4b5563); }
    .select-card.selected {
      border-color: var(--color-ring-primary, #6366f1);
      box-shadow: inset 0 0 0 1px var(--color-ring-primary, #6366f1);
      background: var(--color-background-tertiary, #1c2029);
    }
    .check-dot {
      font-size: 12px; font-weight: 700;
      color: var(--color-ring-primary, #6366f1);
    }
    .effort-row { display: flex; gap: 6px; flex-wrap: wrap; }
    .effort-pill {
      display: inline-flex; align-items: center; gap: 5px; cursor: pointer; font-family: inherit;
      padding: 6px 10px; border-radius: 8px; font-size: 12px; font-weight: 500;
      background: var(--color-background-primary, #0f1115);
      color: var(--color-text-primary, #f3f4f6);
      border: 1px solid var(--color-border-primary, #2a2f3a);
    }
    .effort-pill:hover { border-color: var(--color-border-secondary, #4b5563); }
    .effort-pill.selected {
      border-color: var(--color-ring-primary, #6366f1);
      box-shadow: inset 0 0 0 1px var(--color-ring-primary, #6366f1);
      background: var(--color-background-tertiary, #1c2029);
    }
    .mini-badge {
      font-size: 11px; padding: 1px 6px; border-radius: 999px;
      background: var(--color-background-tertiary, #222631);
      color: var(--color-text-secondary, #cbd5e1);
    }
    .mini-badge.warn {
      background: var(--color-background-warning, rgba(245, 158, 11, 0.18));
      color: var(--color-text-warning, #fbbf24);
    }
    .banner {
      border-radius: 10px;
      padding: 10px 12px;
      border: 1px solid var(--color-border-secondary, #4b5563);
    }
    .banner-warning {
      background: var(--color-background-warning, rgba(217, 119, 6, 0.14));
      border-color: var(--color-border-warning, rgba(217, 119, 6, 0.45));
    }
    .banner-title { font-weight: 600; color: var(--color-text-warning, #fbbf24); margin-bottom: 4px; }
    .cmd-row {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      background: var(--color-background-tertiary, #111318);
      border: 1px solid var(--color-border-primary, #2a2f3a);
      border-radius: 6px; padding: 5px 8px;
    }
    .cmd-row code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; overflow-x: auto; }
    .pill {
      display: inline-flex; align-items: center; gap: 5px;
      font-size: 12px; padding: 2px 8px; border-radius: 999px;
      background: var(--color-background-tertiary, #222631);
      border: 1px solid var(--color-border-primary, #2e3440);
      color: var(--color-text-secondary, #cbd5e1);
    }
    .badge-info { background: var(--color-background-info, rgba(99, 102, 241, 0.18)); color: var(--color-text-info, #a5b4fc); border-color: transparent; }
    .badge-success { background: var(--color-background-success, rgba(16, 185, 129, 0.16)); color: var(--color-text-success, #34d399); border-color: transparent; }
    .badge-warning { background: var(--color-background-warning, rgba(245, 158, 11, 0.16)); color: var(--color-text-warning, #fbbf24); border-color: transparent; }
    .badge-danger { background: var(--color-background-danger, rgba(239, 68, 68, 0.16)); color: var(--color-text-danger, #f87171); border-color: transparent; }
    .dot { width: 7px; height: 7px; border-radius: 999px; display: inline-block; }
    .dot-ok { background: var(--color-text-success, #10b981); }
    .dot-warn { background: var(--color-text-warning, #f59e0b); }
    .tabs, .segmented {
      display: inline-flex; gap: 4px; padding: 3px; border-radius: 8px;
      background: var(--color-background-tertiary, #1c2029);
      border: 1px solid var(--color-border-primary, #2a2f3a);
      flex-wrap: wrap;
    }
    .tab-btn, .seg-btn {
      border: 0; background: transparent; cursor: pointer; font-family: inherit;
      padding: 5px 10px; border-radius: 6px; font-size: 12px; font-weight: 500;
      color: var(--color-text-secondary, #9ca3af);
    }
    .tab-btn.active, .seg-btn.active {
      background: var(--color-background-secondary, #2a303d);
      color: var(--color-text-primary, #f9fafb);
    }
    .btn {
      border: 1px solid var(--color-border-primary, #374151);
      background: var(--color-background-tertiary, #222631);
      color: var(--color-text-primary, #f3f4f6);
      border-radius: 6px; padding: 6px 10px; font-size: 12px; font-weight: 500; cursor: pointer; font-family: inherit;
    }
    .btn:hover { filter: brightness(1.08); }
    .btn-sm { padding: 3px 8px; }
    .btn-primary {
      background: var(--color-ring-primary, #6366f1);
      color: var(--color-text-inverse, #ffffff);
      border-color: transparent;
    }
    .btn-danger { color: var(--color-text-danger, #f87171); }
    .btn-link {
      border: 0; background: transparent; padding: 0; cursor: pointer; font-family: inherit;
      font-size: 12px; color: var(--color-text-info, #818cf8);
    }
    .switch {
      position: relative; width: 34px; height: 20px; border-radius: 999px; border: 0; cursor: pointer; padding: 0;
      background: var(--color-border-primary, #374151); transition: background 0.15s ease;
    }
    .switch.on { background: var(--color-ring-primary, #6366f1); }
    .switch-knob {
      position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 999px;
      background: #ffffff; transition: transform 0.15s ease;
    }
    .switch.on .switch-knob { transform: translateX(14px); }
    .field-label { display: block; font-size: 12px; font-weight: 500; color: var(--color-text-secondary, #9ca3af); margin-bottom: 5px; }
    .input {
      width: 100%; padding: 6px 8px; border-radius: 6px; font-size: 12px;
      background: var(--color-background-primary, #0f1115);
      color: var(--color-text-primary, #f3f4f6);
      border: 1px solid var(--color-border-primary, #374151);
      font-family: inherit;
    }
    .range-input { width: 100%; accent-color: var(--color-ring-primary, #6366f1); cursor: pointer; }
    .meta-line { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .output-box {
      margin: 0; padding: 8px; border-radius: 6px; max-height: 220px; overflow: auto;
      background: var(--color-background-primary, #0b0d11);
      border: 1px solid var(--color-border-primary, #2a2f3a);
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 12px; white-space: pre-wrap; word-break: break-word;
    }
  </style>
</head>
<body>
  <div id="root"></div>
  <script>${bundledJs}</script>
</body>
</html>
`;

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(outFile, html, "utf8");
console.log(`Built ${outFile} (${Buffer.byteLength(html, "utf8")} bytes)`);
