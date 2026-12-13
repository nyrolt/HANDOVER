import crypto from "node:crypto";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { User } from "@handover/shared";
import { sql } from "../../src/config/database.js";
import { authService, hashSessionToken } from "../../src/modules/auth/auth.service.js";
import { authController } from "../../src/modules/auth/auth.controller.js";
import type {
  ControllerRequest,
  ControllerResponse,
} from "../../src/modules/auth/auth.controller.js";

function makeTestJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.randomBytes(24).toString("base64url");
  return `${header}.${body}.${sig}`;
}

function createMockRes() {
  const state: {
    statusCode: number;
    body: unknown;
    headers: Record<string, string>;
    clearedCookies: string[];
  } = {
    statusCode: 200,
    body: null,
    headers: {},
    clearedCookies: [],
  };
  const res: ControllerResponse = {
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    json(data: unknown) {
      state.body = data;
    },
    setHeader(name: string, value: string) {
      state.headers[name.toLowerCase()] = value;
    },
    clearCookie(name: string) {
      state.clearedCookies.push(name);
    },
  };
  return { res, state };
}

describe("P3-2 Account Self-Service: Password Recovery, Verification Resend & Active Sessions", () => {
  const tag = crypto.randomBytes(4).toString("hex");
  const instId = `inst_p3_${tag}`;
  const authUuidA = crypto.randomUUID();
  const authUuidB = crypto.randomUUID();

  const userA: User = {
    id: `usr_p3_a_${tag}`,
    institutionId: instId,
    email: `p3a_${tag}@college.edu`,
    name: "User P3 A",
    role: "student",
    authUserId: authUuidA,
    createdAt: new Date().toISOString(),
  };

  const userB: User = {
    id: `usr_p3_b_${tag}`,
    institutionId: instId,
    email: `p3b_${tag}@college.edu`,
    name: "User P3 B",
    role: "student",
    authUserId: authUuidB,
    createdAt: new Date().toISOString(),
  };

  const sessA1 = `sess_p3_a1_${tag}`;
  const sessA2 = `sess_p3_a2_${tag}`;
  const sessAExpired = `sess_p3_aexp_${tag}`;
  const sessB1 = `sess_p3_b1_${tag}`;
  const rawTokenA1 = `tok_${crypto.randomBytes(28).toString("hex")}`;
  const validRecoveryJwt = makeTestJwt({
    sub: authUuidA,
    amr: [{ method: "recovery", timestamp: Math.floor(Date.now() / 1000) }],
    exp: Math.floor(Date.now() / 1000) + 1800,
  });
  const ordinaryLoginJwt = makeTestJwt({
    sub: authUuidA,
    amr: [{ method: "password", timestamp: Math.floor(Date.now() / 1000) }],
    exp: Math.floor(Date.now() / 1000) + 1800,
  });

  beforeAll(async () => {
    await sql`
      INSERT INTO public.institutions (id, name, code, created_at, updated_at)
      VALUES (${instId}, ${`Inst ${tag}`}, ${`P3_${tag}`.toUpperCase()}, NOW(), NOW())
    `;

    // Use existing auth.users rows' FK constraint: inspect if auth_user_id FK requires an auth.users row
    const [existingAuth] = await sql<Array<{ auth_user_id: string }>>`
      SELECT auth_user_id::text AS auth_user_id
      FROM public.users
      WHERE auth_user_id IS NOT NULL
      LIMIT 1
    `;
    const usableAuthUuid = existingAuth?.auth_user_id || authUuidA;

    await sql`
      INSERT INTO public.users (id, institution_id, email, name, role, email_verified_at, created_at, updated_at)
      VALUES
        (${userA.id}, ${instId}, ${userA.email}, ${userA.name}, 'student', NOW(), NOW(), NOW()),
        (${userB.id}, ${instId}, ${userB.email}, ${userB.name}, 'student', NOW(), NOW(), NOW())
    `;

    const futureIso = new Date(Date.now() + 3600_000).toISOString();
    const pastIso = new Date(Date.now() - 3600_000).toISOString();

    await sql`
      INSERT INTO public.user_sessions (id, user_id, auth_user_id, token_hash, expires_at, created_at)
      VALUES
        (${sessA1}, ${userA.id}, ${usableAuthUuid}::uuid, ${hashSessionToken(rawTokenA1)}, ${futureIso}::timestamptz, NOW()),
        (${sessA2}, ${userA.id}, ${usableAuthUuid}::uuid, ${hashSessionToken(`tok_a2_${tag}_${crypto.randomBytes(16).toString("hex")}`)}, ${futureIso}::timestamptz, NOW() - INTERVAL '1 minute'),
        (${sessAExpired}, ${userA.id}, ${usableAuthUuid}::uuid, ${hashSessionToken(`tok_aexp_${tag}_${crypto.randomBytes(16).toString("hex")}`)}, ${pastIso}::timestamptz, NOW() - INTERVAL '2 hours'),
        (${sessB1}, ${userB.id}, ${usableAuthUuid}::uuid, ${hashSessionToken(`tok_b1_${tag}_${crypto.randomBytes(16).toString("hex")}`)}, ${futureIso}::timestamptz, NOW())
    `;
  });

  afterAll(async () => {
    await sql`DELETE FROM public.user_sessions WHERE id IN (${sessA1}, ${sessA2}, ${sessAExpired}, ${sessB1})`;
    await sql`
      DELETE FROM public.token_blacklist
      WHERE token_hash IN (
        ${hashSessionToken(rawTokenA1)},
        ${hashSessionToken(`recovery:${validRecoveryJwt}`)}
      )
    `;
    await sql`DELETE FROM public.institutions WHERE id = ${instId}`;
  });

  it("validates forgot-password input, returns anti-enumeration 200, and maps upstream 429", async () => {
    const bad = await authService.requestPasswordReset({ email: "not-an-email" });
    expect(bad.success).toBe(false);
    expect(bad.statusCode).toBe(400);

    let capturedRedirect = "";
    const ok = await authService.requestPasswordReset(
      { email: "student@college.edu" },
      {
        resetOverride: async (_email, redirectTo) => {
          capturedRedirect = redirectTo;
          return { error: null };
        },
      },
    );
    expect(ok.success).toBe(true);
    expect(ok.statusCode).toBe(200);
    expect(capturedRedirect).toContain("/auth?mode=reset");

    const throttled = await authService.requestPasswordReset(
      { email: "student@college.edu" },
      {
        resetOverride: async () => ({ error: { message: "rate limit exceeded", status: 429 } }),
      },
    );
    expect(throttled.success).toBe(false);
    expect(throttled.statusCode).toBe(429);
  });

  it("enforces password strength, rejects expired/ordinary/replayed tokens, and accepts single-use recovery JWTs", async () => {
    const weak = await authService.confirmPasswordReset({
      accessToken: validRecoveryJwt,
      newPassword: "weak",
    });
    expect(weak.success).toBe(false);
    expect(weak.statusCode).toBe(400);

    const expired = await authService.confirmPasswordReset(
      { accessToken: validRecoveryJwt, newPassword: "StrongPassword1" },
      {
        verifyRecoveryToken: async () => ({
          user: null,
          error: { message: "Token expired" },
        }),
      },
    );
    expect(expired.success).toBe(false);
    expect(expired.statusCode).toBe(400);
    expect(expired.error).toMatch(/invalid or has expired/i);

    // Ordinary non-recovery access token MUST be rejected even if Supabase getUser succeeds
    let ordinaryUpdateCalled = false;
    const ordinaryRejected = await authService.confirmPasswordReset(
      { accessToken: ordinaryLoginJwt, newPassword: "StrongPassword1" },
      {
        verifyRecoveryToken: async () => ({
          user: { id: authUuidA, email: userA.email },
          error: null,
        }),
        updatePasswordOverride: async () => {
          ordinaryUpdateCalled = true;
          return { error: null };
        },
      },
    );
    expect(ordinaryRejected.success).toBe(false);
    expect(ordinaryRejected.statusCode).toBe(400);
    expect(ordinaryRejected.error).toMatch(/recovery credential/i);
    expect(ordinaryUpdateCalled).toBe(false);

    // Valid recovery JWT succeeds once
    let updateCalls = 0;
    let updatedPasswordFor = "";
    const ok = await authService.confirmPasswordReset(
      { accessToken: validRecoveryJwt, newPassword: "StrongPassword1" },
      {
        verifyRecoveryToken: async () => ({
          user: { id: authUuidA, email: userA.email },
          error: null,
        }),
        updatePasswordOverride: async (uid) => {
          updateCalls += 1;
          updatedPasswordFor = uid;
          return { error: null };
        },
      },
    );
    expect(ok.success).toBe(true);
    expect(ok.statusCode).toBe(200);
    expect(updatedPasswordFor).toBe(authUuidA);
    expect(updateCalls).toBe(1);

    // Replaying the exact same recovery JWT MUST be blocked immediately
    const replayed = await authService.confirmPasswordReset(
      { accessToken: validRecoveryJwt, newPassword: "AnotherPassword2" },
      {
        verifyRecoveryToken: async () => ({
          user: { id: authUuidA, email: userA.email },
          error: null,
        }),
        updatePasswordOverride: async () => {
          updateCalls += 1;
          return { error: null };
        },
      },
    );
    expect(replayed.success).toBe(false);
    expect(replayed.statusCode).toBe(400);
    expect(replayed.error).toMatch(/already been used|expired/i);
    expect(updateCalls).toBe(1);
  });

  it("handles resend verification email with validation and anti-enumeration 200", async () => {
    const invalid = await authService.resendVerificationEmail({ email: "bad" });
    expect(invalid.success).toBe(false);
    expect(invalid.statusCode).toBe(400);

    const ok = await authService.resendVerificationEmail(
      { email: userA.email },
      { resendOverride: async () => ({ error: null }) },
    );
    expect(ok.success).toBe(true);
    expect(ok.statusCode).toBe(200);
  });

  it("lists only active sessions without exposing token hashes, blocks cross-user session IDOR, and revokes server-side", async () => {
    const { res: listRes, state: listState } = createMockRes();
    await authController.listSessions(
      { user: userA, sessionId: sessA1, body: {} } as ControllerRequest,
      listRes,
    );
    expect(listState.statusCode).toBe(200);
    const listBody = listState.body as {
      data?: Array<Record<string, unknown>>;
    };
    const sessions = listBody.data || [];
    expect(sessions.map((s) => s["id"])).toEqual([sessA1, sessA2]);
    expect(sessions[0]?.["isCurrent"]).toBe(true);
    expect(sessions[1]?.["isCurrent"]).toBe(false);
    // Ensure token_hash / sessionToken is NEVER leaked
    expect(JSON.stringify(sessions)).not.toContain("token_hash");
    expect(JSON.stringify(sessions)).not.toContain(hashSessionToken(rawTokenA1));

    // Cross-user IDOR attempt: User B trying to revoke User A's session must return 404
    const { res: idorRes, state: idorState } = createMockRes();
    await authController.revokeSessionById(
      {
        user: userB,
        sessionId: sessB1,
        params: { sessionId: sessA2 },
        body: {},
      } as ControllerRequest,
      idorRes,
    );
    expect(idorState.statusCode).toBe(404);

    // User A revokes their own secondary session (sessA2)
    const { res: revRes, state: revState } = createMockRes();
    await authController.revokeSessionById(
      {
        user: userA,
        sessionId: sessA1,
        params: { sessionId: sessA2 },
        body: {},
      } as ControllerRequest,
      revRes,
    );
    expect(revState.statusCode).toBe(200);

    const [a2Row] = await sql<Array<{ revoked_at: string | null }>>`
      SELECT revoked_at FROM public.user_sessions WHERE id = ${sessA2}
    `;
    expect(a2Row?.revoked_at).not.toBeNull();

    // User A invokes logoutAll -> revokes remaining active session server-side & clears cookies
    const { res: allRes, state: allState } = createMockRes();
    await authController.logoutAll(
      {
        user: userA,
        sessionId: sessA1,
        cookies: { handover_session: rawTokenA1 },
        body: {},
      } as ControllerRequest,
      allRes,
    );
    expect(allState.statusCode).toBe(200);
    expect(allState.clearedCookies).toContain("handover_session");

    const remaining = await authService.listActiveSessionsForUser(userA.id);
    expect(remaining.length).toBe(0);
    expect(await authService.verifySession(rawTokenA1)).toBeNull();
  });
});
