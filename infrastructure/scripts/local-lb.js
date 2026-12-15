import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";

const rootDir = process.cwd();
const nginxConfigRel = "infrastructure/nginx/nginx.local.conf";
const nginxConfigAbs = path.join(rootDir, "infrastructure", "nginx", "nginx.local.conf");
const runtimeDir = path.join(rootDir, ".nginx-runtime");
const nginxPrefix = `${rootDir.replace(/\\/g, "/")}/`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function spawnNpmArgs(npmArgs) {
  return process.platform === "win32"
    ? { cmd: "cmd.exe", args: ["/d", "/s", "/c", "npm", ...npmArgs] }
    : { cmd: "npm", args: npmArgs };
}

function killProcessTree(child) {
  if (!child || !child.pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    try {
      child.kill("SIGTERM");
    } catch {
      // Ignore already exited child
    }
  }
}

function findNginxBinary() {
  const explicit = process.env["NGINX_BIN"]?.trim();
  if (explicit) {
    if (fs.existsSync(explicit)) return explicit;
    throw new Error(`NGINX_BIN points to a missing file: ${explicit}`);
  }

  const lookupCmd = process.platform === "win32" ? "where" : "which";
  const lookup = spawnSync(lookupCmd, ["nginx"], { encoding: "utf8" });
  if (lookup.status === 0 && lookup.stdout) {
    const first = lookup.stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);
    if (first && fs.existsSync(first)) return first;
  }

  if (process.platform === "win32") {
    const localAppData = process.env["LOCALAPPDATA"] || "";
    const userProfile = process.env["USERPROFILE"] || "";
    const directCandidates = [
      "C:\\nginx\\nginx.exe",
      "C:\\tools\\nginx\\nginx.exe",
      path.join(userProfile, "scoop", "shims", "nginx.exe"),
      path.join(localAppData, "Microsoft", "WinGet", "Links", "nginx.exe"),
    ];
    for (const cand of directCandidates) {
      if (cand && fs.existsSync(cand)) return cand;
    }

    // Check C:\nginx*\nginx.exe
    try {
      for (const entry of fs.readdirSync("C:\\", { withFileTypes: true })) {
        if (entry.isDirectory() && entry.name.toLowerCase().startsWith("nginx")) {
          const exe = path.join("C:\\", entry.name, "nginx.exe");
          if (fs.existsSync(exe)) return exe;
        }
      }
    } catch {
      // Ignore permission errors scanning C:\
    }

    // Check WinGet Packages\*nginx*\*\nginx.exe (shallow 2-level scan)
    const wingetPkgs = path.join(localAppData, "Microsoft", "WinGet", "Packages");
    if (fs.existsSync(wingetPkgs)) {
      try {
        for (const pkg of fs.readdirSync(wingetPkgs, { withFileTypes: true })) {
          if (!pkg.isDirectory() || !pkg.name.toLowerCase().includes("nginx")) continue;
          const pkgDir = path.join(wingetPkgs, pkg.name);
          const directExe = path.join(pkgDir, "nginx.exe");
          if (fs.existsSync(directExe)) return directExe;
          for (const sub of fs.readdirSync(pkgDir, { withFileTypes: true })) {
            if (!sub.isDirectory()) continue;
            const nestedExe = path.join(pkgDir, sub.name, "nginx.exe");
            if (fs.existsSync(nestedExe)) return nestedExe;
          }
        }
      } catch {
        // Ignore scan errors
      }
    }
  }

  return null;
}

function ensureNginxRuntimeDirs() {
  const dirs = [
    path.join(runtimeDir, "logs"),
    path.join(runtimeDir, "temp", "client_body"),
    path.join(runtimeDir, "temp", "proxy"),
    path.join(runtimeDir, "temp", "fastcgi"),
    path.join(runtimeDir, "temp", "uwsgi"),
    path.join(runtimeDir, "temp", "scgi"),
  ];
  for (const dir of dirs) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function isPortListening(port, host = "127.0.0.1") {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host });
    socket.setTimeout(800);
    socket.on("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.on("timeout", () => {
      socket.destroy();
      resolve(false);
    });
    socket.on("error", () => {
      socket.destroy();
      resolve(false);
    });
  });
}

async function waitForHttp(url, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (res.status >= 200 && res.status < 500) {
        return res.status;
      }
    } catch {
      // Retry until ready
    }
    await sleep(300);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function buildAllowedOriginsEnv() {
  const defaults = [
    "http://localhost:8080",
    "http://127.0.0.1:8080",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
  ];
  const existing = (process.env["ALLOWED_ORIGINS"] || "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  return Array.from(new Set([...existing, ...defaults])).join(",");
}

const nginxErrorLogRel = ".nginx-runtime/logs/error.log";

function validateNginxConfig(nginxBin) {
  const res = spawnSync(
    nginxBin,
    ["-t", "-p", nginxPrefix, "-e", nginxErrorLogRel, "-c", nginxConfigRel],
    {
      cwd: rootDir,
      encoding: "utf8",
    },
  );
  if (res.status !== 0) {
    throw new Error(
      `NGINX config validation failed:\n${res.stdout || ""}\n${res.stderr || ""}`.trim(),
    );
  }
}

function stopNginx(nginxBin) {
  const quit = spawnSync(
    nginxBin,
    ["-p", nginxPrefix, "-e", nginxErrorLogRel, "-c", nginxConfigRel, "-s", "quit"],
    {
      cwd: rootDir,
      stdio: "ignore",
    },
  );
  if (quit.status !== 0) {
    spawnSync(
      nginxBin,
      ["-p", nginxPrefix, "-e", nginxErrorLogRel, "-c", nginxConfigRel, "-s", "stop"],
      {
        cwd: rootDir,
        stdio: "ignore",
      },
    );
  }
}

function spawnBackendReplica(port, label, quiet = false) {
  const { cmd, args } = spawnNpmArgs(["run", "--workspace=@handover/backend", "start"]);
  const child = spawn(cmd, args, {
    cwd: rootDir,
    stdio: quiet ? "ignore" : "inherit",
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      TRUST_PROXY_HOPS: "1",
      ALLOWED_ORIGINS: buildAllowedOriginsEnv(),
    },
  });
  console.log(`[lb] Spawned ${label} on http://127.0.0.1:${port} (pid=${child.pid})`);
  return child;
}

function spawnFrontendDev(quiet = false) {
  const { cmd, args } = spawnNpmArgs(["run", "--workspace=@handover/frontend", "dev"]);
  const child = spawn(cmd, args, {
    cwd: rootDir,
    stdio: quiet ? "ignore" : "inherit",
    env: {
      ...process.env,
      VITE_API_BASE_URL: "http://localhost:8080",
    },
  });
  console.log(
    `[lb] Spawned frontend on http://127.0.0.1:5173 (VITE_API_BASE_URL=http://localhost:8080, pid=${child.pid})`,
  );
  return child;
}

function spawnForensics(quiet = false) {
  const child = spawn("node", ["infrastructure/scripts/local-prod.js", "forensics"], {
    cwd: rootDir,
    stdio: quiet ? "ignore" : "inherit",
    env: { ...process.env },
  });
  console.log(`[lb] Spawned forensics on http://127.0.0.1:8000 (pid=${child.pid})`);
  return child;
}

function startNginxProcess(nginxBin) {
  const child = spawn(nginxBin, ["-p", nginxPrefix, "-e", nginxErrorLogRel, "-c", nginxConfigRel], {
    cwd: rootDir,
    stdio: "inherit",
    detached: false,
  });
  return child;
}

function requireNginx() {
  if (!fs.existsSync(nginxConfigAbs)) {
    throw new Error(`Missing NGINX config: ${nginxConfigAbs}`);
  }
  const nginxBin = findNginxBinary();
  if (!nginxBin) {
    console.error(
      [
        "[lb] ERROR: Native NGINX binary not found.",
        "Install NGINX natively (no Docker) or set NGINX_BIN=/full/path/to/nginx:",
        "  Windows (WinGet): winget install nginxinc.nginx",
        "  macOS (Homebrew): brew install nginx",
        "  Ubuntu / Debian : sudo apt install nginx",
      ].join("\n"),
    );
    process.exit(1);
  }
  return nginxBin;
}

async function runStartMode() {
  const nginxBin = requireNginx();
  ensureNginxRuntimeDirs();
  validateNginxConfig(nginxBin);
  console.log(`[lb] Using NGINX: ${nginxBin}`);
  console.log(`[lb] Validated ${nginxConfigRel}`);

  const children = [];
  let nginxStarted = false;
  let shuttingDown = false;

  const cleanup = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log("\n[lb] Shutting down NGINX and all child replicas...");
    if (nginxStarted) stopNginx(nginxBin);
    for (const child of children) {
      killProcessTree(child);
    }
    process.exit(0);
  };

  process.on("SIGINT", cleanup);
  process.on("SIGTERM", cleanup);

  if (await isPortListening(8080)) {
    console.error("[lb] ERROR: Port 127.0.0.1:8080 is already in use. Stop existing NGINX first.");
    process.exit(1);
  }
  if ((await isPortListening(5001)) || (await isPortListening(5002))) {
    console.error("[lb] ERROR: Port 5001 or 5002 is already in use.");
    process.exit(1);
  }

  children.push(spawnBackendReplica(5001, "backend-1"));
  children.push(spawnBackendReplica(5002, "backend-2"));

  if (await isPortListening(8000)) {
    console.log("[lb] Forensics already listening on 127.0.0.1:8000 — reusing existing process.");
  } else {
    children.push(spawnForensics());
  }

  if (await isPortListening(5173)) {
    console.log("[lb] Frontend already listening on 127.0.0.1:5173 — reusing existing process.");
  } else {
    children.push(spawnFrontendDev());
  }

  await Promise.all([
    waitForHttp("http://127.0.0.1:5001/api/health", 30000),
    waitForHttp("http://127.0.0.1:5002/api/health", 30000),
    waitForHttp("http://127.0.0.1:5173/", 45000),
  ]);

  const nginxChild = startNginxProcess(nginxBin);
  children.push(nginxChild);
  nginxStarted = true;
  await waitForHttp("http://127.0.0.1:8080/healthz", 10000);

  console.log("=================================================================");
  console.log("[lb] Handover Native NGINX Load Balancer is LIVE!");
  console.log("     App URL      : http://localhost:8080  (or http://127.0.0.1:8080)");
  console.log("     Health probe : http://127.0.0.1:8080/healthz");
  console.log("     API Replicas : 127.0.0.1:5001 & 127.0.0.1:5002 (least_conn)");
  console.log("     Frontend     : 127.0.0.1:5173 (proxied with HMR & nonce CSP)");
  console.log("     Press Ctrl+C to stop NGINX and all replicas cleanly.");
  console.log("=================================================================");

  await new Promise(() => {});
}

async function runVerifyMode() {
  const nginxBin = requireNginx();
  ensureNginxRuntimeDirs();
  validateNginxConfig(nginxBin);
  console.log(`[lb:verify] NGINX binary: ${nginxBin}`);
  console.log(`[lb:verify] nginx -t passed for ${nginxConfigRel}`);

  if (await isPortListening(8080)) {
    throw new Error("Port 127.0.0.1:8080 is already in use; stop existing NGINX before lb:verify.");
  }
  if ((await isPortListening(5001)) || (await isPortListening(5002))) {
    throw new Error(
      "Port 5001 or 5002 is already in use; stop existing replicas before lb:verify.",
    );
  }

  const ownedChildren = [];
  let backend1 = null;
  let backend2 = null;
  let nginxStarted = false;

  try {
    backend1 = spawnBackendReplica(5001, "backend-1", true);
    backend2 = spawnBackendReplica(5002, "backend-2", true);
    ownedChildren.push(backend1, backend2);

    const frontendAlreadyUp = await isPortListening(5173);
    if (!frontendAlreadyUp) {
      ownedChildren.push(spawnFrontendDev(true));
    } else {
      console.log("[lb:verify] Reusing running frontend on 127.0.0.1:5173");
    }

    await Promise.all([
      waitForHttp("http://127.0.0.1:5001/api/health", 30000),
      waitForHttp("http://127.0.0.1:5002/api/health", 30000),
      waitForHttp("http://127.0.0.1:5173/", 45000),
    ]);

    const nginxChild = startNginxProcess(nginxBin);
    ownedChildren.push(nginxChild);
    nginxStarted = true;
    await waitForHttp("http://127.0.0.1:8080/healthz", 10000);

    // 1. Direct NGINX /healthz check
    const healthzRes = await fetch("http://127.0.0.1:8080/healthz", { cache: "no-store" });
    const healthzText = await healthzRes.text();
    if (healthzRes.status !== 200 || healthzText.trim() !== "ok") {
      throw new Error(`/healthz failed: status=${healthzRes.status} body=${healthzText}`);
    }
    console.log(`[lb:verify] PASS /healthz -> ${healthzRes.status} (${healthzText.trim()})`);

    // 2. Parallel API load distribution across 5001 and 5002
    const counts = { "127.0.0.1:5001": 0, "127.0.0.1:5002": 0, other: 0 };
    const parallelResults = await Promise.all(
      Array.from({ length: 24 }, async () => {
        const res = await fetch("http://127.0.0.1:8080/api/health", { cache: "no-store" });
        const upstream = res.headers.get("x-lb-upstream") || "";
        const body = await res.json();
        return { status: res.status, upstream, port: body?.port };
      }),
    );
    for (const r of parallelResults) {
      if (r.status !== 200) {
        throw new Error(`Expected 200 from /api/health, got ${r.status}`);
      }
      if (r.upstream.includes("127.0.0.1:5001")) counts["127.0.0.1:5001"]++;
      else if (r.upstream.includes("127.0.0.1:5002")) counts["127.0.0.1:5002"]++;
      else counts.other++;
    }
    console.log(`[lb:verify] Distribution across 24 parallel /api/health requests:`, counts);
    if (counts["127.0.0.1:5001"] === 0 || counts["127.0.0.1:5002"] === 0) {
      throw new Error(
        `Load balancer did not distribute across both replicas: ${JSON.stringify(counts)}`,
      );
    }
    console.log("[lb:verify] PASS live distribution across BOTH 127.0.0.1:5001 and 127.0.0.1:5002");

    // 3. Automatic failover when replica 5001 is killed
    console.log("[lb:verify] Stopping backend-1 (127.0.0.1:5001) to test automatic failover...");
    killProcessTree(backend1);
    backend1 = null;
    for (let i = 0; i < 20; i++) {
      if (!(await isPortListening(5001))) break;
      await sleep(150);
    }

    const failoverResults = [];
    for (let i = 0; i < 6; i++) {
      const res = await fetch("http://127.0.0.1:8080/api/health", { cache: "no-store" });
      const upstream = res.headers.get("x-lb-upstream") || "";
      const body = await res.json();
      failoverResults.push({ status: res.status, upstream, port: body?.port });
      if (res.status !== 200 || body?.port !== 5002) {
        throw new Error(
          `Failover request #${i + 1} failed: status=${res.status}, upstream=${upstream}, port=${body?.port}`,
        );
      }
    }
    console.log(
      `[lb:verify] PASS automatic failover: 6/6 requests returned 200 OK via port 5002 (upstreams: ${failoverResults.map((r) => r.upstream).join(" | ")})`,
    );

    // 4. Frontend proxy + per-request nonce CSP intact through :8080
    const fe1 = await fetch("http://127.0.0.1:8080/", { cache: "no-store" });
    const html1 = await fe1.text();
    const fe2 = await fetch("http://127.0.0.1:8080/", { cache: "no-store" });
    const csp1 = fe1.headers.get("content-security-policy") || "";
    const csp2 = fe2.headers.get("content-security-policy") || "";
    const nonce1 = csp1.match(/script-src 'self' 'nonce-([^']+)'/)?.[1];
    const nonce2 = csp2.match(/script-src 'self' 'nonce-([^']+)'/)?.[1];

    if (fe1.status !== 200 || fe2.status !== 200) {
      throw new Error(`Frontend proxy failed: status1=${fe1.status}, status2=${fe2.status}`);
    }
    if (!nonce1 || !nonce2 || nonce1 === nonce2) {
      throw new Error(
        `Per-request CSP nonces missing or static: nonce1=${nonce1} nonce2=${nonce2}`,
      );
    }
    if (!html1.includes(`nonce="${nonce1}"`)) {
      throw new Error("Frontend HTML script tags did not carry matching per-request CSP nonce");
    }
    if (fe1.headers.get("x-frame-options") !== "DENY") {
      throw new Error(`Missing X-Frame-Options: DENY on proxied frontend`);
    }
    console.log(
      `[lb:verify] PASS proxied frontend / -> 200 OK with rotating CSP nonces (${nonce1} != ${nonce2}) and X-Frame-Options: DENY`,
    );

    // 5. Live Stage 3 (NGINX WAF) & Stage 4 (Express App Firewall) enforcement through :8080
    const traceStatus = await new Promise((resolve, reject) => {
      const req = http.request(
        { hostname: "127.0.0.1", port: 8080, path: "/api/health", method: "TRACE" },
        (res) => {
          res.resume();
          resolve(res.statusCode || 0);
        },
      );
      req.on("error", reject);
      req.end();
    });
    if (traceStatus !== 405) {
      throw new Error(`Stage 3 WAF TRACE expected 405, got ${traceStatus}`);
    }
    const dotfileRes = await fetch("http://127.0.0.1:8080/.env");
    if (dotfileRes.status !== 403) {
      throw new Error(`Stage 3 WAF /.env dotfile expected 403, got ${dotfileRes.status}`);
    }
    const scannerRes = await fetch("http://127.0.0.1:8080/api/health", {
      headers: { "User-Agent": "sqlmap/1.7" },
    });
    if (scannerRes.status !== 403) {
      throw new Error(`Stage 3 WAF scanner UA expected 403, got ${scannerRes.status}`);
    }
    const badCtRes = await fetch("http://127.0.0.1:8080/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "text/plain", Origin: "http://localhost:8080" },
      body: "plain-text-body",
    });
    if (badCtRes.status !== 415) {
      throw new Error(`Stage 4 Content-Type guard expected 415, got ${badCtRes.status}`);
    }
    const protoRes = await fetch("http://127.0.0.1:8080/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:8080" },
      body: '{"__proto__":{"isAdmin":true}}',
    });
    if (protoRes.status !== 400 && protoRes.status !== 403) {
      throw new Error(`Stage 4 prototype-pollution guard expected 400/403, got ${protoRes.status}`);
    }
    console.log(
      `[lb:verify] PASS live 5-stage firewall checks: TRACE=${traceStatus}, /.env=${dotfileRes.status}, sqlmap=${scannerRes.status}, text/plain=${badCtRes.status}, __proto__=${protoRes.status}`,
    );
  } finally {
    if (nginxStarted) stopNginx(nginxBin);
    for (const child of ownedChildren) {
      killProcessTree(child);
    }
    // Give NGINX a moment to release lock/pid cleanly
    await sleep(300);
  }
}

const mode = process.argv[2] || "start";
if (mode === "verify") {
  runVerifyMode()
    .then(() => {
      console.log("[lb:verify] ALL LIVE LOAD BALANCER CHECKS PASSED.");
      process.exit(0);
    })
    .catch((err) => {
      console.error("[lb:verify] FAILED:", err instanceof Error ? err.message : err);
      process.exit(1);
    });
} else {
  runStartMode().catch((err) => {
    console.error("[lb] FAILED:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
