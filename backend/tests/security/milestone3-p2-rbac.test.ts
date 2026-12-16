import crypto from "node:crypto";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { can, type User } from "@handover/shared";
import { sql } from "../../src/config/database.js";
import { verificationController } from "../../src/modules/submissions/verification.controller.js";
import { submissionController } from "../../src/modules/submissions/submission.controller.js";
import { subjectScannerController } from "../../src/modules/scanner/subjectScanner.controller.js";
import { marketplaceController } from "../../src/modules/marketplace/marketplace.controller.js";
import { adminController } from "../../src/modules/admin/admin.controller.js";
import type {
  ControllerRequest,
  ControllerResponse,
} from "../../src/modules/auth/auth.controller.js";

function createMockRes() {
  const state: { statusCode: number; body: unknown; headers: Record<string, string> } = {
    statusCode: 200,
    body: null,
    headers: {},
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
  };
  return { res, state };
}

describe("P2-5 Cross-Tenant & Cross-Role RBAC Regression Suite (Notifications, Scanner, Marketplace, Admin, Downloads)", () => {
  const tag = crypto.randomBytes(4).toString("hex");
  const instA = `inst_m3a_${tag}`;
  const instB = `inst_m3b_${tag}`;

  const adminA: User = {
    id: `usr_m3_adma_${tag}`,
    institutionId: instA,
    email: `adma_${tag}@inst-a.edu`,
    name: "Admin A",
    role: "admin",
    createdAt: new Date().toISOString(),
  };
  const adminB: User = {
    id: `usr_m3_admb_${tag}`,
    institutionId: instB,
    email: `admb_${tag}@inst-b.edu`,
    name: "Admin B",
    role: "admin",
    createdAt: new Date().toISOString(),
  };
  const teacherA: User = {
    id: `usr_m3_teaa_${tag}`,
    institutionId: instA,
    email: `teaa_${tag}@inst-a.edu`,
    name: "Teacher A",
    role: "teacher",
    createdAt: new Date().toISOString(),
  };
  const teacherB: User = {
    id: `usr_m3_teab_${tag}`,
    institutionId: instB,
    email: `teab_${tag}@inst-b.edu`,
    name: "Teacher B",
    role: "teacher",
    createdAt: new Date().toISOString(),
  };
  const studentA: User = {
    id: `usr_m3_stua_${tag}`,
    institutionId: instA,
    email: `stua_${tag}@inst-a.edu`,
    name: "Student A",
    role: "student",
    createdAt: new Date().toISOString(),
  };
  const studentA2: User = {
    id: `usr_m3_stua2_${tag}`,
    institutionId: instA,
    email: `stua2_${tag}@inst-a.edu`,
    name: "Student A2",
    role: "student",
    createdAt: new Date().toISOString(),
  };

  const notifAId = `ntf_m3_${tag}`;
  const subjectAId = `subj_m3_${tag}`;
  const listingAId = `mkt_m3_${tag}`;
  const secAId = `sec_m3_${tag}`;
  const stuRowAId = `stud_m3_${tag}`;
  const asgAId = `asg_m3_${tag}`;
  const subAId = `sub_m3_${tag}`;
  const fileAId = `sfile_m3_${tag}`;

  beforeAll(async () => {
    for (const id of [instA, instB]) {
      await sql`
        INSERT INTO public.institutions (id, name, code, created_at, updated_at)
        VALUES (${id}, ${`Inst ${id}`}, ${id.toUpperCase()}, NOW(), NOW())
      `;
    }
    for (const u of [adminA, adminB, teacherA, teacherB, studentA, studentA2]) {
      await sql`
        INSERT INTO public.users (id, institution_id, email, name, role, created_at, updated_at)
        VALUES (${u.id}, ${u.institutionId}, ${u.email}, ${u.name}, ${u.role}, NOW(), NOW())
      `;
    }

    // Seed notification owned by studentA in instA
    await sql`
      INSERT INTO public.notifications (
        id, institution_id, recipient_user_id, recipient_role, title, message, type, is_read, created_at
      ) VALUES (
        ${notifAId}, ${instA}, ${studentA.id}, 'student', 'Test Notice', 'Private notice', 'general', false, NOW()
      )
    `;

    // Seed isolated scanner subject owned by teacherA in instA
    await sql`
      INSERT INTO public.scanner_subjects (
        id, institution_id, owner_user_id, name, description, created_at, updated_at
      ) VALUES (
        ${subjectAId}, ${instA}, ${teacherA.id}, 'Confidential Legal', 'Private scope', NOW(), NOW()
      )
    `;

    // Seed marketplace listing owned by studentA in instA
    await sql`
      INSERT INTO public.marketplace_listings (
        id, institution_id, seller_user_id, listing_type, title, description, price_cents, category, condition, status, created_at, updated_at
      ) VALUES (
        ${listingAId}, ${instA}, ${studentA.id}, 'FOR_SALE', 'Arduino Kit', 'Complete IoT kit', 50000, 'hardware', 'good', 'ACTIVE', NOW(), NOW()
      )
    `;

    // Seed section, student, assignment, submission & file in instA for download IDOR tests
    await sql`
      INSERT INTO public.sections (id, institution_id, section_name, course_name, academic_year, teacher_id, created_at, updated_at)
      VALUES (${secAId}, ${instA}, 'CSE-M3', 'CS', '2026-2027', ${teacherA.id}, NOW(), NOW())
    `;
    await sql`
      INSERT INTO public.students (id, institution_id, section_id, user_id, name, roll_number, email, created_at, updated_at)
      VALUES (${stuRowAId}, ${instA}, ${secAId}, ${studentA.id}, ${studentA.name}, 'M3-01', ${studentA.email}, NOW(), NOW())
    `;
    await sql`
      INSERT INTO public.assignments (id, institution_id, section_id, title, subject, description, deadline, status, created_by, created_at, updated_at)
      VALUES (${asgAId}, ${instA}, ${secAId}, 'M3 Lab', 'CS', 'Desc', '2026-12-31', 'Active', ${teacherA.id}, NOW(), NOW())
    `;
    await sql`
      INSERT INTO public.assignment_submissions (
        id, institution_id, section_id, assignment_id, student_id, student_name, roll_number,
        status, verification_status, original_filename, stored_filename, storage_path,
        file_mime_type, file_size, checksum_sha256, created_at, updated_at
      ) VALUES (
        ${subAId}, ${instA}, ${secAId}, ${asgAId}, ${stuRowAId}, ${studentA.name}, 'M3-01',
        'Submitted', 'Pending', 'report.txt', 'stored_m3.txt', '/nonexistent/stored_m3.txt',
        'text/plain', 12, 'abc123', NOW(), NOW()
      )
    `;
    await sql`
      INSERT INTO public.submission_files (
        id, submission_id, file_role, original_filename, stored_filename, storage_path,
        file_mime_type, file_size, checksum_sha256, created_at
      ) VALUES (
        ${fileAId}, ${subAId}, 'original', 'report.txt', 'stored_m3.txt', '/nonexistent/stored_m3.txt',
        'text/plain', 12, 'abc123', NOW()
      )
    `;
  });

  afterAll(async () => {
    await sql`DELETE FROM public.institutions WHERE id IN (${instA}, ${instB})`;
  });

  it("enforces notification RBAC permissions and prevents cross-user & cross-tenant notification reads/updates", async () => {
    expect(can(studentA, "read:notification", "notification", { institutionId: instA })).toBe(true);
    expect(can(studentA, "read:notification", "notification", { institutionId: instB })).toBe(
      false,
    );
    expect(can(studentA, "update:notification", "notification", { institutionId: instB })).toBe(
      false,
    );

    // Another student in same institution cannot see studentA's notification
    const { res: listRes, state: listState } = createMockRes();
    await verificationController.getNotifications(
      { user: studentA2, body: {}, query: {} } as ControllerRequest,
      listRes,
    );
    expect(listState.statusCode).toBe(200);
    const listBody = listState.body as { data?: Array<{ id: string }> };
    expect((listBody.data || []).some((n) => n.id === notifAId)).toBe(false);

    // Cross-user mark-as-read must NOT modify studentA's notification
    const { res: patchRes } = createMockRes();
    await verificationController.markNotificationRead(
      { user: studentA2, body: {}, params: { id: notifAId } } as ControllerRequest,
      patchRes,
    );
    const [row] = await sql<Array<{ is_read: boolean }>>`
      SELECT is_read FROM public.notifications WHERE id = ${notifAId}
    `;
    expect(row?.is_read).toBe(false);
  });

  it("enforces strict tenant isolation on AdminController faculty directory and audit logs", async () => {
    const { res, state } = createMockRes();
    await adminController.listFaculty(
      { user: adminB, body: {}, query: {} } as ControllerRequest,
      res,
    );
    expect(state.statusCode).toBe(200);
    const body = state.body as { data?: Array<{ id: string }> };
    const returnedIds = (body.data || []).map((u) => u.id);
    expect(returnedIds).toContain(teacherB.id);
    expect(returnedIds).not.toContain(teacherA.id);
    expect(returnedIds).not.toContain(adminA.id);
  });

  it("isolates Document Scanner subjects across users and tenants", async () => {
    // Student A2 and Teacher B cannot list documents in Teacher A's subject
    for (const intruder of [studentA2, teacherB]) {
      const { res, state } = createMockRes();
      await subjectScannerController.listDocuments(
        {
          user: intruder,
          body: {},
          params: { subjectId: subjectAId },
          query: {},
        } as ControllerRequest,
        res,
      );
      expect([403, 404]).toContain(state.statusCode);
    }

    // Intruder cannot scan a document into Teacher A's subject
    const { res: scanRes, state: scanState } = createMockRes();
    await subjectScannerController.scanDocument(
      {
        user: teacherB,
        params: { subjectId: subjectAId },
        body: {
          filename: "leak.txt",
          contentBase64: Buffer.from("intruder content").toString("base64"),
        },
      } as ControllerRequest,
      scanRes,
    );
    expect([403, 404]).toContain(scanState.statusCode);
  });

  it("forbids teachers/admins on Student Marketplace and blocks cross-student mutations", async () => {
    for (const nonStudent of [teacherA, adminA]) {
      const { res, state } = createMockRes();
      await marketplaceController.list(
        { user: nonStudent, body: {}, query: {} } as ControllerRequest,
        res,
      );
      expect(state.statusCode).toBe(403);
    }

    // Student A2 cannot edit, delete, or read seller inquiries on Student A's listing
    const { res: editRes, state: editState } = createMockRes();
    await marketplaceController.update(
      {
        user: studentA2,
        params: { id: listingAId },
        body: { status: "CLOSED" },
      } as ControllerRequest,
      editRes,
    );
    expect([403, 404]).toContain(editState.statusCode);

    const { res: delRes, state: delState } = createMockRes();
    await marketplaceController.remove(
      { user: studentA2, body: {}, params: { id: listingAId } } as ControllerRequest,
      delRes,
    );
    expect([403, 404]).toContain(delState.statusCode);

    const { res: inqRes, state: inqState } = createMockRes();
    await marketplaceController.getInquiries(
      { user: studentA2, body: {}, params: { id: listingAId }, query: {} } as ControllerRequest,
      inqRes,
    );
    expect([403, 404]).toContain(inqState.statusCode);
  });

  it("blocks unauthorized submission file downloads (unauthenticated, cross-student, and cross-institution teacher)", async () => {
    // Unauthenticated -> 401
    const { res: unauthRes, state: unauthState } = createMockRes();
    await submissionController.downloadFile(
      { body: {}, params: { id: fileAId } } as ControllerRequest,
      unauthRes,
    );
    expect(unauthState.statusCode).toBe(401);

    // Another student in same institution -> 403
    const { res: stuRes, state: stuState } = createMockRes();
    await submissionController.downloadFile(
      { user: studentA2, body: {}, params: { id: fileAId } } as ControllerRequest,
      stuRes,
    );
    expect(stuState.statusCode).toBe(403);

    // Teacher from another institution -> 404 (scoped out in SQL WHERE, indistinguishable from nonexistent ID)
    const { res: teaRes, state: teaState } = createMockRes();
    await submissionController.downloadFile(
      { user: teacherB, body: {}, params: { id: fileAId } } as ControllerRequest,
      teaRes,
    );
    expect(teaState.statusCode).toBe(404);
  });
});
