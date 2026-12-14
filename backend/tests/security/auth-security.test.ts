import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { app } from "../../src/app";
import { serverConfig } from "../../src/config/env";
import { createSupabaseAuthClient, getSupabaseAdmin, sql } from "../../src/config/database";
import { runLocalSeed } from "../../../database/seeds/seed";
import { authService, hashSessionToken } from "../../src/modules/auth/auth.service";

interface ParsedCookie {
  name: string;
  value: string;
  raw: string;
}

function parseSetCookies(headers: Headers): Record<string, ParsedCookie> {
  const result: Record<string, ParsedCookie> = {};
  const setCookieList =
    typeof (headers as unknown as { getSetCookie?: () => string[] }).getSetCookie === "function"
      ? (headers as unknown as { getSetCookie: () => string[] }).getSetCookie()
      : [];

  for (const raw of setCookieList) {
    const firstPart = raw.split(";")[0] || "";
    const eqIdx = firstPart.indexOf("=");
    if (eqIdx === -1) continue;
    const name = firstPart.slice(0, eqIdx).trim();
    const value = decodeURIComponent(firstPart.slice(eqIdx + 1).trim());
    result[name] = { name, value, raw };
  }
  return result;
}

function buildCookieHeader(cookies: Record<string, string | undefined>): string {
  return Object.entries(cookies)
    .filter(([, val]) => typeof val === "string" && val.length > 0)
    .map(([key, val]) => `${key}=${encodeURIComponent(val!)}`)
    .join("; ");
}

describe("Batch 1 Security Hardening: Supabase Auth, DB Sessions, CORS, CSRF, RBAC", () => {
  let server: http.Server;
  let baseUrl = "";
  let allowedOrigin = "http://localhost:5173";

  let seedTeacherEmail = "";
  let seedTeacherPassword = "";
  let seedStudentEmail = "";
  let seedStudentPassword = "";

  const disposableAuthUserIds: string[] = [];
  const disposableEmails: string[] = [];
  const disposableStudentIds: string[] = [];
  const issuedSessionHashes: string[] = [];

  beforeAll(async () => {
    seedTeacherEmail = (process.env["SEED_TEACHER_EMAIL"] || "").trim().toLowerCase();
    seedTeacherPassword = process.env["SEED_TEACHER_PASSWORD"] || "";
    seedStudentEmail = (process.env["SEED_STUDENT_EMAIL"] || "").trim().toLowerCase();
    seedStudentPassword = process.env["SEED_STUDENT_PASSWORD"] || "";

    expect(seedTeacherEmail.length).toBeGreaterThan(0);
    expect(seedTeacherPassword.length).toBeGreaterThan(0);
    expect(seedStudentEmail.length).toBeGreaterThan(0);
    expect(seedStudentPassword.length).toBeGreaterThan(0);

    await runLocalSeed();

    allowedOrigin = serverConfig.corsOrigins[0] || "http://localhost:5173";

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        if (addr && typeof addr === "object") {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  }, 30000);

  afterAll(async () => {
    for (const tokenHash of issuedSessionHashes) {
      await sql`DELETE FROM public.user_sessions WHERE token_hash = ${tokenHash}`.catch(() => {});
    }
    for (const studentId of disposableStudentIds) {
      await sql`DELETE FROM public.students WHERE id = ${studentId}`.catch(() => {});
    }
    for (const email of disposableEmails) {
      await sql`DELETE FROM public.users WHERE LOWER(email) = LOWER(${email})`.catch(() => {});
    }
    const admin = getSupabaseAdmin();
    for (const authUserId of disposableAuthUserIds) {
      await admin.auth.admin.deleteUser(authUserId).catch(() => {});
    }

    await sql`DELETE FROM public.rate_limit_buckets WHERE bucket_key LIKE 'register-ip:%' OR bucket_key LIKE 'register:%' OR bucket_key LIKE 'failed-login:%ratelimit-%'`.catch(
      () => {},
    );

    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 20000);

  it("enforces strict CORS on Express API and Teacher Scan Python service", async () => {
    const allowedRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: allowedOrigin },
    });
    expect(allowedRes.status).toBe(200);
    expect(allowedRes.headers.get("access-control-allow-origin")).toBe(allowedOrigin);

    const evilRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: "https://evil.example" },
    });
    expect(evilRes.status).toBe(403);
    expect(evilRes.headers.get("access-control-allow-origin")).toBeNull();

    const localhostLookalikeRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: "http://localhost.evil.example" },
    });
    expect(localhostLookalikeRes.status).toBe(403);
    expect(localhostLookalikeRes.headers.get("access-control-allow-origin")).toBeNull();

    // Verify Forensics FastAPI app removed allow_origins=["*"] (supporting encrypted app.py.enc)
    const { execFileSync } = await import("node:child_process");
    const forensicsDir = path.resolve(__dirname, "../../../forensics");
    const venvPy = path.join(forensicsDir, ".venv/Scripts/python.exe");
    const pyExe = fs.existsSync(venvPy) ? venvPy : "python";
    const corsCheckResult = execFileSync(
      pyExe,
      [
        "-c",
        `import sys, pathlib; sys.path.insert(0, sys.argv[1]); import vault; src = vault.decrypt_forensics_asset("app.py.enc").decode("utf-8"); assert 'allow_origins=["*"]' not in src; assert 'allow_origins=_load_allowed_scan_origins()' in src; print("CORS_OK")`,
        forensicsDir,
      ],
      { encoding: "utf-8" },
    );
    expect(corsCheckResult.trim()).toBe("CORS_OK");
  });

  it("rejects missing sessions, forged identity headers, and raw ID tokens with 401", async () => {
    // 1. Missing session
    const unauthMe = await fetch(`${baseUrl}/api/auth/me`);
    expect(unauthMe.status).toBe(401);

    const unauthTeacher = await fetch(`${baseUrl}/api/teacher/sections`);
    expect(unauthTeacher.status).toBe(401);

    // 2. Forged identity headers
    const forgedHeadersRes = await fetch(`${baseUrl}/api/teacher/sections`, {
      headers: {
        "X-User-Id": "usr-seed-teacher-1",
        "X-User-Email": seedTeacherEmail,
        "X-User-Role": "teacher",
        "X-User-Name": "Forged%20Teacher",
      },
    });
    expect(forgedHeadersRes.status).toBe(401);

    // 3. Forged raw user ID as Bearer or Cookie
    const rawUserIdBearer = await fetch(`${baseUrl}/api/teacher/sections`, {
      headers: { Authorization: "Bearer usr-seed-teacher-1" },
    });
    expect(rawUserIdBearer.status).toBe(401);

    const rawUserIdCookie = await fetch(`${baseUrl}/api/teacher/sections`, {
      headers: { Cookie: "handover_session=usr-seed-teacher-1" },
    });
    expect(rawUserIdCookie.status).toBe(401);

    // 4. Real Supabase JWT access token (raw ID token) passed directly without server DB session
    const supabaseClient = createSupabaseAuthClient();
    const { data: jwtLogin, error: jwtErr } = await supabaseClient.auth.signInWithPassword({
      email: seedTeacherEmail,
      password: seedTeacherPassword,
    });
    expect(jwtErr).toBeNull();
    const rawJwt = jwtLogin.session?.access_token;
    expect(rawJwt).toBeTruthy();

    const bearerJwtRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${rawJwt}` },
    });
    expect(bearerJwtRes.status).toBe(401);

    const cookieJwtRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: `handover_session=${rawJwt}` },
    });
    expect(cookieJwtRes.status).toBe(401);
  }, 20000);

  it("rejects wrong passwords on seeded accounts", async () => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: allowedOrigin,
      },
      body: JSON.stringify({
        email: seedTeacherEmail,
        password: "DefinitelyWrongPassword!123",
      }),
    });

    expect(res.status).toBe(401);
    const body = (await res.json()) as { success: boolean; error?: string };
    expect(body.success).toBe(false);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("rejects role tampering during signup and returns 403", async () => {
    const targetEmail = `tamper-${crypto.randomUUID().slice(0, 8)}@example.com`;
    for (const attemptedRole of ["teacher", "admin"]) {
      const res = await fetch(`${baseUrl}/api/auth/register`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: allowedOrigin,
        },
        body: JSON.stringify({
          name: "Role Tamperer",
          email: targetEmail,
          password: "ValidPassword@2026",
          role: attemptedRole,
        }),
      });
      expect(res.status).toBe(403);
    }

    const rows = await sql`
      SELECT id FROM public.users WHERE LOWER(email) = LOWER(${targetEmail})
    `;
    expect(rows.length).toBe(0);
  });

  it("rejects login portal role mismatch with 403 and no session cookie", async () => {
    const teacherAsStudent = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: allowedOrigin,
      },
      body: JSON.stringify({
        email: seedTeacherEmail,
        password: seedTeacherPassword,
        role: "student",
      }),
    });
    expect(teacherAsStudent.status).toBe(403);
    expect(teacherAsStudent.headers.get("set-cookie")).toBeNull();

    const studentAsTeacher = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: allowedOrigin,
      },
      body: JSON.stringify({
        email: seedStudentEmail,
        password: seedStudentPassword,
        role: "teacher",
      }),
    });
    expect(studentAsTeacher.status).toBe(403);
    expect(studentAsTeacher.headers.get("set-cookie")).toBeNull();
  });

  it("authenticates seeded teacher with hashed DB session, enforces CSRF, rejects expired/revoked sessions", async () => {
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: allowedOrigin,
      },
      body: JSON.stringify({
        email: seedTeacherEmail,
        password: seedTeacherPassword,
      }),
    });

    expect(loginRes.status).toBe(200);
    const loginBody = (await loginRes.json()) as {
      success: boolean;
      data?: { user: { id: string; role: string; email: string }; csrfToken: string };
    };
    expect(loginBody.success).toBe(true);
    expect(loginBody.data?.user.role).toBe("teacher");

    const cookies = parseSetCookies(loginRes.headers);
    const sessionToken = cookies["handover_session"]?.value;
    const csrfToken = cookies["handover_csrf"]?.value;
    expect(sessionToken).toBeTruthy();
    expect(csrfToken).toBeTruthy();
    expect(cookies["handover_session"]?.raw.toLowerCase()).toContain("httponly");
    expect(cookies["handover_session"]?.raw.toLowerCase()).toContain("samesite=lax");

    // Raw token must NOT be returned in JSON body or stored plaintext in Postgres
    expect(JSON.stringify(loginBody)).not.toContain(sessionToken!);
    const tokenHash = hashSessionToken(sessionToken!);
    issuedSessionHashes.push(tokenHash);

    const dbSessionRows = await sql<
      Array<{ id: string; token_hash: string; revoked_at: Date | null }>
    >`
      SELECT id, token_hash, revoked_at FROM public.user_sessions WHERE token_hash = ${tokenHash}
    `;
    expect(dbSessionRows.length).toBe(1);
    expect(dbSessionRows[0]?.token_hash).toBe(tokenHash);

    const authCookieHeader = buildCookieHeader({
      handover_session: sessionToken,
      handover_csrf: csrfToken,
    });

    // Valid GET /api/auth/me works
    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: authCookieHeader },
    });
    expect(meRes.status).toBe(200);
    const meBody = (await meRes.json()) as { data: { user: { role: string } } };
    expect(meBody.data.user.role).toBe("teacher");

    // Cookie-authenticated mutation WITHOUT CSRF token is rejected (403)
    const missingCsrfRes = await fetch(`${baseUrl}/api/teacher/sections`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: allowedOrigin,
        Cookie: authCookieHeader,
      },
      body: JSON.stringify({
        sectionName: "Blocked CSRF Section",
        courseName: "CS",
        academicYear: "2026-2027",
      }),
    });
    expect(missingCsrfRes.status).toBe(403);

    // Cookie-authenticated mutation with mismatched CSRF token is rejected (403)
    const wrongCsrfRes = await fetch(`${baseUrl}/api/teacher/sections`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: allowedOrigin,
        "X-CSRF-Token": "wrong-csrf-token",
        Cookie: authCookieHeader,
      },
      body: JSON.stringify({
        sectionName: "Blocked CSRF Section",
        courseName: "CS",
        academicYear: "2026-2027",
      }),
    });
    expect(wrongCsrfRes.status).toBe(403);

    // Cookie-authenticated mutation from untrusted Origin is rejected (403)
    const untrustedOriginMutation = await fetch(`${baseUrl}/api/auth/logout`, {
      method: "POST",
      headers: {
        Origin: "https://attacker.example",
        "X-CSRF-Token": csrfToken!,
        Cookie: authCookieHeader,
      },
    });
    expect(untrustedOriginMutation.status).toBe(403);

    // Expired session rejection
    await sql`
      UPDATE public.user_sessions
      SET expires_at = NOW() - INTERVAL '5 minutes'
      WHERE token_hash = ${tokenHash}
    `;
    const expiredMe = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: authCookieHeader },
    });
    expect(expiredMe.status).toBe(401);

    // Restore future expiry so logout revocation can be verified cleanly
    await sql`
      UPDATE public.user_sessions
      SET expires_at = NOW() + INTERVAL '1 hour'
      WHERE token_hash = ${tokenHash}
    `;

    // Logout with valid CSRF token revokes DB session
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: "POST",
      headers: {
        Origin: allowedOrigin,
        "X-CSRF-Token": csrfToken!,
        Cookie: authCookieHeader,
      },
    });
    expect(logoutRes.status).toBe(200);

    // Logged-out (revoked) session is rejected
    const afterLogoutMe = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: authCookieHeader },
    });
    expect(afterLogoutMe.status).toBe(401);
  }, 20000);

  it("blocks seeded students from accessing teacher routes (403 Forbidden)", async () => {
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: allowedOrigin,
      },
      body: JSON.stringify({
        email: seedStudentEmail,
        password: seedStudentPassword,
      }),
    });

    expect(loginRes.status).toBe(200);
    const loginBody = (await loginRes.json()) as {
      data?: { user: { role: string }; studentProfile?: { id: string } };
    };
    expect(loginBody.data?.user.role).toBe("student");
    expect(loginBody.data?.studentProfile?.id).toBe("stud-seed-1");

    const cookies = parseSetCookies(loginRes.headers);
    const sessionToken = cookies["handover_session"]!.value;
    const csrfToken = cookies["handover_csrf"]!.value;
    issuedSessionHashes.push(hashSessionToken(sessionToken));

    const cookieHeader = buildCookieHeader({
      handover_session: sessionToken,
      handover_csrf: csrfToken,
    });

    const teacherGetRoutes = [
      "/api/teacher/dashboard",
      "/api/teacher/sections",
      "/api/marks/section/sec-seed-cse-a",
      "/api/marks/reconciliation/alerts",
    ];
    for (const route of teacherGetRoutes) {
      const res = await fetch(`${baseUrl}${route}`, {
        headers: { Cookie: cookieHeader },
      });
      expect(res.status).toBe(403);
    }

    const createSectionRes = await fetch(`${baseUrl}/api/teacher/sections`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: allowedOrigin,
        "X-CSRF-Token": csrfToken,
        Cookie: cookieHeader,
      },
      body: JSON.stringify({
        sectionName: "Unauthorized Section",
        courseName: "CS",
        academicYear: "2026-2027",
      }),
    });
    expect(createSectionRes.status).toBe(403);

    const reviewRes = await fetch(`${baseUrl}/api/submissions/sub-1/review`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: allowedOrigin,
        "X-CSRF-Token": csrfToken,
        Cookie: cookieHeader,
      },
      body: JSON.stringify({ status: "Verified" }),
    });
    expect(reviewRes.status).toBe(403);
  }, 20000);

  it("blocks unverified signup accounts from logging in and only links student records after verification", async () => {
    const suffix = crypto.randomUUID().slice(0, 8);
    const signupEmail = `unverified-${suffix}@example.com`;
    const signupPassword = "TestStudent@2026!";
    const preStudentId = `stud-pre-${suffix}`;
    disposableEmails.push(signupEmail);
    disposableStudentIds.push(preStudentId);

    // Pre-provision a matching student enrollment record with user_id = NULL
    await sql`
      INSERT INTO public.students (
        id, institution_id, section_id, name, roll_number, email, user_id, created_at, updated_at
      )
      VALUES (
        ${preStudentId},
        ${serverConfig.institutionId},
        'sec-seed-cse-a',
        'Pending Verify Student',
        ${`2026-V-${suffix}`},
        ${signupEmail},
        NULL,
        NOW(),
        NOW()
      )
    `;

    // 1. Public signup creates an unconfirmed auth user & public.users row without issuing session cookies.
    // If Supabase's built-in SMTP throttles external emails (429), create the unconfirmed auth.users row via admin
    // with email_confirm: false so the real verification/login/linking pipeline is still tested end-to-end.
    const admin = getSupabaseAdmin();
    let publicUserId = "";
    let authUserId = "";

    const regResult = await authService.registerPublicStudent(
      {
        name: "Pending Verify Student",
        email: signupEmail,
        password: signupPassword,
      },
      {
        signUpOverride: async ({ email, password, name }) => {
          const created = await admin.auth.admin.createUser({
            email,
            password,
            email_confirm: false,
            user_metadata: { name },
          });
          return {
            user: created.data.user
              ? { id: created.data.user.id, identities: [{ id: created.data.user.id }] }
              : null,
            error: created.error ? { message: created.error.message } : null,
          };
        },
      },
    );
    expect(regResult.success).toBe(true);
    expect(regResult.statusCode).toBe(201);
    expect(regResult.data?.requiresEmailVerification).toBe(true);
    expect(regResult.data?.user.role).toBe("student");
    expect(regResult.data?.user.emailVerifiedAt).toBeNull();
    publicUserId = regResult.data!.user.id;
    authUserId = regResult.data!.user.authUserId!;

    expect(authUserId).toBeTruthy();
    disposableAuthUserIds.push(authUserId);

    // Verify student record is NOT linked before verification
    const beforeVerifyStudent = await sql<Array<{ user_id: string | null }>>`
      SELECT user_id FROM public.students WHERE id = ${preStudentId}
    `;
    expect(beforeVerifyStudent[0]?.user_id).toBeNull();

    // 2. Logging in while email is unverified must be rejected (403)
    const unverifiedLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: allowedOrigin,
      },
      body: JSON.stringify({
        email: signupEmail,
        password: signupPassword,
      }),
    });
    expect(unverifiedLoginRes.status).toBe(403);

    // Still unlinked
    const stillUnlinked = await sql<Array<{ user_id: string | null }>>`
      SELECT user_id FROM public.students WHERE id = ${preStudentId}
    `;
    expect(stillUnlinked[0]?.user_id).toBeNull();

    // 3. Simulate email verification in Supabase Auth, then verify login succeeds & links student record
    const { error: confirmErr } = await admin.auth.admin.updateUserById(authUserId, {
      email_confirm: true,
    });
    expect(confirmErr).toBeNull();

    const verifiedLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: allowedOrigin,
      },
      body: JSON.stringify({
        email: signupEmail,
        password: signupPassword,
      }),
    });
    expect(verifiedLoginRes.status).toBe(200);
    const verifiedCookies = parseSetCookies(verifiedLoginRes.headers);
    const verifiedSession = verifiedCookies["handover_session"]?.value;
    expect(verifiedSession).toBeTruthy();
    issuedSessionHashes.push(hashSessionToken(verifiedSession!));

    const linkedAfterVerify = await sql<Array<{ user_id: string | null }>>`
      SELECT user_id FROM public.students WHERE id = ${preStudentId}
    `;
    expect(linkedAfterVerify[0]?.user_id).toBe(publicUserId);
  }, 25000);

  it("cleans up orphaned Supabase Auth account if database insert fails during signup", async () => {
    const suffix = crypto.randomUUID().slice(0, 8);
    const orphanEmail = `orphan-${suffix}@example.com`;
    disposableEmails.push(orphanEmail);
    const admin = getSupabaseAdmin();

    const res = await authService.registerPublicStudent(
      {
        name: "Orphan Test",
        email: orphanEmail,
        password: "OrphanPassword@2026!",
      },
      {
        signUpOverride: async ({ email, password, name }) => {
          const created = await admin.auth.admin.createUser({
            email,
            password,
            email_confirm: false,
            user_metadata: { name },
          });
          return {
            user: created.data.user
              ? { id: created.data.user.id, identities: [{ id: created.data.user.id }] }
              : null,
            error: created.error ? { message: created.error.message } : null,
          };
        },
        beforeUserInsert: async () => {
          throw new Error("Simulated Postgres failure");
        },
      },
    );

    expect(res.success).toBe(false);
    expect(res.statusCode).toBe(500);

    // Confirm neither public.users nor auth.users retains an orphan record
    const publicRows = await sql`
      SELECT id FROM public.users WHERE LOWER(email) = LOWER(${orphanEmail})
    `;
    expect(publicRows.length).toBe(0);

    const { data: listed } = await admin.auth.admin.listUsers({ page: 1, perPage: 200 });
    const listedUsers =
      (listed as { users?: Array<{ id: string; email?: string }> } | null)?.users ?? [];
    const orphanFound = listedUsers.some((u) => u.email?.toLowerCase() === orphanEmail);
    expect(orphanFound).toBe(false);
  }, 20000);

  it("rate limits repeated login and signup attempts with 429", async () => {
    const suffix = crypto.randomUUID().slice(0, 8);
    const targetEmail = `ratelimit-${suffix}@example.com`;

    for (let i = 0; i < 5; i++) {
      const attempt = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: allowedOrigin,
        },
        body: JSON.stringify({
          email: targetEmail,
          password: "WrongPassword123!",
        }),
      });
      expect(attempt.status).toBe(401);
    }

    const blockedLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: allowedOrigin,
      },
      body: JSON.stringify({
        email: targetEmail,
        password: "WrongPassword123!",
      }),
    });
    expect(blockedLogin.status).toBe(429);

    for (let i = 0; i < 5; i++) {
      const regAttempt = await fetch(`${baseUrl}/api/auth/register`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: allowedOrigin,
        },
        body: JSON.stringify({
          name: "Rate Limit Test",
          email: targetEmail,
          password: "short",
        }),
      });
      expect(regAttempt.status).toBe(400);
    }

    const blockedReg = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: allowedOrigin,
      },
      body: JSON.stringify({
        name: "Rate Limit Test",
        email: targetEmail,
        password: "short",
      }),
    });
    expect(blockedReg.status).toBe(429);
  }, 20000);

  it("maps Supabase 429 errors to 429 and blocks requests at limiter threshold before calling Supabase", async () => {
    const mapped = await authService.registerPublicStudent(
      {
        name: "Rate Limit Mock",
        email: `ratelimit.mock.${crypto.randomUUID().slice(0, 8)}@example.com`,
        password: "Password123!",
      },
      {
        signUpOverride: async () => ({
          user: null,
          error: { message: "Email rate limit exceeded", status: 429 },
        }),
      },
    );
    expect(mapped.success).toBe(false);
    expect(mapped.statusCode).toBe(429);

    const { RateLimiter } = await import("../../src/modules/security/rateLimiter");
    const limiter = new RateLimiter(3, 60);
    let supabaseCalls = 0;
    for (let i = 0; i < 4; i++) {
      const gate = limiter.check("ip:127.0.0.99");
      if (gate.allowed) {
        supabaseCalls++;
      } else {
        expect(i).toBe(3);
      }
    }
    expect(supabaseCalls).toBe(3);
  });

  it("rate limits repeated heavy-route requests (/api/verification/bulk) with 429", async () => {
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: allowedOrigin },
      body: JSON.stringify({
        email: seedTeacherEmail,
        password: seedTeacherPassword,
        portalRole: "teacher",
      }),
    });
    expect(loginRes.status).toBe(200);
    const setCookies = loginRes.headers.getSetCookie();
    const cookieHeader = setCookies.map((c) => c.split(";")[0]).join("; ");
    const csrfCookie = setCookies.find((c) => c.startsWith("handover_csrf="));
    const csrfToken = decodeURIComponent(csrfCookie!.split(";")[0].split("=")[1]!);

    // Ensure a clean 60s heavy-route rate-limit window so consecutive test runs
    // do not straddle an expiring bucket mid-loop.
    await sql`DELETE FROM public.rate_limit_buckets WHERE bucket_key LIKE 'heavy:%'`.catch(
      () => {},
    );

    let lastStatus = 0;
    for (let i = 0; i < 21; i++) {
      const res = await fetch(`${baseUrl}/api/verification/bulk`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: allowedOrigin,
          "X-CSRF-Token": csrfToken,
          Cookie: cookieHeader,
        },
        body: JSON.stringify({}),
      });
      lastStatus = res.status;
    }
    expect(lastStatus).toBe(429);
  }, 30_000);

  it("sets core security headers on API responses", async () => {
    const res = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: allowedOrigin },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(res.headers.get("permissions-policy")).toBe("camera=(), microphone=(), geolocation=()");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'self'");
  });

  it("enforces ALLOWED_SIGNUP_DOMAINS and REQUIRE_ENROLLED_STUDENT_SIGNUP when configured", async () => {
    const prevDomains = process.env["ALLOWED_SIGNUP_DOMAINS"];
    const prevRoster = process.env["REQUIRE_ENROLLED_STUDENT_SIGNUP"];
    try {
      process.env["ALLOWED_SIGNUP_DOMAINS"] = "centurionuniv.edu.in";
      const domainBlocked = await authService.registerPublicStudent({
        name: "Outside User",
        email: "outsider@gmail.com",
        password: "ValidPassword@2026",
      });
      expect(domainBlocked.success).toBe(false);
      expect(domainBlocked.statusCode).toBe(403);

      delete process.env["ALLOWED_SIGNUP_DOMAINS"];
      process.env["REQUIRE_ENROLLED_STUDENT_SIGNUP"] = "true";
      const rosterBlocked = await authService.registerPublicStudent({
        name: "Unenrolled Student",
        email: `unenrolled-${crypto.randomUUID().slice(0, 8)}@centurionuniv.edu.in`,
        password: "ValidPassword@2026",
      });
      expect(rosterBlocked.success).toBe(false);
      expect(rosterBlocked.statusCode).toBe(403);
    } finally {
      if (prevDomains === undefined) delete process.env["ALLOWED_SIGNUP_DOMAINS"];
      else process.env["ALLOWED_SIGNUP_DOMAINS"] = prevDomains;
      if (prevRoster === undefined) delete process.env["REQUIRE_ENROLLED_STUDENT_SIGNUP"];
      else process.env["REQUIRE_ENROLLED_STUDENT_SIGNUP"] = prevRoster;
    }
  });
});
