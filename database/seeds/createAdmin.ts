import crypto from "crypto";
import { serverConfig } from "../../backend/src/config/env";
import { getSupabaseAdmin, sql } from "../../backend/src/config/database";

async function main() {
  const email = (process.env["ADMIN_EMAIL"] || process.argv[2] || "").trim().toLowerCase();
  const password = process.env["ADMIN_PASSWORD"] || process.argv[3] || "";
  const name = (process.env["ADMIN_NAME"] || process.argv[4] || "Institution Admin").trim();

  if (!email || !password || password.length < 8) {
    console.error(
      "Usage: ADMIN_EMAIL=... ADMIN_PASSWORD=... [ADMIN_NAME=...] npm run db:create-admin",
    );
    process.exit(1);
  }

  const supabaseAdmin = getSupabaseAdmin();
  const { data: listData, error: listError } = await supabaseAdmin.auth.admin.listUsers({
    page: 1,
    perPage: 200,
  });
  if (listError) {
    throw new Error(`Supabase Auth listUsers failed: ${listError.message}`);
  }

  const existingAuth = (listData.users as Array<{ id: string; email?: string }>).find(
    (u) => (u.email || "").toLowerCase() === email,
  );
  let authUserId = existingAuth?.id || "";

  if (authUserId) {
    const { error } = await supabaseAdmin.auth.admin.updateUserById(authUserId, {
      password,
      email_confirm: true,
      user_metadata: { name },
    });
    if (error) throw new Error(`Failed to update Supabase Auth user: ${error.message}`);
  } else {
    const { data, error } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { name },
    });
    if (error || !data.user) {
      throw new Error(`Failed to create Supabase Auth user: ${error?.message || "Unknown error"}`);
    }
    authUserId = data.user.id;
  }

  const userId = `usr_${crypto.randomUUID()}`;
  await sql`
    INSERT INTO public.users (
      id, institution_id, email, name, role, auth_user_id, email_verified_at, created_at, updated_at
    )
    VALUES (
      ${userId}, ${serverConfig.institutionId}, ${email}, ${name}, 'admin', ${authUserId}::uuid,
      NOW(), NOW(), NOW()
    )
    ON CONFLICT (email) DO UPDATE SET
      role = 'admin',
      name = EXCLUDED.name,
      auth_user_id = EXCLUDED.auth_user_id,
      email_verified_at = COALESCE(public.users.email_verified_at, NOW()),
      updated_at = NOW()
  `;

  console.log(`Admin account ready for ${email} (institution: ${serverConfig.institutionId})`);
  await sql.end();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
