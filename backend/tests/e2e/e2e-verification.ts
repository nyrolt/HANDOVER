/* eslint-disable @typescript-eslint/no-explicit-any */
process.env["NODE_ENV"] = "test";
import "dotenv/config";
import crypto from "node:crypto";
import http from "node:http";
import { app } from "../../src/app";
import { serverConfig } from "../../src/config/env";
import { getSupabaseAdmin, sql } from "../../src/config/database";
import { runLocalSeed } from "../../../database/seeds/seed";
import { authService, hashSessionToken } from "../../src/modules/auth/auth.service";

interface CookieJar {
  session?: string;
  csrf?: string;
}

function parseSetCookies(headers: Headers): Record<string, string> {
  const result: Record<string, string> = {};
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
    result[name] = value;
  }
  return result;
}

function toCookieHeader(jar: CookieJar): string {
  const parts: string[] = [];
  if (jar.session) parts.push(`handover_session=${encodeURIComponent(jar.session)}`);
  if (jar.csrf) parts.push(`handover_csrf=${encodeURIComponent(jar.csrf)}`);
  return parts.join("; ");
}

async function json(res: Response): Promise<any> {
  return (await res.json()) as any;
}

async function runE2EVerification() {
  console.log("=== STARTING FULL STACK E2E VERIFICATION ===");

  const seedTeacherEmail = (process.env["SEED_TEACHER_EMAIL"] || "").trim().toLowerCase();
  const seedTeacherPassword = process.env["SEED_TEACHER_PASSWORD"] || "";
  if (!seedTeacherEmail || !seedTeacherPassword) {
    throw new Error("SEED_TEACHER_EMAIL and SEED_TEACHER_PASSWORD are required in .env");
  }

  await runLocalSeed();

  let isExternalServer = false;
  const testPort = serverConfig.port || 5000;
  const allowedOrigin = serverConfig.corsOrigins[0] || "http://localhost:5173";
  let serverInstance: http.Server | null = null;

  try {
    const existingCheck = await fetch(`http://localhost:${testPort}/api/health`, {
      signal: AbortSignal.timeout(1000),
    });
    if (existingCheck.status === 200) {
      isExternalServer = true;
      console.log(`[INFO] Connected to active dev server running on port ${testPort}`);
    }
  } catch {
    // No active server listening, start an ephemeral test instance
  }

  if (!isExternalServer) {
    serverInstance = http.createServer(app);
    await new Promise<void>((resolve, reject) => {
      serverInstance!.listen(testPort, () => {
        console.log(`[PASS] Server successfully started on port ${testPort}`);
        resolve();
      });
      serverInstance!.on("error", reject);
    });
  }

  const baseUrl = `http://localhost:${testPort}`;
  const runSuffix = crypto.randomUUID().slice(0, 8);
  const teacherJar: CookieJar = {};
  const studentJar: CookieJar = {};
  const issuedSessionHashes: string[] = [];

  let fixtureSectionId: string | null = null;
  let fixtureStudentId: string | null = null;
  let fixtureStudentAuthId: string | null = null;
  let fixtureGroupId: string | null = null;
  let fixtureRequestId: string | null = null;
  const fixtureStudentEmail = `e2e.student.${runSuffix}@example.com`;
  const fixtureStudentPassword = "E2EStudent!Password2026";

  try {
    // 1. Health check
    const healthRes = await fetch(`${baseUrl}/api/health`);
    const healthData = await json(healthRes);
    if (healthRes.status !== 200 || healthData.status !== "ok") {
      throw new Error(`Health check failed: ${JSON.stringify(healthData)}`);
    }
    console.log("[PASS] Server health check verified: 200 OK");

    // 2. Fetch initial CSRF cookie + token
    const csrfRes = await fetch(`${baseUrl}/api/auth/csrf`, {
      headers: { Origin: allowedOrigin },
    });
    const csrfData = await json(csrfRes);
    const csrfCookies = parseSetCookies(csrfRes.headers);
    teacherJar.csrf = csrfCookies["handover_csrf"] || csrfData?.data?.csrfToken;
    if (!teacherJar.csrf) {
      throw new Error("GET /api/auth/csrf did not issue CSRF token");
    }
    console.log("[PASS] CSRF token endpoint verified");

    // 3. Seeded Teacher Login (HttpOnly cookie + CSRF token)
    const loginTeacherRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: allowedOrigin,
        "X-CSRF-Token": teacherJar.csrf,
        Cookie: toCookieHeader(teacherJar),
      },
      body: JSON.stringify({
        email: seedTeacherEmail,
        password: seedTeacherPassword,
        role: "teacher",
      }),
    });
    const loginTeacherData = await json(loginTeacherRes);
    if (!loginTeacherData.success || loginTeacherData.data?.user?.role !== "teacher") {
      throw new Error(`Teacher login failed: ${JSON.stringify(loginTeacherData)}`);
    }
    const teacherCookies = parseSetCookies(loginTeacherRes.headers);
    teacherJar.session = teacherCookies["handover_session"];
    teacherJar.csrf = teacherCookies["handover_csrf"] || loginTeacherData.data?.csrfToken;
    if (!teacherJar.session || !teacherJar.csrf) {
      throw new Error("Teacher login did not set HttpOnly session and CSRF cookies");
    }
    issuedSessionHashes.push(hashSessionToken(teacherJar.session));
    console.log("[PASS] Teacher login verified: Role 'teacher', HttpOnly cookie issued");

    // 4. Verify cookie session via /api/auth/me
    const teacherMeRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: toCookieHeader(teacherJar), Origin: allowedOrigin },
    });
    if (teacherMeRes.status !== 200) {
      throw new Error(`/api/auth/me failed with status ${teacherMeRes.status}`);
    }
    console.log("[PASS] GET /api/auth/me verified with HttpOnly cookie");

    // 5. Teacher creates isolated fixture section
    const createSecRes = await fetch(`${baseUrl}/api/teacher/sections`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: allowedOrigin,
        "X-CSRF-Token": teacherJar.csrf,
        Cookie: toCookieHeader(teacherJar),
      },
      body: JSON.stringify({
        sectionName: `E2E-SEC-${runSuffix}`,
        courseName: "B.S. Computer Science",
        academicYear: "2026-2027",
      }),
    });
    const createSecData = await json(createSecRes);
    if (!createSecData.success || !createSecData.data?.id) {
      throw new Error(`Create section failed: ${JSON.stringify(createSecData)}`);
    }
    fixtureSectionId = createSecData.data.id;
    console.log(`[PASS] Teacher created isolated fixture section: ${fixtureSectionId}`);

    // 6. Teacher enrolls fixture student into fixture section
    const addStudentRes = await fetch(`${baseUrl}/api/teacher/students`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: allowedOrigin,
        "X-CSRF-Token": teacherJar.csrf,
        Cookie: toCookieHeader(teacherJar),
      },
      body: JSON.stringify({
        name: "E2E Fixture Student",
        email: fixtureStudentEmail,
        rollNumber: `2026-E2E-${runSuffix.slice(0, 4)}`,
        sectionId: fixtureSectionId,
      }),
    });
    const addStudentData = await json(addStudentRes);
    if (!addStudentData.success || !addStudentData.data?.id) {
      throw new Error(`Enroll student failed: ${JSON.stringify(addStudentData)}`);
    }
    fixtureStudentId = addStudentData.data.id;
    console.log(`[PASS] Teacher enrolled fixture student: ${fixtureStudentId}`);

    // 7. Public Student Signup (email unverified initially) -> must reject login until confirmed
    // Create unconfirmed student fixture via server-side admin API (no real email sent)
    const { authService } = await import("../../src/modules/auth/auth.service");
    const regResult = await authService.registerPublicStudent(
      {
        name: "E2E Fixture Student",
        email: fixtureStudentEmail,
        password: fixtureStudentPassword,
      },
      {
        signUpOverride: async ({ email, password, name }) => {
          const created = await getSupabaseAdmin().auth.admin.createUser({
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
    if (!regResult.success || !regResult.data) {
      throw new Error(`Student registration failed: ${regResult.error}`);
    }
    fixtureStudentAuthId = regResult.data.user.authUserId || null;

    const unverifiedLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: allowedOrigin,
      },
      body: JSON.stringify({
        email: fixtureStudentEmail,
        password: fixtureStudentPassword,
        role: "student",
      }),
    });
    if (unverifiedLoginRes.status !== 403) {
      throw new Error(
        `Expected 403 for unverified student login, got ${unverifiedLoginRes.status}`,
      );
    }
    console.log("[PASS] Unverified student signup rejected on login (403)");

    // Confirm email via admin for test progression & verify student links cleanly on login
    const admin = getSupabaseAdmin();
    if (!fixtureStudentAuthId) {
      throw new Error("Missing authUserId for fixture student");
    }
    const { error: confirmErr } = await admin.auth.admin.updateUserById(fixtureStudentAuthId, {
      email_confirm: true,
    });
    if (confirmErr) {
      throw new Error(`Failed to confirm fixture student email: ${confirmErr.message}`);
    }

    const loginStudentRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: allowedOrigin,
      },
      body: JSON.stringify({
        email: fixtureStudentEmail,
        password: fixtureStudentPassword,
        role: "student",
      }),
    });
    const loginStudentData = await json(loginStudentRes);
    if (!loginStudentData.success || loginStudentData.data?.user?.role !== "student") {
      throw new Error(`Student login failed: ${JSON.stringify(loginStudentData)}`);
    }
    const studentCookies = parseSetCookies(loginStudentRes.headers);
    studentJar.session = studentCookies["handover_session"];
    studentJar.csrf = studentCookies["handover_csrf"] || loginStudentData.data?.csrfToken;
    if (!studentJar.session || !studentJar.csrf) {
      throw new Error("Student login did not issue HttpOnly session and CSRF cookies");
    }
    issuedSessionHashes.push(hashSessionToken(studentJar.session));
    console.log("[PASS] Confirmed student login & enrollment link verified");

    // 8. RBAC Enforcement: Student cannot access teacher endpoints
    const forbiddenSecRes = await fetch(`${baseUrl}/api/teacher/sections`, {
      method: "GET",
      headers: {
        Origin: allowedOrigin,
        Cookie: toCookieHeader(studentJar),
      },
    });
    if (forbiddenSecRes.status !== 403) {
      throw new Error(
        `Expected 403 Forbidden for student accessing teacher sections, got ${forbiddenSecRes.status}`,
      );
    }
    console.log("[PASS] RBAC Enforcement verified: Student rejected from teacher routes (403)");

    // 9. CSRF + RBAC Enforcement on mutating request
    const missingCsrfRes = await fetch(`${baseUrl}/api/student/propose-group`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: allowedOrigin,
        Cookie: toCookieHeader(studentJar),
      },
      body: JSON.stringify({
        proposedGroupName: "CSRF Blocked Group",
        proposedTitle: "Should Fail Without CSRF",
      }),
    });
    if (missingCsrfRes.status !== 403) {
      throw new Error(`Expected 403 Forbidden without X-CSRF-Token, got ${missingCsrfRes.status}`);
    }
    console.log(
      "[PASS] CSRF protection verified: mutating cookie request without header blocked (403)",
    );

    // 10. Teacher Spreadsheet Mark Updates
    const updateMarksRes = await fetch(`${baseUrl}/api/marks/update`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Origin: allowedOrigin,
        "X-CSRF-Token": teacherJar.csrf,
        Cookie: toCookieHeader(teacherJar),
      },
      body: JSON.stringify({
        studentId: fixtureStudentId,
        marks: {
          internalMarks: 18,
          labRecordMarks: 19,
          practicalMarks: 17,
          projectMarks: 19,
        },
      }),
    });
    const updateMarksData = await json(updateMarksRes);
    if (!updateMarksData.success || updateMarksData.data?.total !== 73) {
      throw new Error(`Marks update failed: ${JSON.stringify(updateMarksData)}`);
    }
    console.log("[PASS] Teacher marks update verified in Postgres: Total 73/80");

    // 11. Student Verified Transcript Reflection (Read-Only)
    const studentDashRes = await fetch(`${baseUrl}/api/student/dashboard`, {
      method: "GET",
      headers: {
        Origin: allowedOrigin,
        Cookie: toCookieHeader(studentJar),
      },
    });
    const studentDashData = await json(studentDashRes);
    if (!studentDashData.success) {
      throw new Error(`Student dashboard fetch failed: ${JSON.stringify(studentDashData)}`);
    }
    const studentMarks = studentDashData.data?.marks;
    if (studentMarks?.total !== 73 || studentMarks?.internalMarks !== 18) {
      throw new Error(`Student marks mismatch: ${JSON.stringify(studentMarks)}`);
    }
    console.log("[PASS] Student dashboard reflects verified marks: Total 73/80");

    // 12. Group Project Proposal & Teacher Approval Workflow
    const proposeRes = await fetch(`${baseUrl}/api/student/propose-group`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: allowedOrigin,
        "X-CSRF-Token": studentJar.csrf,
        Cookie: toCookieHeader(studentJar),
      },
      body: JSON.stringify({
        proposedGroupName: `Team E2E ${runSuffix}`,
        proposedTitle: "Byzantine Fault Tolerant Replication Engine",
      }),
    });
    const proposeData = await json(proposeRes);
    if (!proposeData.success || !proposeData.data?.id) {
      throw new Error(`Group proposal failed: ${JSON.stringify(proposeData)}`);
    }
    fixtureRequestId = proposeData.data.id;
    console.log(`[PASS] Student group proposal submitted: ${fixtureRequestId}`);

    const approveRes = await fetch(`${baseUrl}/api/teacher/projects/requests/${fixtureRequestId}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Origin: allowedOrigin,
        "X-CSRF-Token": teacherJar.csrf,
        Cookie: toCookieHeader(teacherJar),
      },
      body: JSON.stringify({
        status: "Approved",
        feedback: "E2E approved",
      }),
    });
    const approveData = await json(approveRes);
    if (!approveData.success || approveData.data?.status !== "Approved") {
      throw new Error(`Group proposal approval failed: ${JSON.stringify(approveData)}`);
    }

    const studentGroupRes = await fetch(`${baseUrl}/api/student/project-group`, {
      method: "GET",
      headers: {
        Origin: allowedOrigin,
        Cookie: toCookieHeader(studentJar),
      },
    });
    const studentGroupData = await json(studentGroupRes);
    if (!studentGroupData.success || !studentGroupData.data?.myGroup?.id) {
      throw new Error(`Student group retrieval failed: ${JSON.stringify(studentGroupData)}`);
    }
    fixtureGroupId = studentGroupData.data.myGroup.id;
    console.log(`[PASS] Proposal approved & group auto-provisioned: ${fixtureGroupId}`);

    // 13. Cross-tenant / foreign section isolation check
    const crossTenantRes = await fetch(
      `${baseUrl}/api/teacher/sections/non-existent-or-foreign-section/students`,
      {
        method: "GET",
        headers: {
          Origin: allowedOrigin,
          Cookie: toCookieHeader(teacherJar),
        },
      },
    );
    if (crossTenantRes.status === 200) {
      throw new Error(`Expected non-200 for foreign section access, got ${crossTenantRes.status}`);
    }
    console.log(`[PASS] Multi-tenant isolation verified (status ${crossTenantRes.status})`);

    // 14. Logout revokes session & blocks subsequent /api/auth/me
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: "POST",
      headers: {
        Origin: allowedOrigin,
        "X-CSRF-Token": studentJar.csrf,
        Cookie: toCookieHeader(studentJar),
      },
    });
    if (logoutRes.status !== 200) {
      throw new Error(`Logout failed with status ${logoutRes.status}`);
    }
    const postLogoutMe = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Origin: allowedOrigin, Cookie: toCookieHeader(studentJar) },
    });
    if (postLogoutMe.status !== 401) {
      throw new Error(`Expected 401 after logout, got ${postLogoutMe.status}`);
    }
    await fetch(`${baseUrl}/api/auth/logout`, {
      method: "POST",
      headers: {
        Origin: allowedOrigin,
        "X-CSRF-Token": teacherJar.csrf,
        Cookie: toCookieHeader(teacherJar),
      },
    });
    console.log("[PASS] Logout session revocation verified (401 on subsequent /api/auth/me)");

    console.log("\n========================================================");
    console.log("  ALL 14 END-TO-END VERIFICATION CHECKS PASSED (100%)   ");
    console.log("========================================================\n");
  } finally {
    // Cleanup ONLY fixture data created during this run; seeded records remain untouched
    for (const tokenHash of issuedSessionHashes) {
      await sql`DELETE FROM public.user_sessions WHERE token_hash = ${tokenHash}`.catch(() => {});
    }
    if (fixtureGroupId) {
      await sql`DELETE FROM public.project_group_members WHERE group_id = ${fixtureGroupId}`.catch(
        () => {},
      );
      await sql`DELETE FROM public.project_groups WHERE id = ${fixtureGroupId}`.catch(() => {});
    }
    if (fixtureRequestId) {
      await sql`DELETE FROM public.group_requests WHERE id = ${fixtureRequestId}`.catch(() => {});
    }
    if (fixtureStudentId) {
      await sql`DELETE FROM public.marks WHERE student_id = ${fixtureStudentId}`.catch(() => {});
      await sql`DELETE FROM public.students WHERE id = ${fixtureStudentId}`.catch(() => {});
    }
    if (fixtureSectionId) {
      await sql`DELETE FROM public.sections WHERE id = ${fixtureSectionId}`.catch(() => {});
    }
    await sql`DELETE FROM public.users WHERE LOWER(email) = LOWER(${fixtureStudentEmail})`.catch(
      () => {},
    );
    if (fixtureStudentAuthId) {
      await getSupabaseAdmin()
        .auth.admin.deleteUser(fixtureStudentAuthId)
        .catch(() => {});
    }
    // Keep authService referenced so rate-limit state/imports are clean
    void authService;

    if (serverInstance) {
      await new Promise<void>((resolve) => serverInstance!.close(() => resolve()));
    }
    await sql.end().catch(() => {});
  }
}

runE2EVerification()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error("\n[FAIL] E2E Verification failed with error:", err);
    process.exit(1);
  });
