import { describe, it, expect, afterAll } from "vitest";
import crypto from "node:crypto";
import http from "node:http";
import type { User } from "@handover/shared";
import { app } from "../../src/app";
import { sql } from "../../src/config/database";
import { submissionController } from "../../src/modules/submissions/submission.controller";
import { teacherController } from "../../src/modules/academic/teacher.controller";
import { verificationController } from "../../src/modules/submissions/verification.controller";
import { VerificationQueueService } from "../../src/queues/verification.queue";
import { withAdvisoryLock } from "../../src/jobs/schedulerLock";
import type { ControllerRequest, ControllerResponse } from "../../src/modules/auth/auth.controller";

function createMockRes() {
  const state: { statusCode: number; body: unknown } = { statusCode: 200, body: null };
  const res: ControllerResponse = {
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    json(payload) {
      state.body = payload;
    },
  };
  return { res, state };
}

const seedTeacher: User = {
  id: "usr-seed-teacher-1",
  institutionId: "inst-college-1",
  email: "e.vance@university.edu",
  name: "Dr. Eleanor Vance",
  role: "teacher",
  createdAt: new Date().toISOString(),
};

describe("Milestone 2 (P1) — Live Postgres Pagination, Queue Skip, Advisory Locks & Readiness", () => {
  const createdAssignments: string[] = [];
  const createdSubmissions: string[] = [];

  afterAll(async () => {
    for (const subId of createdSubmissions) {
      await sql`DELETE FROM public.verification_results WHERE submission_id = ${subId}`.catch(
        () => {},
      );
      await sql`DELETE FROM public.verification_jobs WHERE submission_id = ${subId}`.catch(
        () => {},
      );
      await sql`DELETE FROM public.assignment_submissions WHERE id = ${subId}`.catch(() => {});
    }
    for (const asgId of createdAssignments) {
      await sql`DELETE FROM public.assignments WHERE id = ${asgId}`.catch(() => {});
    }
  });

  it("paginates GET /api/submissions, rejects limit > 100, and strips extractedTextCache from list payloads", async () => {
    const runId = crypto.randomUUID().slice(0, 8);
    const asgId = `asg-p1-pg-${runId}`;
    const subId = `sub-p1-pg-${runId}`;
    const vrId = `vr-p1-pg-${runId}`;
    createdAssignments.push(asgId);
    createdSubmissions.push(subId);

    await sql`
      INSERT INTO public.assignments (id, institution_id, section_id, title, subject, description, deadline, status, created_by)
      VALUES (${asgId}, 'inst-college-1', 'sec-seed-cse-a', 'Pagination Test', 'CS', 'Desc', '2026-12-31', 'Active', 'usr-seed-teacher-1')
    `;
    await sql`
      INSERT INTO public.assignment_submissions (
        id, institution_id, section_id, assignment_id, student_id, student_name, roll_number,
        original_filename, stored_filename, storage_path, file_mime_type, file_size, checksum_sha256
      ) VALUES (
        ${subId}, 'inst-college-1', 'sec-seed-cse-a', ${asgId}, 'stud-seed-1', 'Seed Student', '2026-CSE-001',
        'paper.txt', 'stored-paper.txt', 'C:/fake/stored-paper.txt', 'text/plain', 512, 'abc123'
      )
    `;
    await sql`
      INSERT INTO public.verification_results (
        id, submission_id, overall_status, integrity_status, format_valid,
        metadata_findings, text_similarity_findings, warnings, recommendation, confidence_score
      ) VALUES (
        ${vrId}, ${subId}, 'Verified', 'PASS', true,
        ${JSON.stringify({
          checks: [{ name: "Integrity", passed: true }],
          extractedTextCache: "HUGE_CACHED_TEXT_SENTINEL_" + "X".repeat(2000),
          forensics: {
            verdict: "CLEAN",
            riskScore: 0,
            rawArtifacts: { "Hex Dump": "SHOULD_BE_OMITTED_ON_LIST" },
          },
        })}::jsonb,
        '{}'::jsonb,
        '[]'::jsonb,
        'Verified',
        99
      )
    `;

    // Reject oversized limit (> 100)
    const badLimit = createMockRes();
    await submissionController.getSubmissions(
      { user: seedTeacher, query: { limit: "250" }, body: {} } as ControllerRequest,
      badLimit.res,
    );
    expect(badLimit.state.statusCode).toBe(400);

    // Paginated valid request strips extractedTextCache & rawArtifacts
    const okRes = createMockRes();
    await submissionController.getSubmissions(
      {
        user: seedTeacher,
        query: { assignmentId: asgId, limit: "1", offset: "0" },
        body: {},
      } as ControllerRequest,
      okRes.res,
    );
    expect(okRes.state.statusCode).toBe(200);
    const payload = okRes.state.body as {
      success: boolean;
      data: Array<Record<string, unknown>>;
      pagination: { limit: number; offset: number; total: number; hasMore: boolean };
    };
    expect(payload.data).toHaveLength(1);
    expect(payload.pagination).toEqual({ limit: 1, offset: 0, total: 1, hasMore: false });

    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain("extractedTextCache");
    expect(serialized).not.toContain("HUGE_CACHED_TEXT_SENTINEL_");
    expect(serialized).not.toContain("SHOULD_BE_OMITTED_ON_LIST");

    // Verify teacher & notification list endpoints also expose pagination and reject limit > 100
    const secRes = createMockRes();
    await teacherController.getSections(
      { user: seedTeacher, query: { limit: "10", offset: "0" }, body: {} } as ControllerRequest,
      secRes.res,
    );
    expect(secRes.state.statusCode).toBe(200);
    expect((secRes.state.body as { pagination?: unknown }).pagination).toBeDefined();

    const notifBad = createMockRes();
    await verificationController.getNotifications(
      { user: seedTeacher, query: { limit: "500" }, body: {} } as ControllerRequest,
      notifBad.res,
    );
    expect(notifBad.state.statusCode).toBe(400);
  });

  it("skips soft-deleted submissions cleanly in VerificationQueueService without retrying", async () => {
    const runId = crypto.randomUUID().slice(0, 8);
    const asgId = `asg-p1-sd-${runId}`;
    const subId = `sub-p1-sd-${runId}`;
    const jobId = `job-p1-sd-${runId}`;
    createdAssignments.push(asgId);
    createdSubmissions.push(subId);

    await sql`
      INSERT INTO public.assignments (id, institution_id, section_id, title, subject, description, deadline, status, created_by)
      VALUES (${asgId}, 'inst-college-1', 'sec-seed-cse-a', 'Soft Delete Queue Test', 'CS', 'Desc', '2026-12-31', 'Active', 'usr-seed-teacher-1')
    `;
    await sql`
      INSERT INTO public.assignment_submissions (
        id, institution_id, section_id, assignment_id, student_id, student_name, roll_number,
        original_filename, stored_filename, storage_path, file_mime_type, file_size, checksum_sha256, deleted_at
      ) VALUES (
        ${subId}, 'inst-college-1', 'sec-seed-cse-a', ${asgId}, 'stud-seed-1', 'Seed Student', '2026-CSE-001',
        'deleted.txt', 'stored-deleted.txt', 'C:/fake/deleted.txt', 'text/plain', 100, 'def456', NOW()
      )
    `;
    await sql`
      INSERT INTO public.verification_jobs (
        id, institution_id, section_id, assignment_id, submission_id, student_id, batch_id, status
      ) VALUES (
        ${jobId}, 'inst-college-1', 'sec-seed-cse-a', ${asgId}, ${subId}, 'stud-seed-1', ${`batch-${runId}`}, 'PENDING'
      )
    `;

    await VerificationQueueService.drainQueueForTests("test-soft-delete-worker");

    const [jobRow] = await sql<Array<{ status: string; error_message: string | null }>>`
      SELECT status, error_message FROM public.verification_jobs WHERE id = ${jobId}
    `;
    expect(jobRow?.status).toBe("COMPLETED");
    expect(jobRow?.error_message).toContain("Skipped: submission deleted");
  });

  it("coordinates concurrent scheduled ticks using PostgreSQL advisory locks", async () => {
    const lockKey = 91827364;
    let firstExecuted = false;
    let secondExecuted = false;
    let signalAcquired!: () => void;
    let releaseFirst!: () => void;
    const acquiredPromise = new Promise<void>((r) => {
      signalAcquired = r;
    });
    const holdPromise = new Promise<void>((r) => {
      releaseFirst = r;
    });

    const firstPromise = withAdvisoryLock(lockKey, "test-lock-1", async () => {
      firstExecuted = true;
      signalAcquired();
      await holdPromise;
    });

    await acquiredPromise;
    const secondAcquired = await withAdvisoryLock(lockKey, "test-lock-2", async () => {
      secondExecuted = true;
    });
    releaseFirst();
    const firstAcquired = await firstPromise;

    expect(firstAcquired).toBe(true);
    expect(firstExecuted).toBe(true);
    expect(secondAcquired).toBe(false);
    expect(secondExecuted).toBe(false);
  });

  it("returns 200 ready with database: ok and X-Request-Id on live GET /api/ready", async () => {
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;

    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/ready`, {
        headers: { "X-Request-Id": "ready-probe-1" },
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("x-request-id")).toBe("ready-probe-1");
      const body = (await res.json()) as {
        ready: boolean;
        status: string;
        checks: { database: string };
      };
      expect(body.ready).toBe(true);
      expect(body.status).toBe("ready");
      expect(body.checks.database).toBe("ok");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
