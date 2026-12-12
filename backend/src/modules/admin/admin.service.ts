import crypto from "crypto";
import { z } from "zod";
import { getSupabaseAdmin, sql } from "../../config/database";
import { assertCan } from "@handover/shared";
import { logger } from "../../config/logger";
import type { User } from "@handover/shared";

export const provisionFacultySchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(200),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128)
    .regex(/[A-Z]/, "Password must include an uppercase letter")
    .regex(/[a-z]/, "Password must include a lowercase letter")
    .regex(/[0-9]/, "Password must include a number"),
  role: z.enum(["teacher", "admin"]).default("teacher"),
});

export interface FacultyMemberDTO {
  id: string;
  institutionId: string;
  email: string;
  name: string;
  role: "teacher" | "admin";
  emailVerifiedAt: string | null;
  createdAt: string;
}

export class AdminService {
  public static async listFaculty(adminUser: User): Promise<FacultyMemberDTO[]> {
    assertCan(adminUser, "manage:faculty", "faculty", {
      institutionId: adminUser.institutionId,
    });

    const rows = await sql<
      Array<{
        id: string;
        institution_id: string;
        email: string;
        name: string;
        role: "teacher" | "admin";
        email_verified_at: string | null;
        created_at: string;
      }>
    >`
      SELECT id, institution_id, email, name, role, email_verified_at, created_at
      FROM public.users
      WHERE institution_id = ${adminUser.institutionId}
        AND role IN ('teacher', 'admin')
        AND deleted_at IS NULL
      ORDER BY created_at DESC
      LIMIT 100
    `;

    return rows.map((r) => ({
      id: r.id,
      institutionId: r.institution_id,
      email: r.email,
      name: r.name,
      role: r.role,
      emailVerifiedAt: r.email_verified_at,
      createdAt: r.created_at,
    }));
  }

  public static async provisionFaculty(
    adminUser: User,
    rawInput: unknown,
    hooks?: {
      createUserOverride?: (params: {
        email: string;
        password: string;
        name: string;
      }) => Promise<{ id: string }>;
    },
  ): Promise<FacultyMemberDTO> {
    assertCan(adminUser, "manage:faculty", "faculty", {
      institutionId: adminUser.institutionId,
    });

    const input = provisionFacultySchema.parse(rawInput);
    const existing = await sql<Array<{ id: string }>>`
      SELECT id FROM public.users WHERE LOWER(email) = LOWER(${input.email}) LIMIT 1
    `;
    if (existing.length > 0) {
      const err = new Error("An account with this email address already exists");
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }

    let authUserId = "";
    if (hooks?.createUserOverride) {
      const created = await hooks.createUserOverride({
        email: input.email,
        password: input.password,
        name: input.name,
      });
      authUserId = created.id;
    } else {
      const admin = getSupabaseAdmin();
      const res = await admin.auth.admin.createUser({
        email: input.email,
        password: input.password,
        email_confirm: true,
        user_metadata: { name: input.name },
      });
      if (res.error || !res.data.user) {
        throw new Error(res.error?.message || "Failed to provision Supabase auth user");
      }
      authUserId = res.data.user.id;
    }

    const userId = `usr_${crypto.randomUUID()}`;
    try {
      const [inserted] = await sql<
        Array<{
          id: string;
          institution_id: string;
          email: string;
          name: string;
          role: "teacher" | "admin";
          email_verified_at: string | null;
          created_at: string;
        }>
      >`
        INSERT INTO public.users (
          id, institution_id, email, name, role, auth_user_id, email_verified_at, created_at, updated_at
        )
        VALUES (
          ${userId}, ${adminUser.institutionId}, ${input.email}, ${input.name}, ${input.role},
          ${authUserId}, NOW(), NOW(), NOW()
        )
        RETURNING id, institution_id, email, name, role, email_verified_at, created_at
      `;

      return {
        id: inserted!.id,
        institutionId: inserted!.institution_id,
        email: inserted!.email,
        name: inserted!.name,
        role: inserted!.role,
        emailVerifiedAt: inserted!.email_verified_at,
        createdAt: inserted!.created_at,
      };
    } catch (err) {
      if (!hooks?.createUserOverride && authUserId) {
        try {
          await getSupabaseAdmin().auth.admin.deleteUser(authUserId);
        } catch (cleanupErr) {
          logger.error(
            "Failed to clean up Supabase auth user after faculty provisioning failure",
            cleanupErr instanceof Error ? cleanupErr : new Error(String(cleanupErr)),
          );
        }
      }
      throw err;
    }
  }
}
