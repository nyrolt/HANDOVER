import { spawnSync, spawn } from "child_process";
import fs from "fs";
import path from "path";

const rootDir = process.cwd();
const frontendOutputDir = path.join(rootDir, "frontend", ".output");
const nitroMetaPath = path.join(frontendOutputDir, "nitro.json");
const frontendEntry = path.join(frontendOutputDir, "server", "index.mjs");
function spawnNpmArgs(npmArgs) {
  return process.platform === "win32"
    ? { cmd: "cmd.exe", args: ["/d", "/s", "/c", "npm", ...npmArgs] }
    : { cmd: "npm", args: npmArgs };
}

function buildLocalFrontend() {
  console.log("[handover] Building frontend in production mode (NITRO_PRESET=node-server)...");
  const { cmd, args } = spawnNpmArgs(["run", "--workspace", "@handover/frontend", "build"]);
  const result = spawnSync(cmd, args, {
    cwd: rootDir,
    stdio: "inherit",
    env: {
      ...process.env,
      NODE_ENV: "production",
      VITE_APP_ENV: "production",
      NITRO_PRESET: "node-server",
    },
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function ensureNodeFrontendBuild() {
  let preset = null;
  if (fs.existsSync(nitroMetaPath)) {
    try {
      const meta = JSON.parse(fs.readFileSync(nitroMetaPath, "utf-8"));
      preset = meta.preset;
    } catch {
      preset = null;
    }
  }
  if (!fs.existsSync(frontendEntry) || preset !== "node-server") {
    buildLocalFrontend();
  }
}

function runChild(cmd, args, env) {
  const child = spawn(cmd, args, {
    cwd: rootDir,
    stdio: "inherit",
    env,
  });
  const shutdown = (signal) => {
    if (!child.killed) child.kill(signal);
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  child.on("exit", (code) => process.exit(code ?? 0));
}

function loadRootEnvIfPresent() {
  const envPath = path.join(rootDir, ".env");
  if (!fs.existsSync(envPath)) return;
  try {
    const content = fs.readFileSync(envPath, "utf-8");
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eqIdx = line.indexOf("=");
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      if (!key || process.env[key] !== undefined) continue;
      let val = line.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      process.env[key] = val;
    }
  } catch {
    // Ignore unreadable .env; child processes will handle missing config
  }
}

function isRemoteForensicsUrl(rawUrl) {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    return host !== "127.0.0.1" && host !== "localhost" && host !== "::1" && host !== "[::1]";
  } catch {
    return false;
  }
}

function hasLocalForensicsKey() {
  if ((process.env["FORENSICS_DECRYPTION_KEY"] || "").trim().length > 0) {
    return true;
  }
  return fs.existsSync(path.join(rootDir, "forensics.key"));
}

const FORENSICS_ENV_ALLOWLIST = [
  "PATH",
  "SYSTEMROOT",
  "WINDIR",
  "TEMP",
  "TMP",
  "LANG",
  "FORENSICS_DECRYPTION_KEY",
  "TEACHER_SCAN_INTERNAL_TOKEN",
  "TEACHER_SCAN_HOST",
  "TEACHER_SCAN_PORT",
  "TEACHER_SCAN_ENV",
  "NODE_ENV",
];

function buildForensicsChildEnv(overrides = {}) {
  const env = {
    PYTHONNOUSERSITE: "1",
    PYTHONUTF8: "1",
    PYTHONIOENCODING: "utf-8",
  };
  const lookup = new Map();
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined) {
      lookup.set(k.toUpperCase(), v);
    }
  }
  for (const key of FORENSICS_ENV_ALLOWLIST) {
    const val = lookup.get(key);
    if (val !== undefined) {
      env[key] = val;
    }
  }
  return { ...env, ...overrides };
}

function resolveForensicsPython() {
  const winPy = path.join(rootDir, "forensics", ".venv", "Scripts", "python.exe");
  const unixPy = path.join(rootDir, "forensics", ".venv", "bin", "python");
  return fs.existsSync(winPy) ? winPy : fs.existsSync(unixPy) ? unixPy : "python";
}

const mode = process.argv[2] || "build";

if (mode === "build") {
  buildLocalFrontend();
} else if (mode === "frontend") {
  ensureNodeFrontendBuild();
  const host = process.env["NITRO_HOST"] || "127.0.0.1";
  const port = process.env["FRONTEND_PORT"] || "5173";
  console.log(`[handover] Starting production frontend SSR server on http://${host}:${port}`);
  runChild("node", [frontendEntry], {
    ...process.env,
    NODE_ENV: "production",
    HOST: host,
    NITRO_HOST: host,
    PORT: port,
    NITRO_PORT: port,
  });
} else if (mode === "server") {
  const host = process.env["HOST"] || "127.0.0.1";
  const port = process.env["SERVER_PORT"] || "5000";
  console.log(`[handover] Starting production API server on http://${host}:${port}`);
  const { cmd, args } = spawnNpmArgs(["run", "--workspace", "@handover/backend", "start"]);
  runChild(cmd, args, {
    ...process.env,
    NODE_ENV: "production",
    HOST: host,
    PORT: port,
  });
} else if (mode === "forensics") {
  loadRootEnvIfPresent();
  const configuredUrl = (process.env["TEACHER_SCAN_URL"] || "").trim();
  if (isRemoteForensicsUrl(configuredUrl)) {
    const safeOrigin = new URL(configuredUrl).origin;
    console.log(
      `[handover] Remote Forensics API configured (${safeOrigin}) — skipping local Forensics engine.`,
    );
    process.exit(0);
  }
  if (!hasLocalForensicsKey()) {
    console.log(
      "[handover] No local forensics.key found — skipping local Forensics engine. " +
        "Set TEACHER_SCAN_URL (https://...) and TEACHER_SCAN_INTERNAL_TOKEN in .env to use the hosted Forensics API.",
    );
    process.exit(0);
  }
  const host = (process.env["TEACHER_SCAN_HOST"] || "").trim() || "127.0.0.1";
  const pyExe = resolveForensicsPython();
  const scriptPath = path.join(rootDir, "forensics", "app.py");
  console.log(`[handover] Starting Forensics engine via ${pyExe} on ${host}`);
  runChild(pyExe, [scriptPath], buildForensicsChildEnv({ TEACHER_SCAN_HOST: host }));
} else if (mode === "forensics-host") {
  loadRootEnvIfPresent();
  if (!hasLocalForensicsKey()) {
    console.error(
      "[handover] ERROR: forensics.key (or FORENSICS_DECRYPTION_KEY) is required to host the private Forensics API server.",
    );
    process.exit(1);
  }
  const internalToken = (process.env["TEACHER_SCAN_INTERNAL_TOKEN"] || "").trim();
  if (
    !internalToken ||
    internalToken === "CHANGE_ME_RANDOM_HEX_TOKEN" ||
    internalToken.length < 32
  ) {
    console.error(
      "[handover] ERROR: Set a strong TEACHER_SCAN_INTERNAL_TOKEN (>= 32 chars) before hosting the Forensics API.",
    );
    process.exit(1);
  }
  const host = (process.env["TEACHER_SCAN_HOST"] || "").trim() || "127.0.0.1";
  const port = process.env["TEACHER_SCAN_PORT"] || "8000";
  const pyExe = resolveForensicsPython();
  const scriptPath = path.join(rootDir, "forensics", "app.py");
  console.log("=================================================================");
  console.log(`[handover] Hosting PRIVATE Forensics API (production hardened)`);
  console.log(`           Listen URL : http://${host}:${port}`);
  console.log(`           Auth       : X-Teacher-Scan-Token required on /api/inspect`);
  console.log(`           Docs / UI  : Disabled (404 on /, /docs, /redoc, /openapi.json)`);
  console.log(
    `           Expose via : HTTPS reverse proxy or cloudflared tunnel --url http://${host}:${port}`,
  );
  console.log("=================================================================");
  runChild(
    pyExe,
    [scriptPath],
    buildForensicsChildEnv({
      NODE_ENV: "production",
      TEACHER_SCAN_ENV: "production",
      TEACHER_SCAN_HOST: host,
      TEACHER_SCAN_PORT: port,
    }),
  );
} else {
  console.error(
    `Unknown mode "${mode}". Use: build | frontend | server | forensics | forensics-host`,
  );
  process.exit(1);
}
