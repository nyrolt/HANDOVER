/**
 * Controlled Local Staging Benchmark Runner (Zero External Dependencies)
 *
 * Spawns two local Express API replicas (5001, 5002), private Python Forensics (8000),
 * and native NGINX load balancer (127.0.0.1:8080), seeds ephemeral synthetic staging data
 * (zero real student data, zero production upload modifications), runs a gradual concurrency
 * ramp across all 10 Handover workflows, records RPS, p50/p95/p99 latency, HTTP error rate,
 * DB connection utilization, API CPU/memory, background queue behavior, and LB distribution,
 * and cleans up every synthetic row & uploaded file unconditionally in `finally`.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { sql } from "../../backend/src/config/database.js";
import { hashSessionToken } from "../../backend/src/modules/auth/auth.service.js";
import { VerificationQueueService } from "../../backend/src/queues/verification.queue.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

interface Sample {
  group: "ordinary" | "auth" | "file" | "forensics";
  op: string;
  ms: number;
  status: number;
  ok: boolean;
  upstream?: string;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx]!.toFixed(1));
}

function summarize(values: number[]) {
  return {
    count: values.length,
    p50: percentile(values, 50),
    p95: percentile(values, 95),
    p99: percentile(values, 99),
    avg: values.length ? Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(1)) : 0,
  };
}

function findNginxBinary(): string | null {
  if (process.env["NGINX_BIN"] && fs.existsSync(process.env["NGINX_BIN"])) {
    return process.env["NGINX_BIN"];
  }
  const whereCmd = process.platform === "win32" ? "where" : "which";
  const res = spawnSync(whereCmd, ["nginx"], { encoding: "utf8" });
  if (res.status === 0 && res.stdout.trim()) {
    return res.stdout.trim().split(/\r?\n/)[0]!;
  }
  if (process.platform === "win32") {
    const localAppData = process.env["LOCALAPPDATA"] || "";
    const wingetRoot = path.join(localAppData, "Microsoft", "WinGet", "Packages");
    if (fs.existsSync(wingetRoot)) {
      for (const pkg of fs.readdirSync(wingetRoot)) {
        if (!pkg.toLowerCase().includes("nginx")) continue;
        const pkgDir = path.join(wingetRoot, pkg);
        for (const sub of fs.readdirSync(pkgDir)) {
          const candidate = path.join(pkgDir, sub, "nginx.exe");
          if (fs.existsSync(candidate)) return candidate;
        }
      }
    }
  }
  return null;
}

async function waitForUrl(url: string, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      // Retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function run() {
  const tag = crypto.randomBytes(4).toString("hex");
  const instId = `inst_load_${tag}`;
  const teacherId = `usr_load_t_${tag}`;
  const studentUserId = `usr_load_s_${tag}`;
  const sectionId = `sec_load_${tag}`;
  const studentRowId = `stud_load_${tag}`;
  const assignmentId = `asg_load_${tag}`;
  const teacherSessionId = `sess_load_t_${tag}`;
  const studentSessionId = `sess_load_s_${tag}`;
  const teacherRawToken = `load_t_${crypto.randomBytes(28).toString("hex")}`;
  const studentRawToken = `load_s_${crypto.randomBytes(28).toString("hex")}`;
  const forensicsToken = `load-scan-${crypto.randomBytes(12).toString("hex")}`;

  const nginxBin = findNginxBinary();
  const useNginx = Boolean(nginxBin);
  const baseUrl = useNginx ? "http://127.0.0.1:8080" : "http://127.0.0.1:5001";
  const origin = useNginx ? "http://localhost:8080" : "http://localhost:5173";

  const children: Array<ReturnType<typeof spawn>> = [];
  const createdStoragePaths: string[] = [];

  const uploadsDir = path.join(repoRoot, "uploads");
  const countUploads = () => {
    if (!fs.existsSync(uploadsDir)) return 0;
    let total = 0;
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else total++;
      }
    };
    walk(uploadsDir);
    return total;
  };
  const uploadsBefore = countUploads();

  try {
    // 1. Seed synthetic staging fixtures (isolated institution, 6 distinct concurrent VUs)
    const [existingAuth] = await sql<Array<{ auth_user_id: string }>>`
      SELECT auth_user_id::text AS auth_user_id
      FROM public.users
      WHERE auth_user_id IS NOT NULL
      LIMIT 1
    `;
    if (!existingAuth?.auth_user_id) {
      throw new Error("No auth_user_id reference found in users table for synthetic session FK.");
    }
    const refAuthUuid = existingAuth.auth_user_id;

    await sql`
      INSERT INTO public.institutions (id, name, code, created_at, updated_at)
      VALUES (${instId}, ${`Staging Load ${tag}`}, ${`LOAD_${tag}`.toUpperCase()}, NOW(), NOW())
    `;

    // Seed 6 distinct faculty accounts (VU 0..5), each owning its own section, + 1 student account
    // so multi-user concurrency reflects realistic load with 0 false 403/429s.
    const vuUsers = Array.from({ length: 6 }, (_, idx) => {
      const uid = idx === 0 ? teacherId : `usr_load_t${idx}_${tag}`;
      const sid = idx === 0 ? teacherSessionId : `sess_load_t${idx}_${tag}`;
      const secId = idx === 0 ? sectionId : `sec_load_${idx}_${tag}`;
      const rawTok =
        idx === 0 ? teacherRawToken : `load_t${idx}_${crypto.randomBytes(24).toString("hex")}`;
      return {
        idx,
        userId: uid,
        sectionId: secId,
        email: `load.t${idx}.${tag}@staging.edu`,
        name: `Load Teacher ${idx}`,
        role: "teacher" as const,
        sessionId: sid,
        rawToken: rawTok,
      };
    });

    const futureIso = new Date(Date.now() + 3600_000).toISOString();
    for (const vu of vuUsers) {
      await sql`
        INSERT INTO public.users (id, institution_id, email, name, role, email_verified_at, created_at, updated_at)
        VALUES (${vu.userId}, ${instId}, ${vu.email}, ${vu.name}, ${vu.role}, NOW(), NOW(), NOW())
      `;
    }
    await sql`
      INSERT INTO public.users (id, institution_id, email, name, role, email_verified_at, created_at, updated_at)
      VALUES (${studentUserId}, ${instId}, ${`load.s.${tag}@staging.edu`}, 'Load Student', 'student', NOW(), NOW(), NOW())
    `;
    for (const vu of vuUsers) {
      await sql`
        INSERT INTO public.sections (id, institution_id, section_name, course_name, academic_year, teacher_id, created_at, updated_at)
        VALUES (${vu.sectionId}, ${instId}, ${`LOAD-SEC-${vu.idx}`}, 'Staging CS', '2026-2027', ${vu.userId}, NOW(), NOW())
      `;
    }
    await sql`
      INSERT INTO public.students (id, institution_id, section_id, user_id, name, roll_number, email, created_at, updated_at)
      VALUES (${studentRowId}, ${instId}, ${sectionId}, ${studentUserId}, 'Load Student', 'LD-001', ${`load.s.${tag}@staging.edu`}, NOW(), NOW())
    `;
    await sql`
      INSERT INTO public.marks (
        id, institution_id, section_id, student_id,
        internal_marks, lab_record_marks, practical_marks, project_marks, assignment_marks,
        max_total, updated_by, created_at, updated_at
      ) VALUES (
        ${`mark_load_${tag}`}, ${instId}, ${sectionId}, ${studentRowId},
        16, 17, 15, 18, 16, 80, ${teacherId}, NOW(), NOW()
      )
    `;
    await sql`
      INSERT INTO public.assignments (id, institution_id, section_id, title, subject, description, deadline, status, created_by, created_at, updated_at)
      VALUES (${assignmentId}, ${instId}, ${sectionId}, 'Load Benchmark Lab', 'CS-LOAD', 'Synthetic staging lab', '2027-12-31', 'Active', ${teacherId}, NOW(), NOW())
    `;
    for (const vu of vuUsers) {
      await sql`
        INSERT INTO public.user_sessions (id, user_id, auth_user_id, token_hash, expires_at, created_at)
        VALUES (${vu.sessionId}, ${vu.userId}, ${refAuthUuid}::uuid, ${hashSessionToken(vu.rawToken)}, ${futureIso}::timestamptz, NOW())
      `;
    }
    await sql`
      INSERT INTO public.user_sessions (id, user_id, auth_user_id, token_hash, expires_at, created_at)
      VALUES (${studentSessionId}, ${studentUserId}, ${refAuthUuid}::uuid, ${hashSessionToken(studentRawToken)}, ${futureIso}::timestamptz, NOW())
    `;

    // 2. Start Forensics microservice on 127.0.0.1:8000 (or reuse if running)
    let forensicsRunning = false;
    try {
      const r = await fetch("http://127.0.0.1:8000/health");
      forensicsRunning = r.ok;
    } catch {
      forensicsRunning = false;
    }

    if (!forensicsRunning) {
      const venvPython = path.join(repoRoot, "forensics", ".venv", "Scripts", "python.exe");
      const pyExe = fs.existsSync(venvPython) ? venvPython : "python";
      const fProc = spawn(
        pyExe,
        ["-m", "uvicorn", "app:app", "--host", "127.0.0.1", "--port", "8000"],
        {
          cwd: path.join(repoRoot, "forensics"),
          env: {
            ...process.env,
            TEACHER_SCAN_INTERNAL_TOKEN: forensicsToken,
            TEACHER_SCAN_HOST: "127.0.0.1",
            TEACHER_SCAN_PORT: "8000",
          },
          stdio: "ignore",
        },
      );
      children.push(fProc);
      await waitForUrl("http://127.0.0.1:8000/health", 20_000);
    }

    // 3. Start 2 local Express API replicas (5001, 5002)
    const tsxCli = path.join(repoRoot, "node_modules", "tsx", "dist", "cli.mjs");
    const commonBackendEnv = {
      ...process.env,
      HOST: "127.0.0.1",
      TRUST_PROXY_HOPS: "1",
      ENABLE_SCHEDULERS: "false",
      ALLOWED_ORIGINS:
        "http://localhost:8080,http://127.0.0.1:8080,http://localhost:5173,http://127.0.0.1:5173",
      TEACHER_SCAN_URL: "http://127.0.0.1:8000",
      ...(forensicsRunning ? {} : { TEACHER_SCAN_INTERNAL_TOKEN: forensicsToken }),
    };

    for (const port of ["5001", "5002"]) {
      const proc = spawn(process.execPath, [tsxCli, "backend/src/server.ts"], {
        cwd: repoRoot,
        env: { ...commonBackendEnv, PORT: port },
        stdio: "ignore",
      });
      children.push(proc);
    }
    await Promise.all([
      waitForUrl("http://127.0.0.1:5001/api/live", 25_000),
      waitForUrl("http://127.0.0.1:5002/api/live", 25_000),
    ]);

    // 4. Start local NGINX load balancer on 127.0.0.1:8080 if installed
    if (useNginx && nginxBin) {
      fs.mkdirSync(path.join(repoRoot, ".nginx-runtime", "logs"), { recursive: true });
      fs.mkdirSync(path.join(repoRoot, ".nginx-runtime", "temp"), { recursive: true });
      const nProc = spawn(
        nginxBin,
        ["-p", repoRoot, "-c", "infrastructure/nginx/nginx.local.conf", "-g", "daemon off;"],
        { cwd: repoRoot, stdio: "ignore" },
      );
      children.push(nProc);
      await waitForUrl("http://127.0.0.1:8080/healthz", 15_000);
    }

    // 5. Bootstrap CSRF tokens & run controlled file upload + queue check once
    const samples: Sample[] = [];
    const upstreamHits: Record<string, number> = {};

    async function timedFetch(
      group: Sample["group"],
      op: string,
      urlPath: string,
      init: RequestInit = {},
    ) {
      const t0 = performance.now();
      const res = await fetch(`${baseUrl}${urlPath}`, init);
      const ms = performance.now() - t0;
      const upstream = res.headers.get("x-lb-upstream") || undefined;
      if (upstream) {
        upstreamHits[upstream] = (upstreamHits[upstream] || 0) + 1;
      }
      samples.push({ group, op, ms, status: res.status, ok: res.ok, upstream });
      return res;
    }

    // Measure baseline single-query Postgres RTT so remote DB latency is reported transparently
    const dbRttSamples: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      await sql`SELECT 1`;
      dbRttSamples.push(performance.now() - t0);
    }

    const csrfRes = await timedFetch("auth", "GET /api/auth/csrf", "/api/auth/csrf", {
      headers: { Origin: origin },
    });
    const csrfJson = (await csrfRes.json()) as { data?: { csrfToken?: string } };
    const csrfToken = csrfJson.data?.csrfToken || "load_csrf";

    const teacherHeaders = {
      Origin: origin,
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken,
      Cookie: `handover_session=${teacherRawToken}; handover_csrf=${csrfToken}`,
    };
    const studentHeaders = {
      Origin: origin,
      "Content-Type": "application/json",
      "X-CSRF-Token": csrfToken,
      Cookie: `handover_session=${studentRawToken}; handover_csrf=${csrfToken}`,
    };

    // Synthetic upload + download + background verification queue check
    const syntheticPayload =
      "data:text/plain;base64," +
      Buffer.from(`Synthetic Handover staging upload ${tag}\n`).toString("base64");

    const uploadRes = await timedFetch("file", "POST /api/submissions", "/api/submissions", {
      method: "POST",
      headers: studentHeaders,
      body: JSON.stringify({
        assignmentId,
        filename: `load_${tag}.txt`,
        fileBase64: syntheticPayload,
        autoConvertDocx: false,
      }),
    });
    let uploadedSubId = "";
    let uploadedFileId = "";
    if (uploadRes.ok) {
      const upJson = (await uploadRes.json()) as {
        data?: { id?: string; submission?: { id?: string } };
      };
      uploadedSubId = upJson.data?.submission?.id || upJson.data?.id || "";
      if (uploadedSubId) {
        const subFiles = await sql<Array<{ id: string; storage_path: string }>>`
          SELECT id, storage_path FROM public.submission_files WHERE submission_id = ${uploadedSubId}
        `;
        for (const sf of subFiles) {
          createdStoragePaths.push(sf.storage_path);
          if (!uploadedFileId) uploadedFileId = sf.id;
        }
        const [subRow] = await sql<Array<{ storage_path: string }>>`
          SELECT storage_path FROM public.assignment_submissions WHERE id = ${uploadedSubId}
        `;
        if (subRow?.storage_path) createdStoragePaths.push(subRow.storage_path);
      }
    }

    // Queue enqueue & progress check
    let queueEnqueueMs = 0;
    let queueStatusSummary: unknown = null;
    if (uploadedSubId) {
      const qt0 = performance.now();
      const batch = await VerificationQueueService.enqueueBatch(
        [
          {
            id: uploadedSubId,
            institutionId: instId,
            sectionId,
            assignmentId,
            studentId: studentRowId,
            studentName: "Load Student",
          },
        ],
        `batch_load_${tag}`,
        { autoStart: false },
      );
      queueEnqueueMs = Number((performance.now() - qt0).toFixed(1));
      const qRes = await timedFetch(
        "ordinary",
        "GET /api/verification/queue",
        `/api/verification/queue?batchId=${encodeURIComponent(batch.batchId)}`,
        { headers: teacherHeaders },
      );
      if (qRes.ok) {
        queueStatusSummary = (await qRes.json()) as unknown;
      }
    }

    // 6. Controlled gradual ramp across realistic scenarios (Stages: 2 -> 4 -> 6 concurrent VUs)
    const cpuStart = process.cpuUsage();
    const benchStart = performance.now();

    const stages = [
      { name: "warmup", concurrency: 2, iterationsPerVu: 2 },
      { name: "ramp", concurrency: 4, iterationsPerVu: 2 },
      { name: "steady", concurrency: 6, iterationsPerVu: 2 },
    ];

    for (const stage of stages) {
      await Promise.all(
        Array.from({ length: stage.concurrency }, async (_, vuIdx) => {
          const vu = vuUsers[vuIdx % vuUsers.length]!;
          const vuHeaders = {
            Origin: origin,
            "Content-Type": "application/json",
            "X-CSRF-Token": csrfToken,
            Cookie: `handover_session=${vu.rawToken}; handover_csrf=${csrfToken}`,
          };
          for (let iter = 0; iter < stage.iterationsPerVu; iter++) {
            await timedFetch("ordinary", "GET /api/auth/me", "/api/auth/me", {
              headers: vuHeaders,
            });
            await timedFetch("ordinary", "GET /api/auth/sessions", "/api/auth/sessions", {
              headers: vuHeaders,
            });
            await timedFetch("ordinary", "GET /api/teacher/dashboard", "/api/teacher/dashboard", {
              headers: vuHeaders,
            });
            await timedFetch(
              "ordinary",
              "GET /api/teacher/sections",
              "/api/teacher/sections?limit=25&offset=0",
              { headers: vuHeaders },
            );
            await timedFetch(
              "ordinary",
              "GET /api/teacher/sections/:id/students",
              `/api/teacher/sections/${encodeURIComponent(vu.sectionId)}/students?limit=50`,
              { headers: vuHeaders },
            );
            await timedFetch(
              "ordinary",
              "GET /api/marks/section/:id",
              `/api/marks/section/${encodeURIComponent(vu.sectionId)}?limit=50`,
              { headers: vuHeaders },
            );
            await timedFetch(
              "ordinary",
              "GET /api/teacher/assignments",
              "/api/teacher/assignments?limit=25",
              { headers: vuHeaders },
            );
            await timedFetch(
              "ordinary",
              "GET /api/submissions",
              "/api/submissions?limit=25&offset=0",
              { headers: vuHeaders },
            );
            await timedFetch("ordinary", "GET /api/notifications", "/api/notifications?limit=25", {
              headers: vuHeaders,
            });

            if (uploadedFileId && vuIdx === 0 && iter === 0) {
              await timedFetch(
                "file",
                "GET /api/submissions/files/:id/download",
                `/api/submissions/files/${encodeURIComponent(uploadedFileId)}/download`,
                { headers: vuHeaders },
              );
            }

            if (vuIdx === 0 && iter === 0) {
              await timedFetch(
                "forensics",
                "POST /api/submissions/preflight-scan",
                "/api/submissions/preflight-scan",
                {
                  method: "POST",
                  headers: vuHeaders,
                  body: JSON.stringify({
                    filename: `forensics_${tag}.txt`,
                    fileBase64: syntheticPayload,
                  }),
                },
              );
            }

            // Realistic think time
            await new Promise((r) => setTimeout(r, 150));
          }
        }),
      );
    }

    const totalSec = Math.max(0.001, (performance.now() - benchStart) / 1000);
    const cpuDelta = process.cpuUsage(cpuStart);
    const memUsage = process.memoryUsage();

    // 7. Capture DB connection utilization from pg_stat_activity
    let dbConnections: Array<{ state: string | null; count: number }> = [];
    try {
      dbConnections = await sql<Array<{ state: string | null; count: number }>>`
        SELECT state, COUNT(*)::int AS count
        FROM pg_stat_activity
        WHERE datname = current_database()
        GROUP BY state
      `;
    } catch {
      dbConnections = [];
    }

    const ordinaryMs = samples.filter((s) => s.group === "ordinary").map((s) => s.ms);
    const fileMs = samples.filter((s) => s.group === "file").map((s) => s.ms);
    const forensicsMs = samples.filter((s) => s.group === "forensics").map((s) => s.ms);
    const failedSamples = samples.filter((s) => !s.ok);

    const perEndpoint: Record<string, ReturnType<typeof summarize>> = {};
    const ops = Array.from(new Set(samples.map((s) => s.op)));
    for (const op of ops) {
      perEndpoint[op] = summarize(samples.filter((s) => s.op === op).map((s) => s.ms));
    }

    const report = {
      environment: {
        baseUrl,
        loadBalancerActive: useNginx,
        backendReplicas: ["127.0.0.1:5001", "127.0.0.1:5002"],
        stages,
        baselineDbPingMs: summarize(dbRttSamples),
      },
      summary: {
        totalRequests: samples.length,
        durationSeconds: Number(totalSec.toFixed(2)),
        requestsPerSecond: Number((samples.length / totalSec).toFixed(2)),
        errorCount: failedSamples.length,
        errorRatePercent: Number(
          ((failedSamples.length / Math.max(1, samples.length)) * 100).toFixed(2),
        ),
      },
      latencyByCategoryMs: {
        ordinaryApi: summarize(ordinaryMs),
        fileUploadDownload: summarize(fileMs),
        documentForensics: summarize(forensicsMs),
      },
      perEndpointMs: perEndpoint,
      loadBalancerDistribution: upstreamHits,
      backgroundQueue: {
        enqueueBatchMs: queueEnqueueMs,
        progressResponse: queueStatusSummary,
      },
      resourceUtilization: {
        harnessMemoryMB: {
          rss: Number((memUsage.rss / 1024 / 1024).toFixed(1)),
          heapUsed: Number((memUsage.heapUsed / 1024 / 1024).toFixed(1)),
        },
        harnessCpuMs: {
          user: Number((cpuDelta.user / 1000).toFixed(1)),
          system: Number((cpuDelta.system / 1000).toFixed(1)),
        },
        postgresConnectionsByState: dbConnections,
      },
    };

    console.log(JSON.stringify(report, null, 2));

    if (failedSamples.length > 0) {
      console.error("Failed sample statuses:", failedSamples.slice(0, 10));
      process.exitCode = 1;
    }
  } finally {
    // Stop NGINX and child replicas cleanly
    if (useNginx && nginxBin) {
      spawnSync(
        nginxBin,
        ["-p", repoRoot, "-c", "infrastructure/nginx/nginx.local.conf", "-s", "quit"],
        {
          cwd: repoRoot,
          stdio: "ignore",
        },
      );
    }
    for (const proc of children) {
      try {
        proc.kill("SIGTERM");
      } catch {
        // ignore
      }
    }

    // Delete synthetic uploaded files only
    for (const p of createdStoragePaths) {
      try {
        if (p && fs.existsSync(p)) fs.unlinkSync(p);
      } catch {
        // ignore
      }
    }

    // Clean up all synthetic Postgres rows (cascade via institution) + rate limit buckets
    await sql`DELETE FROM public.rate_limit_buckets WHERE bucket_key LIKE ${`%load_%${tag}%`}`.catch(
      () => {},
    );
    await sql`DELETE FROM public.institutions WHERE id = ${instId}`.catch(() => {});
    await sql.end();

    const uploadsAfter = countUploads();
    if (uploadsAfter !== uploadsBefore) {
      console.error(`Uploads count mismatch: before=${uploadsBefore}, after=${uploadsAfter}`);
      process.exitCode = 1;
    } else {
      console.error(`[load:benchmark] Uploads count preserved: ${uploadsAfter}`);
    }
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
