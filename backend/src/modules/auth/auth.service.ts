import crypto from "node:crypto";
import type { Student, User, UserRole } from "@handover/shared";
import { serverConfig } from "../../config/env";
import { createSupabaseAuthClient, getSupabaseAdmin, sql } from "../../config/database";
import { logger } from "../../config/logger";
import {
  ForgotPasswordSchema,
  LoginSchema,
  RegisterSchema,
  ResendVerificationSchema,
  ResetPasswordSchema,
} from "@handover/shared";
import { TokenBlacklistService } from "../security/tokenBlacklist";

export interface AuthResult<T = unknown> {
  success: boolean;
  statusCode: number;
  error?: string;
  data?: T;
}

export interface RegisterOutput {
  requiresEmailVerification: boolean;
  user: User;
}

export interface LoginOutput {
  user: User;
  studentProfile?: Student | undefined;
  sessionId: string;
  sessionToken: string;
  expiresAt: string;
}

export interface VerifiedSession {
  sessionId: string;
  user: User;
  studentProfile?: Student | undefined;
}

export interface ActiveSessionSummary {
  id: string;
  createdAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

interface DbUserRow {
  id: string;
  institution_id: string;
  email: string;
  name: string;
  role: UserRole;
  department: string | null;
  auth_user_id: string | null;
  email_verified_at: string | Date | null;
  created_at: string | Date;
  updated_at: string | Date | null;
  deleted_at: string | Date | null;
}

interface DbSessionRow extends DbUserRow {
  session_id: string;
  expires_at: string | Date;
  revoked_at: string | Date | null;
  is_blacklisted: boolean;
}

interface DbStudentRow {
  id: string;
  user_id: string | null;
  name: string;
  email: string;
  roll_number: string;
  section_id: string;
  institution_id: string;
  project_group_id: string | null;
  created_at: string | Date;
  updated_at: string | Date | null;
  deleted_at: string | Date | null;
}

function toIsoString(val: string | Date | null | undefined): string | undefined {
  if (!val) return undefined;
  return val instanceof Date ? val.toISOString() : String(val);
}

function mapUserRow(row: DbUserRow): User {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    authUserId: row.auth_user_id ?? undefined,
    emailVerifiedAt: toIsoString(row.email_verified_at) ?? null,
    department: row.department ?? undefined,
    institutionId: row.institution_id,
    createdAt: toIsoString(row.created_at) ?? new Date().toISOString(),
    updatedAt: toIsoString(row.updated_at),
    deletedAt: toIsoString(row.deleted_at) ?? null,
  };
}

function mapStudentRow(row: DbStudentRow): Student {
  return {
    id: row.id,
    userId: row.user_id ?? "",
    name: row.name,
    email: row.email,
    rollNumber: row.roll_number,
    sectionId: row.section_id,
    institutionId: row.institution_id,
    projectGroupId: row.project_group_id ?? undefined,
    createdAt: toIsoString(row.created_at) ?? new Date().toISOString(),
    updatedAt: toIsoString(row.updated_at),
    deletedAt: toIsoString(row.deleted_at) ?? null,
  };
}

/**
 * Decodes the payload claims of a Supabase JWT ONLY AFTER `supabaseAdmin.auth.getUser()`
 * has cryptographically verified the token signature, issuer, and expiry.
 * Verifies that the JWT `amr` (Authentication Methods Reference) explicitly includes `recovery`,
 * preventing ordinary login access tokens from being abused on `/api/auth/reset-password`.
 */
export function inspectVerifiedRecoveryJwt(token: string): {
  isRecovery: boolean;
  expiresAt: Date;
} {
  const defaultExpiry = new Date(Date.now() + 60 * 60 * 1000);
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) {
    return { isRecovery: false, expiresAt: defaultExpiry };
  }

  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const payload = JSON.parse(Buffer.from(padded, "base64").toString("utf8")) as {
      amr?: Array<string | { method?: string }>;
      exp?: number;
    };

    const amr = Array.isArray(payload.amr) ? payload.amr : [];
    const isRecovery = amr.some((entry) => {
      if (typeof entry === "string") {
        return entry.toLowerCase() === "recovery";
      }
      return (
        typeof entry === "object" &&
        entry !== null &&
        typeof entry.method === "string" &&
        entry.method.toLowerCase() === "recovery"
      );
    });

    const expiresAt =
      typeof payload.exp === "number" && Number.isFinite(payload.exp) && payload.exp > 0
        ? new Date(Math.max(payload.exp * 1000, Date.now() + 5 * 60 * 1000))
        : defaultExpiry;

    return { isRecovery, expiresAt };
  } catch {
    return { isRecovery: false, expiresAt: defaultExpiry };
  }
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken, "utf8").digest("hex");
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

class AuthService {
  private async findStudentProfile(
    userId: string,
    institutionId: string,
  ): Promise<Student | undefined> {
    const rows = (await sql<DbStudentRow[]>`
      SELECT
        st.id,
        st.user_id,
        st.name,
        st.email,
        st.roll_number,
        st.section_id,
        st.institution_id,
        st.project_group_id,
        st.created_at,
        st.updated_at,
        st.deleted_at
      FROM public.students st
      JOIN public.sections sec ON sec.id = st.section_id
      WHERE st.user_id = ${userId}
        AND st.institution_id = ${institutionId}
        AND st.deleted_at IS NULL
        AND sec.deleted_at IS NULL
      ORDER BY st.created_at ASC
      LIMIT 1
    `) as DbStudentRow[];

    const first = rows[0];
    return first ? mapStudentRow(first) : undefined;
  }

  /**
   * Public signup via Supabase Auth.
   * - Role tampering is rejected (403) and role is always assigned server-side as 'student'.
   * - Public signup never auto-confirms email and never creates a session until verified.
   * - If database provisioning fails after Supabase Auth creation, cleans up auth.users to prevent orphans.
   */
  public async registerPublicStudent(
    rawInput: unknown,
    hooks?: {
      beforeUserInsert?: () => Promise<void>;
      signUpOverride?: (params: { email: string; password: string; name: string }) => Promise<{
        user: { id: string; identities?: unknown[] } | null;
        error: { message: string } | null;
      }>;
    },
  ): Promise<AuthResult<RegisterOutput>> {
    const rawObj =
      rawInput && typeof rawInput === "object" ? (rawInput as Record<string, unknown>) : {};

    if (
      rawObj["role"] !== undefined &&
      rawObj["role"] !== null &&
      String(rawObj["role"]).trim().toLowerCase() !== "student"
    ) {
      logger.warn("Blocked signup role-tampering attempt", {
        attemptedRole: String(rawObj["role"]),
      });
      return {
        success: false,
        statusCode: 403,
        error: "Role assignment is controlled by the server",
      };
    }

    const parsed = RegisterSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        success: false,
        statusCode: 400,
        error: parsed.error.issues[0]?.message || "Invalid registration details",
      };
    }

    const { name, email, password, rollNumber, sectionId } = parsed.data;

    const allowedDomains = (process.env["ALLOWED_SIGNUP_DOMAINS"] || "")
      .split(",")
      .map((d) => d.trim().toLowerCase().replace(/^@/, ""))
      .filter(Boolean);
    if (allowedDomains.length > 0) {
      const emailDomain = email.split("@")[1]?.toLowerCase() || "";
      if (!allowedDomains.includes(emailDomain)) {
        return {
          success: false,
          statusCode: 403,
          error: "Registration is restricted to approved institutional email domains",
        };
      }
    }

    if (process.env["REQUIRE_ENROLLED_STUDENT_SIGNUP"] === "true") {
      const enrolled = (await sql<Array<{ id: string }>>`
        SELECT id FROM public.students
        WHERE institution_id = ${serverConfig.institutionId}
          AND LOWER(email) = LOWER(${email})
          AND deleted_at IS NULL
        LIMIT 1
      `) as Array<{ id: string }>;
      if (enrolled.length === 0) {
        return {
          success: false,
          statusCode: 403,
          error: "Your email is not on an enrolled class roster. Contact your faculty.",
        };
      }
    }

    if (sectionId) {
      const validSections = (await sql<Array<{ id: string }>>`
        SELECT id FROM public.sections
        WHERE id = ${sectionId}
          AND institution_id = ${serverConfig.institutionId}
          AND deleted_at IS NULL
        LIMIT 1
      `) as Array<{ id: string }>;
      if (validSections.length === 0) {
        return {
          success: false,
          statusCode: 400,
          error: "Invalid section selected",
        };
      }
    }

    const existingUsers = (await sql<Array<{ id: string }>>`
      SELECT id FROM public.users WHERE LOWER(email) = LOWER(${email}) LIMIT 1
    `) as Array<{ id: string }>;

    if (existingUsers.length > 0) {
      return {
        success: false,
        statusCode: 409,
        error: "An account with this email address already exists",
      };
    }

    let data: { user: { id: string; identities?: unknown[] } | null };
    let error: { message: string } | null;

    if (hooks?.signUpOverride) {
      const overridden = await hooks.signUpOverride({ email, password, name });
      data = { user: overridden.user };
      error = overridden.error;
    } else {
      const authClient = createSupabaseAuthClient();
      const res = await authClient.auth.signUp({
        email,
        password,
        options: {
          data: {
            name,
          },
        },
      });
      data = { user: res.data.user };
      error = res.error;
    }

    if (error) {
      const msg = error.message.toLowerCase();
      const status = msg.includes("already registered")
        ? 409
        : (error as { status?: number }).status === 429 ||
            msg.includes("rate limit") ||
            msg.includes("too many")
          ? 429
          : 400;
      return {
        success: false,
        statusCode: status,
        error: status === 409 ? "An account with this email address already exists" : error.message,
      };
    }

    const createdAuthUser = data.user;
    if (!createdAuthUser) {
      return {
        success: false,
        statusCode: 400,
        error: "Unable to create authentication account",
      };
    }

    // Supabase returns an obfuscated user with empty identities if the email already exists
    if (Array.isArray(createdAuthUser.identities) && createdAuthUser.identities.length === 0) {
      return {
        success: false,
        statusCode: 409,
        error: "An account with this email address already exists",
      };
    }

    const userId = `usr_${crypto.randomUUID()}`;
    const institutionId = serverConfig.institutionId;

    try {
      if (hooks?.beforeUserInsert) {
        await hooks.beforeUserInsert();
      }

      const inserted = (await sql<DbUserRow[]>`
        INSERT INTO public.users (
          id,
          institution_id,
          email,
          name,
          role,
          roll_number,
          section_id,
          auth_user_id,
          email_verified_at,
          created_at,
          updated_at
        )
        VALUES (
          ${userId},
          ${institutionId},
          ${email},
          ${name},
          'student',
          ${rollNumber ?? null},
          ${sectionId ?? null},
          ${createdAuthUser.id},
          NULL,
          NOW(),
          NOW()
        )
        RETURNING
          id,
          institution_id,
          email,
          name,
          role,
          department,
          auth_user_id,
          email_verified_at,
          created_at,
          updated_at,
          deleted_at
      `) as DbUserRow[];

      const userRow = inserted[0];
      if (!userRow) {
        throw new Error("User row insert returned no rows");
      }

      return {
        success: true,
        statusCode: 201,
        data: {
          requiresEmailVerification: true,
          user: mapUserRow(userRow),
        },
      };
    } catch (err) {
      try {
        await getSupabaseAdmin().auth.admin.deleteUser(createdAuthUser.id);
      } catch (cleanupErr) {
        logger.error(
          "Failed to clean up orphaned auth user after signup failure",
          cleanupErr instanceof Error ? cleanupErr : new Error(String(cleanupErr)),
          { userId: createdAuthUser.id },
        );
      }

      logger.error(
        "Signup failed during database provisioning",
        err instanceof Error ? err : new Error(String(err)),
      );

      return {
        success: false,
        statusCode: 500,
        error: "Registration failed. Please try again.",
      };
    }
  }

  /**
   * Authenticate verified user via Supabase Auth and mint an opaque server-side Postgres session.
   */
  public async loginWithPassword(rawInput: unknown): Promise<AuthResult<LoginOutput>> {
    const parsed = LoginSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        success: false,
        statusCode: 400,
        error: parsed.error.issues[0]?.message || "Email and password are required",
      };
    }

    const { email, password, role: expectedRole } = parsed.data;
    const authClient = createSupabaseAuthClient();
    const { data, error } = await authClient.auth.signInWithPassword({ email, password });

    if (error) {
      const code = (error as { code?: string }).code;
      if (
        code === "email_not_confirmed" ||
        error.message.toLowerCase().includes("email not confirmed")
      ) {
        return {
          success: false,
          statusCode: 403,
          error: "Please verify your email address before signing in",
        };
      }
      return {
        success: false,
        statusCode: 401,
        error: "Invalid email or password",
      };
    }

    const authUser = data.user;
    if (!authUser) {
      return {
        success: false,
        statusCode: 401,
        error: "Invalid email or password",
      };
    }

    const confirmedAt = authUser.email_confirmed_at;
    if (!confirmedAt) {
      return {
        success: false,
        statusCode: 403,
        error: "Please verify your email address before signing in",
      };
    }

    let userRows = (await sql<DbUserRow[]>`
      SELECT
        id,
        institution_id,
        email,
        name,
        role,
        department,
        auth_user_id,
        email_verified_at,
        created_at,
        updated_at,
        deleted_at
      FROM public.users
      WHERE auth_user_id = ${authUser.id}
        AND deleted_at IS NULL
      LIMIT 1
    `) as DbUserRow[];

    if (userRows.length === 0) {
      userRows = (await sql<DbUserRow[]>`
        SELECT
          id,
          institution_id,
          email,
          name,
          role,
          department,
          auth_user_id,
          email_verified_at,
          created_at,
          updated_at,
          deleted_at
        FROM public.users
        WHERE LOWER(email) = LOWER(${email})
          AND auth_user_id IS NULL
          AND deleted_at IS NULL
        LIMIT 1
      `) as DbUserRow[];
    }

    const dbUser = userRows[0];
    if (!dbUser) {
      return {
        success: false,
        statusCode: 403,
        error: "Account profile not provisioned or disabled",
      };
    }

    if (expectedRole && dbUser.role !== expectedRole) {
      return {
        success: false,
        statusCode: 403,
        error: "Account role does not match selected portal",
      };
    }

    // Record verification timestamp and link auth_user_id only once verified
    const updatedUsers = (await sql<DbUserRow[]>`
      UPDATE public.users
      SET
        auth_user_id = COALESCE(auth_user_id, ${authUser.id}::uuid),
        email_verified_at = COALESCE(email_verified_at, ${confirmedAt}::timestamptz),
        updated_at = NOW()
      WHERE id = ${dbUser.id}
      RETURNING
        id,
        institution_id,
        email,
        name,
        role,
        department,
        auth_user_id,
        email_verified_at,
        created_at,
        updated_at,
        deleted_at
    `) as DbUserRow[];

    const verifiedUser = mapUserRow(updatedUsers[0] || dbUser);

    // Link pre-provisioned active student enrollment records ONLY after email verification
    let studentProfile: Student | undefined;
    if (verifiedUser.role === "student") {
      const targetInst = verifiedUser.institutionId ?? serverConfig.institutionId;
      await sql`
        UPDATE public.students st
        SET user_id = ${verifiedUser.id}, updated_at = NOW()
        FROM public.sections sec
        WHERE st.section_id = sec.id
          AND LOWER(st.email) = LOWER(${verifiedUser.email})
          AND st.institution_id = ${targetInst}
          AND st.user_id IS NULL
          AND st.deleted_at IS NULL
          AND sec.deleted_at IS NULL
      `;

      studentProfile = await this.findStudentProfile(verifiedUser.id, targetInst);
    }

    const sessionToken = generateSessionToken();
    const tokenHash = hashSessionToken(sessionToken);
    const sessionId = `sess_${crypto.randomUUID()}`;
    const expiresAt = new Date(Date.now() + serverConfig.sessionTtlMs);

    await sql`
      INSERT INTO public.user_sessions (
        id,
        user_id,
        auth_user_id,
        token_hash,
        expires_at,
        created_at
      )
      VALUES (
        ${sessionId},
        ${verifiedUser.id},
        ${authUser.id}::uuid,
        ${tokenHash},
        ${expiresAt.toISOString()}::timestamptz,
        NOW()
      )
    `;

    return {
      success: true,
      statusCode: 200,
      data: {
        user: verifiedUser,
        studentProfile,
        sessionId,
        sessionToken,
        expiresAt: expiresAt.toISOString(),
      },
    };
  }

  /**
   * Verify an opaque session token against public.user_sessions.
   * Rejects raw JWT / ID tokens, expired sessions, and revoked sessions.
   */
  public async verifySession(rawToken: string): Promise<VerifiedSession | null> {
    if (!rawToken || typeof rawToken !== "string") {
      return null;
    }

    const trimmed = rawToken.trim();
    // Reject JWTs (three dot-separated segments) and malformed short tokens before querying DB
    if (trimmed.length < 32 || trimmed.includes(".")) {
      return null;
    }

    const tokenHash = hashSessionToken(trimmed);

    // Single round-trip session + user + token_blacklist lookup (eliminates extra DB hop per request)
    const rows = (await sql<DbSessionRow[]>`
      SELECT
        s.id AS session_id,
        s.expires_at,
        s.revoked_at,
        (tb.token_hash IS NOT NULL) AS is_blacklisted,
        u.id,
        u.institution_id,
        u.email,
        u.name,
        u.role,
        u.department,
        u.auth_user_id,
        u.email_verified_at,
        u.created_at,
        u.updated_at,
        u.deleted_at
      FROM public.user_sessions s
      JOIN public.users u ON u.id = s.user_id
      LEFT JOIN public.token_blacklist tb
        ON tb.token_hash = s.token_hash
       AND tb.expires_at > NOW()
      WHERE s.token_hash = ${tokenHash}
      LIMIT 1
    `) as DbSessionRow[];

    const row = rows[0];
    if (!row) {
      return null;
    }

    if (row.revoked_at !== null || row.is_blacklisted) {
      return null;
    }

    if (new Date(row.expires_at).getTime() <= Date.now()) {
      return null;
    }

    if (row.deleted_at !== null || row.email_verified_at === null) {
      return null;
    }

    const user = mapUserRow(row);
    const studentProfile =
      user.role === "student"
        ? await this.findStudentProfile(user.id, user.institutionId ?? serverConfig.institutionId)
        : undefined;

    return {
      sessionId: row.session_id,
      user,
      studentProfile,
    };
  }

  /**
   * Revoke an active server-side session token (logout).
   */
  public async revokeSession(rawToken: string | undefined): Promise<void> {
    if (!rawToken || rawToken.includes(".") || rawToken.trim().length < 32) {
      return;
    }

    const tokenHash = hashSessionToken(rawToken.trim());
    await TokenBlacklistService.revokeToken(rawToken.trim(), {
      reason: "logout",
      ttlSeconds: Math.ceil(serverConfig.sessionTtlMs / 1000),
    });
    await sql`
      UPDATE public.user_sessions
      SET revoked_at = NOW()
      WHERE token_hash = ${tokenHash}
        AND revoked_at IS NULL
    `;
  }

  /**
   * Revoke all active sessions for a user across all devices.
   */
  public async revokeAllSessionsForUser(userId: string): Promise<number> {
    const rows = await sql<Array<{ id: string }>>`
      UPDATE public.user_sessions
      SET revoked_at = NOW()
      WHERE user_id = ${userId}
        AND revoked_at IS NULL
      RETURNING id
    `;
    return rows.length;
  }

  /**
   * List active, non-expired, non-revoked sessions for the authenticated user.
   * Never selects or returns token hashes.
   */
  public async listActiveSessionsForUser(
    userId: string,
    currentSessionId?: string,
  ): Promise<ActiveSessionSummary[]> {
    const rows = await sql<
      Array<{ id: string; created_at: string | Date; expires_at: string | Date }>
    >`
      SELECT id, created_at, expires_at
      FROM public.user_sessions
      WHERE user_id = ${userId}
        AND revoked_at IS NULL
        AND expires_at > NOW()
      ORDER BY created_at DESC
      LIMIT 50
    `;
    return rows.map((row) => ({
      id: row.id,
      createdAt: toIsoString(row.created_at) ?? new Date().toISOString(),
      expiresAt: toIsoString(row.expires_at) ?? new Date().toISOString(),
      isCurrent: Boolean(currentSessionId && row.id === currentSessionId),
    }));
  }

  /**
   * Revoke a single active session owned by userId (prevents cross-user IDOR).
   */
  public async revokeSessionByIdForUser(userId: string, sessionId: string): Promise<boolean> {
    const trimmedId = sessionId.trim();
    if (!trimmedId) return false;
    const rows = await sql<Array<{ id: string }>>`
      UPDATE public.user_sessions
      SET revoked_at = NOW()
      WHERE id = ${trimmedId}
        AND user_id = ${userId}
        AND revoked_at IS NULL
      RETURNING id
    `;
    return rows.length > 0;
  }

  /**
   * Initiates a Supabase Auth password recovery email.
   * Always returns a generic 200 confirmation to prevent account enumeration.
   */
  public async requestPasswordReset(
    rawInput: unknown,
    hooks?: {
      resetOverride?: (
        email: string,
        redirectTo: string,
      ) => Promise<{ error: { message: string; status?: number } | null }>;
    },
  ): Promise<AuthResult<{ message: string }>> {
    const parsed = ForgotPasswordSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        success: false,
        statusCode: 400,
        error: parsed.error.issues[0]?.message || "Please enter a valid email address",
      };
    }

    const email = parsed.data.email;
    const appOrigin = (
      process.env["VITE_APP_URL"] ||
      serverConfig.corsOrigins[0] ||
      "http://localhost:5173"
    ).replace(/\/+$/, "");
    const redirectTo = `${appOrigin}/auth?mode=reset`;

    const result = hooks?.resetOverride
      ? await hooks.resetOverride(email, redirectTo)
      : await createSupabaseAuthClient().auth.resetPasswordForEmail(email, { redirectTo });

    if (result.error) {
      const msg = result.error.message || "";
      if (result.error.status === 429 || /rate limit|too many/i.test(msg)) {
        return {
          success: false,
          statusCode: 429,
          error: "Too many password reset requests. Please wait before trying again.",
        };
      }
      logger.warn("Supabase password reset returned non-fatal error", { reason: msg });
    }

    return {
      success: true,
      statusCode: 200,
      data: {
        message:
          "If an account exists for that email address, a password reset link has been sent.",
      },
    };
  }

  /**
   * Completes password reset using a verified Supabase recovery access token,
   * enforces recovery-only AMR claims and single-use replay protection,
   * updates the password via Supabase Auth Admin, and revokes all active Handover sessions.
   */
  public async confirmPasswordReset(
    rawInput: unknown,
    hooks?: {
      verifyRecoveryToken?: (token: string) => Promise<{
        user: { id: string; email?: string } | null;
        error: { message: string } | null;
      }>;
      updatePasswordOverride?: (
        authUserId: string,
        newPassword: string,
      ) => Promise<{ error: { message: string } | null }>;
    },
  ): Promise<AuthResult<{ message: string; revokedSessions: number }>> {
    const parsed = ResetPasswordSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        success: false,
        statusCode: 400,
        error: parsed.error.issues[0]?.message || "Invalid password reset request",
      };
    }

    const { accessToken, newPassword } = parsed.data;
    const recoveryReplayKey = `recovery:${accessToken}`;

    // Block replayed recovery tokens before calling Supabase Auth
    const alreadyUsed = await TokenBlacklistService.isTokenBlacklisted(recoveryReplayKey);
    if (alreadyUsed) {
      logger.warn("Blocked replayed password recovery token");
      return {
        success: false,
        statusCode: 400,
        error:
          "Password reset link is invalid, has already been used, or has expired. Please request a new reset link.",
      };
    }

    const verified = hooks?.verifyRecoveryToken
      ? await hooks.verifyRecoveryToken(accessToken)
      : await getSupabaseAdmin()
          .auth.getUser(accessToken)
          .then((r) => ({ user: r.data.user, error: r.error }));

    if (verified.error || !verified.user?.id) {
      return {
        success: false,
        statusCode: 400,
        error: "Password reset link is invalid or has expired. Please request a new reset link.",
      };
    }

    // Reject ordinary non-recovery access tokens (must carry signed amr: ["recovery"])
    const jwtClaims = inspectVerifiedRecoveryJwt(accessToken);
    if (!jwtClaims.isRecovery) {
      logger.warn("Rejected non-recovery access token on password reset endpoint", {
        authUserId: verified.user.id,
      });
      return {
        success: false,
        statusCode: 400,
        error:
          "Invalid recovery credential. Please open the password reset link sent to your email.",
      };
    }

    const authUserId = verified.user.id;
    const updateRes = hooks?.updatePasswordOverride
      ? await hooks.updatePasswordOverride(authUserId, newPassword)
      : await getSupabaseAdmin().auth.admin.updateUserById(authUserId, {
          password: newPassword,
        });

    if (updateRes.error) {
      logger.warn("Password reset updateUserById failed", { reason: updateRes.error.message });
      return {
        success: false,
        statusCode: 400,
        error: "Unable to update password. Please request a new password reset link.",
      };
    }

    // Prevent recovery token replay immediately across all replicas
    const ttlSeconds = Math.max(
      300,
      Math.ceil((jwtClaims.expiresAt.getTime() - Date.now()) / 1000),
    );
    await TokenBlacklistService.revokeToken(recoveryReplayKey, {
      reason: "password_recovery_used",
      ttlSeconds,
    });

    // Best-effort revocation of upstream Supabase Auth sessions
    if (!hooks?.verifyRecoveryToken) {
      try {
        await getSupabaseAdmin().auth.admin.signOut(accessToken, "global");
      } catch (signOutErr) {
        logger.warn("Upstream Supabase signOut after password reset failed", {
          reason: signOutErr instanceof Error ? signOutErr.message : String(signOutErr),
        });
      }
    }

    // Revoke all active server-side Handover sessions across every device
    let revokedSessions = 0;
    const matchingUsers = await sql<Array<{ id: string }>>`
      SELECT id
      FROM public.users
      WHERE auth_user_id = ${authUserId}::uuid
        AND deleted_at IS NULL
      LIMIT 1
    `;
    if (matchingUsers[0]?.id) {
      revokedSessions = await this.revokeAllSessionsForUser(matchingUsers[0].id);
    }

    return {
      success: true,
      statusCode: 200,
      data: {
        message:
          "Your password has been updated and all active sessions have been signed out. Please sign in with your new password.",
        revokedSessions,
      },
    };
  }

  /**
   * Resends a Supabase Auth signup verification email (anti-enumeration 200 response).
   */
  public async resendVerificationEmail(
    rawInput: unknown,
    hooks?: {
      resendOverride?: (
        email: string,
        emailRedirectTo: string,
      ) => Promise<{ error: { message: string; status?: number } | null }>;
    },
  ): Promise<AuthResult<{ message: string }>> {
    const parsed = ResendVerificationSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        success: false,
        statusCode: 400,
        error: parsed.error.issues[0]?.message || "Please enter a valid email address",
      };
    }

    const email = parsed.data.email;
    const appOrigin = (
      process.env["VITE_APP_URL"] ||
      serverConfig.corsOrigins[0] ||
      "http://localhost:5173"
    ).replace(/\/+$/, "");
    const emailRedirectTo = `${appOrigin}/auth`;

    const result = hooks?.resendOverride
      ? await hooks.resendOverride(email, emailRedirectTo)
      : await createSupabaseAuthClient().auth.resend({
          type: "signup",
          email,
          options: { emailRedirectTo },
        });

    if (result.error) {
      const msg = result.error.message || "";
      if (result.error.status === 429 || /rate limit|too many/i.test(msg)) {
        return {
          success: false,
          statusCode: 429,
          error: "Too many verification email requests. Please wait before trying again.",
        };
      }
      logger.warn("Supabase resend verification returned non-fatal error", { reason: msg });
    }

    return {
      success: true,
      statusCode: 200,
      data: {
        message:
          "If an unverified account exists for that email address, a fresh verification email has been sent.",
      },
    };
  }
}

export const authService = new AuthService();
