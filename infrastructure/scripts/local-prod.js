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
  const winPy = path.join(rootDir, "forensics", ".venv", "Scripts", "python.exe");
  const unixPy = path.join(rootDir, "forensics", ".venv", "bin", "python");
  const pyExe = fs.existsSync(winPy) ? winPy : fs.existsSync(unixPy) ? unixPy : "python";
  const scriptPath = path.join(rootDir, "forensics", "app.py");
  console.log(`[handover] Starting Forensics engine via ${pyExe}`);
  runChild(pyExe, [scriptPath], { ...process.env });
} else {
  console.error(`Unknown mode "${mode}". Use: build | frontend | server | forensics`);
  process.exit(1);
}
