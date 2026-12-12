import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serverConfig } from "../../backend/src/config/env";
import { getSupabaseAdmin, sql } from "../../backend/src/config/database";

function requireSeedEnv(name: string): string {
  const val = process.env[name]?.trim();
  if (!val) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return val;
}

async function findAuthUserIdByEmail(email: string): Promise<string | null> {
  const admin = getSupabaseAdmin();
  const target = email.trim().toLowerCase();

  for (let page = 1; page <= 10; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) {
      throw new Error(`Supabase Auth listUsers failed: ${error.message}`);
    }
    const users = (data as { users?: Array<{ id: string; email?: string }> } | null)?.users ?? [];
    const found = users.find((u) => u.email?.toLowerCase() === target);
    if (found) return found.id;
    if (users.length < 200) break;
  }

  return null;
}

async function upsertSeedAccount(params: {
  id: string;
  email: string;
  password: string;
  name: string;
  role: "teacher" | "student";
  department?: string;
  institutionId: string;
}): Promise<{ userId: string; authUserId: string }> {
  const admin = getSupabaseAdmin();
  const normalizedEmail = params.email.trim().toLowerCase();

  let authUserId = await findAuthUserIdByEmail(normalizedEmail);
  if (authUserId) {
    const { data, error } = await admin.auth.admin.updateUserById(authUserId, {
      password: params.password,
      email_confirm: true,
      user_metadata: { name: params.name },
    });
    if (error || !data.user) {
      throw new Error(
        `Failed updating Supabase Auth seed user (${normalizedEmail}): ${error?.message}`,
      );
    }
    authUserId = data.user.id;
  } else {
    const { data, error } = await admin.auth.admin.createUser({
      email: normalizedEmail,
      password: params.password,
      email_confirm: true,
      user_metadata: { name: params.name },
    });
    if (error || !data.user) {
      throw new Error(
        `Failed creating Supabase Auth seed user (${normalizedEmail}): ${error?.message}`,
      );
    }
    authUserId = data.user.id;
  }

  const existingRows = (await sql<Array<{ id: string }>>`
    SELECT id FROM public.users WHERE LOWER(email) = LOWER(${normalizedEmail}) LIMIT 1
  `) as Array<{ id: string }>;

  const userId = existingRows[0]?.id || params.id || `usr_${crypto.randomUUID()}`;

  await sql`
    INSERT INTO public.users (
      id,
      institution_id,
      email,
      name,
      role,
      department,
      auth_user_id,
      email_verified_at,
      deleted_at,
      created_at,
      updated_at
    )
    VALUES (
      ${userId},
      ${params.institutionId},
      ${normalizedEmail},
      ${params.name},
      ${params.role},
      ${params.department ?? null},
      ${authUserId}::uuid,
      NOW(),
      NULL,
      NOW(),
      NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
      institution_id = EXCLUDED.institution_id,
      email = EXCLUDED.email,
      name = EXCLUDED.name,
      role = EXCLUDED.role,
      department = EXCLUDED.department,
      auth_user_id = EXCLUDED.auth_user_id,
      email_verified_at = COALESCE(public.users.email_verified_at, NOW()),
      deleted_at = NULL,
      updated_at = NOW()
  `;

  return { userId, authUserId };
}

export async function runLocalSeed(): Promise<{
  institutionId: string;
  teacherUserId: string;
  teacherEmail: string;
  studentUserId: string;
  studentEmail: string;
  sectionId: string;
  studentProfileId: string;
}> {
  if (serverConfig.isProduction) {
    throw new Error("Local seed script cannot run in NODE_ENV=production");
  }

  const teacherEmail = requireSeedEnv("SEED_TEACHER_EMAIL").toLowerCase();
  const teacherPassword = requireSeedEnv("SEED_TEACHER_PASSWORD");
  const studentEmail = requireSeedEnv("SEED_STUDENT_EMAIL").toLowerCase();
  const studentPassword = requireSeedEnv("SEED_STUDENT_PASSWORD");
  const institutionId = serverConfig.institutionId;

  await sql`
    INSERT INTO public.institutions (id, name, code, created_at, updated_at)
    VALUES (
      ${institutionId},
      'College of Computer Science & Engineering',
      'CSE-ENG',
      NOW(),
      NOW()
    )
    ON CONFLICT (id) DO NOTHING
  `;

  const teacher = await upsertSeedAccount({
    id: "usr-seed-teacher-1",
    email: teacherEmail,
    password: teacherPassword,
    name: "Seed Faculty",
    role: "teacher",
    department: "Computer Science",
    institutionId,
  });

  const student = await upsertSeedAccount({
    id: "usr-seed-student-1",
    email: studentEmail,
    password: studentPassword,
    name: "Seed Student",
    role: "student",
    institutionId,
  });

  const sectionId = "sec-seed-cse-a";
  await sql`
    INSERT INTO public.sections (
      id,
      institution_id,
      section_name,
      course_name,
      academic_year,
      teacher_id,
      deleted_at,
      created_at,
      updated_at
    )
    VALUES (
      ${sectionId},
      ${institutionId},
      'CSE Seed Section A',
      'Computer Science & Engineering',
      '2026-2027',
      ${teacher.userId},
      NULL,
      NOW(),
      NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
      teacher_id = EXCLUDED.teacher_id,
      deleted_at = NULL,
      updated_at = NOW()
  `;

  const studentProfileId = "stud-seed-1";
  await sql`
    INSERT INTO public.students (
      id,
      institution_id,
      section_id,
      name,
      roll_number,
      email,
      user_id,
      deleted_at,
      created_at,
      updated_at
    )
    VALUES (
      ${studentProfileId},
      ${institutionId},
      ${sectionId},
      'Seed Student',
      '2026-SEED-001',
      ${studentEmail},
      ${student.userId},
      NULL,
      NOW(),
      NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
      email = EXCLUDED.email,
      user_id = EXCLUDED.user_id,
      deleted_at = NULL,
      updated_at = NOW()
  `;

  await sql`
    INSERT INTO public.marks (
      id,
      institution_id,
      section_id,
      student_id,
      internal_marks,
      lab_record_marks,
      practical_marks,
      project_marks,
      assignment_marks,
      max_total,
      updated_by,
      deleted_at,
      created_at,
      updated_at
    )
    VALUES (
      'mark-seed-1',
      ${institutionId},
      ${sectionId},
      ${studentProfileId},
      0,
      0,
      0,
      0,
      0,
      80,
      ${teacher.userId},
      NULL,
      NOW(),
      NOW()
    )
    ON CONFLICT (student_id) DO UPDATE SET
      section_id = EXCLUDED.section_id,
      deleted_at = NULL,
      updated_at = NOW()
  `;

  return {
    institutionId,
    teacherUserId: teacher.userId,
    teacherEmail,
    studentUserId: student.userId,
    studentEmail,
    sectionId,
    studentProfileId,
  };
}

const isMainModule = () => {
  if (!process.argv[1]) return false;
  try {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};

if (isMainModule()) {
  runLocalSeed()
    .then(async (result) => {
      console.log("Local seed completed:", {
        institutionId: result.institutionId,
        teacherUserId: result.teacherUserId,
        teacherEmail: result.teacherEmail,
        studentUserId: result.studentUserId,
        studentEmail: result.studentEmail,
        sectionId: result.sectionId,
        studentProfileId: result.studentProfileId,
      });
      await sql.end();
      process.exit(0);
    })
    .catch(async (err) => {
      console.error("Local seed failed:", err instanceof Error ? err.message : String(err));
      await sql.end().catch(() => {});
      process.exit(1);
    });
}
