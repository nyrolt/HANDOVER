import { afterEach, describe, it, expect, beforeEach } from "vitest";
import { FileStorageService } from "../../src/integrations/fileStorage.service";
import { FileConverterService } from "../../src/integrations/fileConverter.service";
import { DocumentVerificationService } from "../../src/modules/submissions/documentVerification.service";
import { VerificationQueueService } from "../../src/queues/verification.queue";
import { submissionController } from "../../src/modules/submissions/submission.controller";
import type { ControllerRequest, ControllerResponse } from "../../src/modules/auth/auth.controller";
import { can } from "@handover/shared";
import type { User } from "@handover/shared";

describe("Submissions, Verification & Reconciliation Engine", () => {
  const teacherUser: User = {
    id: "usr_teacher_1",
    name: "Prof. Vance",
    email: "vance@univ.edu",
    role: "teacher",
    institutionId: "inst_1",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const studentUser: User = {
    id: "usr_student_1",
    name: "Alex Chen",
    email: "alex@univ.edu",
    role: "student",
    institutionId: "inst_1",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  describe("System A: Role-Based Access Control Boundaries", () => {
    it("allows student to submit coursework, forbids teacher from submitting", () => {
      expect(can(studentUser, "submit:assignment", "submission")).toBe(true);
      expect(can(teacherUser, "submit:assignment", "submission")).toBe(false);
    });

    it("allows teacher to verify and review submissions, forbids student", () => {
      expect(can(teacherUser, "verify:submission", "verification")).toBe(true);
      expect(can(teacherUser, "review:submission", "submission")).toBe(true);
      expect(can(studentUser, "verify:submission", "verification")).toBe(false);
      expect(can(studentUser, "review:submission", "submission")).toBe(false);
    });

    it("allows teacher to reconcile marks, forbids student", () => {
      expect(can(teacherUser, "reconcile:marks", "marks")).toBe(true);
      expect(can(studentUser, "reconcile:marks", "marks")).toBe(false);
    });
  });

  describe("System B: File Storage & Magic Bytes Inspection", () => {
    it("detects genuine PDF magic bytes", () => {
      const pdfBuffer = Buffer.from("%PDF-1.7 sample pdf content binary stream");
      const validation = FileStorageService.validateMagicBytes(pdfBuffer, "application/pdf");
      expect(validation.valid).toBe(true);
      expect(validation.detectedMime).toBe("application/pdf");
    });

    it("detects genuine PNG magic bytes", () => {
      const pngBuffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
      const validation = FileStorageService.validateMagicBytes(pngBuffer, "image/png");
      expect(validation.valid).toBe(true);
      expect(validation.detectedMime).toBe("image/png");
    });

    it("computes accurate SHA256 checksum", () => {
      const buffer = Buffer.from("Handover Academic System Assignment Submission 2026");
      const checksum1 = FileStorageService.computeChecksum(buffer);
      const checksum2 = FileStorageService.computeChecksum(buffer);
      expect(checksum1).toBe(checksum2);
      expect(checksum1.length).toBe(64);
    });
  });

  describe("System B: Smart File Format Converter", () => {
    it("converts plain text documents into valid formatted PDF", async () => {
      const text = "Computer Science 401: Distributed Systems\nAssignment 1 Report\nAlex Chen";
      const pdfBuffer = await FileConverterService.textToPdf(text, "CS401 Report");
      expect(pdfBuffer).toBeInstanceOf(Buffer);
      expect(pdfBuffer.length).toBeGreaterThan(500);
      expect(pdfBuffer.subarray(0, 4).toString()).toBe("%PDF");
    });

    it("converts files through universal convertFile orchestrator", async () => {
      const textBuffer = Buffer.from("Algorithm analysis submission by student.");
      const result = await FileConverterService.convertFile(
        textBuffer,
        "algorithm_notes.txt",
        "pdf",
      );
      try {
        expect(result.success).toBe(true);
        expect(result.convertedInfo?.fileMimeType).toBe("application/pdf");
      } finally {
        if (result.convertedInfo?.storagePath) {
          await FileStorageService.deleteFile(result.convertedInfo.storagePath).catch(() => {});
        }
      }
    });
  });

  describe("System D: Document Verification Pipeline & Similarity", () => {
    it("calculates exact Jaccard similarity between texts", () => {
      const textA = new Set([
        "operating systems architecture",
        "memory allocation techniques",
        "paging virtual memory",
      ]);
      const textB = new Set([
        "operating systems architecture",
        "memory allocation techniques",
        "cpu scheduling algorithms",
      ]);
      const sim = DocumentVerificationService.calculateJaccardSimilarity(textA, textB);
      expect(sim).toBeGreaterThan(0.3);
      expect(sim).toBeLessThan(1.0);
    });

    it("evaluates genuine file integrity and marks compliance", async () => {
      const validText =
        "Computer systems and operating system design lab report with detailed experimental methodology and performance benchmarks across multiprocessor architectures.";
      const pdfBuffer = await FileConverterService.textToPdf(validText, "Lab Report 1");
      const saved = await FileStorageService.saveBuffer(pdfBuffer, "student_lab_report.pdf");

      const evaluation = await DocumentVerificationService.evaluateSubmission(
        {
          id: "sub_test_1",
          studentId: "std_1",
          studentName: "Alex Chen",
          storagePath: saved.storagePath,
          originalFilename: saved.originalFilename,
          fileMimeType: "application/pdf",
          fileSize: saved.fileSize,
          checksumSha256: saved.checksumSha256,
          submittedAt: new Date(),
        },
        {
          title: "Lab Report 1",
          allowedFormats: ["pdf", "docx"],
        },
        [],
      );

      expect(evaluation.checks.length).toBeGreaterThanOrEqual(4);
      expect(evaluation.status).toBe("Verified");
      expect(evaluation.score).toBeGreaterThan(70);

      // Clean up test file
      await FileStorageService.deleteFile(saved.storagePath);
    });
  });

  describe("System C: Bulk Verification Queue Progress", () => {
    const createdSubmissionIds: string[] = [];
    const createdAssignmentIds: string[] = [];
    const createdFilePaths: string[] = [];

    afterEach(async () => {
      const { sql } = await import("../../src/config/database");
      for (const subId of createdSubmissionIds.splice(0)) {
        await sql`DELETE FROM public.marks_reconciliation_alerts WHERE submission_id = ${subId}`.catch(
          () => {},
        );
        await sql`DELETE FROM public.notifications WHERE related_submission_id = ${subId}`.catch(
          () => {},
        );
        await sql`DELETE FROM public.verification_results WHERE submission_id = ${subId}`.catch(
          () => {},
        );
        await sql`DELETE FROM public.verification_jobs WHERE submission_id = ${subId}`.catch(
          () => {},
        );
        await sql`DELETE FROM public.assignment_submissions WHERE id = ${subId}`.catch(() => {});
      }
      for (const asgId of createdAssignmentIds.splice(0)) {
        await sql`DELETE FROM public.assignments WHERE id = ${asgId}`.catch(() => {});
      }
      for (const fp of createdFilePaths.splice(0)) {
        await FileStorageService.deleteFile(fp).catch(() => {});
      }
    });

    it("calculates batch progress percentages correctly", async () => {
      const progress = await VerificationQueueService.getBatchProgress("non_existent_batch");
      expect(progress.percent).toBeDefined();
      expect(typeof progress.percent).toBe("number");
      expect(progress.total).toBe(0);
    });

    it("processes a verification job and persists verification_results and submission status in Postgres", async () => {
      const { sql } = await import("../../src/config/database");
      const crypto = await import("node:crypto");
      const runId = crypto.randomUUID().slice(0, 8);
      const asgId = `asg-vr-${runId}`;
      const subId = `sub-vr-${runId}`;
      const saved = await FileStorageService.saveBuffer(
        Buffer.from(
          "%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R >>\nendobj\n%%EOF",
        ),
        `vr-test-${runId}.pdf`,
        "originals",
      );

      createdFilePaths.push(saved.storagePath);
      createdAssignmentIds.push(asgId);
      createdSubmissionIds.push(subId);

      await sql`
        INSERT INTO public.assignments (id, institution_id, section_id, title, subject, description, deadline, status, created_by)
        VALUES (${asgId}, 'inst-college-1', 'sec-seed-cse-a', 'VR Test Assignment', 'CS', 'Test', '2026-12-31', 'Active', 'usr-seed-teacher-1')
      `;
      await sql`
        INSERT INTO public.assignment_submissions (
          id, institution_id, section_id, assignment_id, student_id, student_name, roll_number,
          original_filename, stored_filename, storage_path, file_mime_type, file_size, checksum_sha256
        ) VALUES (
          ${subId}, 'inst-college-1', 'sec-seed-cse-a', ${asgId}, 'stud-seed-1', 'Seed Student', '2026-CSE-001',
          ${saved.originalFilename}, ${saved.storedFilename}, ${saved.storagePath}, 'application/pdf', ${saved.fileSize}, ${saved.checksumSha256}
        )
      `;

      const { batchId, queuedCount } = await VerificationQueueService.enqueueBatch(
        [
          {
            id: subId,
            institutionId: "inst-college-1",
            sectionId: "sec-seed-cse-a",
            assignmentId: asgId,
            studentId: "stud-seed-1",
            studentName: "Seed Student",
          },
        ],
        undefined,
        { autoStart: false },
      );
      expect(queuedCount).toBe(1);

      // Re-enqueuing the same PENDING submission should be skipped by ON CONFLICT and report queuedCount = 0
      const duplicateEnqueue = await VerificationQueueService.enqueueBatch(
        [
          {
            id: subId,
            institutionId: "inst-college-1",
            sectionId: "sec-seed-cse-a",
            assignmentId: asgId,
            studentId: "stud-seed-1",
            studentName: "Seed Student",
          },
        ],
        batchId,
        { autoStart: false },
      );
      expect(duplicateEnqueue.queuedCount).toBe(0);

      const drained = await VerificationQueueService.drainQueueForTests("test-vr-worker");
      expect(drained).toBeGreaterThanOrEqual(1);

      const vrRows = await sql<
        Array<{
          submission_id: string;
          overall_status: string;
          metadata_findings: string | Record<string, unknown> | null;
          cached_text: string | null;
        }>
      >`
        SELECT
          submission_id,
          overall_status,
          metadata_findings,
          metadata_findings->>'extractedTextCache' AS cached_text
        FROM public.verification_results
        WHERE submission_id = ${subId}
      `;

      expect(vrRows.length).toBe(1);
      expect(vrRows[0]?.submission_id).toBe(subId);
      const parsedMeta =
        typeof vrRows[0]?.metadata_findings === "string"
          ? (JSON.parse(vrRows[0].metadata_findings) as Record<string, unknown>)
          : (vrRows[0]?.metadata_findings ?? {});
      expect(typeof parsedMeta["extractedTextCache"]).toBe("string");
      expect(typeof vrRows[0]?.cached_text).toBe("string");

      const [subRow] = await sql<Array<{ status: string; verification_status: string }>>`
        SELECT status, verification_status FROM public.assignment_submissions WHERE id = ${subId}
      `;
      expect(subRow?.status).not.toBe("Submitted");
      expect(subRow?.verification_status).not.toBe("Pending");
      expect(batchId).toBeTruthy();

      // Inject a peer similarity match to verify student responses strip peer PII & internal paths
      await sql`
        UPDATE public.verification_results
        SET text_similarity_findings = ${JSON.stringify({
          maxSimilarityScore: 0.88,
          matchedSubmissionId: "sub_peer_secret",
          matchedStudentName: "Peer Student Secret",
          isFlagged: true,
        })}::jsonb
        WHERE submission_id = ${subId}
      `;

      const createRes = () => {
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
      };

      const seedStudentUser: User = {
        id: "usr-seed-student-1",
        institutionId: "inst-college-1",
        email: "a.wright@student.university.edu",
        name: "Seed Student",
        role: "student",
        createdAt: new Date().toISOString(),
      };
      const seedTeacherUser: User = {
        id: "usr-seed-teacher-1",
        institutionId: "inst-college-1",
        email: "e.vance@university.edu",
        name: "Dr. Eleanor Vance",
        role: "teacher",
        createdAt: new Date().toISOString(),
      };

      // Student getSubmissions: strips PII, storage_path, metadata_findings, forensics
      const stuList = createRes();
      await submissionController.getSubmissions(
        { user: seedStudentUser, query: { assignmentId: asgId }, body: {} } as ControllerRequest,
        stuList.res,
      );
      expect(stuList.state.statusCode).toBe(200);
      const stuListRow = (stuList.state.body as { data: Array<Record<string, unknown>> }).data.find(
        (r) => r["id"] === subId,
      );
      expect(stuListRow).toBeDefined();
      expect(stuListRow?.["storage_path"]).toBeUndefined();
      expect(stuListRow?.["stored_filename"]).toBeUndefined();
      expect(stuListRow?.["metadata_findings"]).toBeUndefined();
      expect(stuListRow?.["text_similarity_findings"]).toBeUndefined();
      expect(stuListRow?.["edit_prediction"]).toBeUndefined();
      expect(stuListRow?.["forensic_analysis"]).toBeUndefined();
      expect(stuListRow?.["similarity_metrics"]).toEqual({ maxSimilarity: 0.88, flagged: true });

      // Student getSubmissionDetails: strips PII, storage_path, metadata_findings, forensics
      const stuDetail = createRes();
      await submissionController.getSubmissionDetails(
        { user: seedStudentUser, params: { id: subId }, body: {} } as ControllerRequest,
        stuDetail.res,
      );
      expect(stuDetail.state.statusCode).toBe(200);
      const stuDetailData = (stuDetail.state.body as { data: Record<string, unknown> }).data;
      expect(stuDetailData["storage_path"]).toBeUndefined();
      expect(stuDetailData["stored_filename"]).toBeUndefined();
      expect(stuDetailData["section_teacher_id"]).toBeUndefined();
      expect(stuDetailData["metadata_findings"]).toBeUndefined();
      expect(stuDetailData["edit_prediction"]).toBeUndefined();
      expect(stuDetailData["forensic_analysis"]).toBeUndefined();
      expect(stuDetailData["similarity_metrics"]).toEqual({ maxSimilarity: 0.88, flagged: true });

      // Teacher getSubmissions: never leaks storage_path or stored_filename
      const teaList = createRes();
      await submissionController.getSubmissions(
        { user: seedTeacherUser, query: { assignmentId: asgId }, body: {} } as ControllerRequest,
        teaList.res,
      );
      expect(teaList.state.statusCode).toBe(200);
      const teaListRow = (teaList.state.body as { data: Array<Record<string, unknown>> }).data.find(
        (r) => r["id"] === subId,
      );
      expect(teaListRow).toBeDefined();
      expect(teaListRow?.["storage_path"]).toBeUndefined();
      expect(teaListRow?.["stored_filename"]).toBeUndefined();

      // Teacher getSubmissionDetails: keeps full similarity match & forensics, strips internal storage fields
      const teaDetail = createRes();
      await submissionController.getSubmissionDetails(
        { user: seedTeacherUser, params: { id: subId }, body: {} } as ControllerRequest,
        teaDetail.res,
      );
      expect(teaDetail.state.statusCode).toBe(200);
      const teaDetailData = (teaDetail.state.body as { data: Record<string, unknown> }).data;
      expect(teaDetailData["storage_path"]).toBeUndefined();
      expect(teaDetailData["stored_filename"]).toBeUndefined();
      expect(teaDetailData["section_teacher_id"]).toBeUndefined();
      for (const f of (teaDetailData["files"] as Array<Record<string, unknown>>) || []) {
        expect(f["storage_path"]).toBeUndefined();
        expect(f["stored_filename"]).toBeUndefined();
      }
      expect(teaDetailData["similarity_metrics"]).toEqual({
        maxSimilarity: 0.88,
        matchedSubmissionId: "sub_peer_secret",
        matchedStudentName: "Peer Student Secret",
        flagged: true,
      });
      expect("edit_prediction" in teaDetailData).toBe(true);
      expect("forensic_analysis" in teaDetailData).toBe(true);

      // Per-submission grading: reject out-of-range gradedMarks with 400
      const invalidGradeRes = createRes();
      await submissionController.reviewSubmission(
        {
          user: seedTeacherUser,
          params: { id: subId },
          body: { status: "Approved", gradedMarks: 25 },
        } as ControllerRequest,
        invalidGradeRes.res,
      );
      expect(invalidGradeRes.state.statusCode).toBe(400);

      // Seed an ACTIVE reconciliation alert to confirm grading resolves it
      const alertId = `alert-grade-${runId}`;
      await sql`
        INSERT INTO public.marks_reconciliation_alerts (
          id, institution_id, section_id, assignment_id, student_id, submission_id, status
        ) VALUES (
          ${alertId}, 'inst-college-1', 'sec-seed-cse-a', ${asgId}, 'stud-seed-1', ${subId}, 'ACTIVE'
        )
      `;

      // Valid gradedMarks persists graded_marks, graded_at, graded_by and resolves the alert
      const validGradeRes = createRes();
      await submissionController.reviewSubmission(
        {
          user: seedTeacherUser,
          params: { id: subId },
          body: { status: "Approved", reviewNotes: "Solid submission", gradedMarks: 17.5 },
        } as ControllerRequest,
        validGradeRes.res,
      );
      expect(validGradeRes.state.statusCode).toBe(200);
      const gradedData = (validGradeRes.state.body as { data: Record<string, unknown> }).data;
      expect(gradedData["storage_path"]).toBeUndefined();
      expect(gradedData["stored_filename"]).toBeUndefined();
      expect(Number(gradedData["graded_marks"])).toBe(17.5);
      expect(gradedData["graded_at"]).toBeTruthy();
      expect(gradedData["graded_by"]).toBe(seedTeacherUser.id);

      const [resolvedAlert] = await sql<Array<{ status: string }>>`
        SELECT status FROM public.marks_reconciliation_alerts WHERE id = ${alertId}
      `;
      expect(resolvedAlert?.status).toBe("RESOLVED");

      // Explicit 0 is also accepted as a valid grade (distinct from ungraded NULL)
      const zeroGradeRes = createRes();
      await submissionController.reviewSubmission(
        {
          user: seedTeacherUser,
          params: { id: subId },
          body: { status: "Rejected", gradedMarks: 0 },
        } as ControllerRequest,
        zeroGradeRes.res,
      );
      expect(zeroGradeRes.state.statusCode).toBe(200);
      const zeroData = (zeroGradeRes.state.body as { data: Record<string, unknown> }).data;
      expect(Number(zeroData["graded_marks"])).toBe(0);
      expect(zeroData["graded_at"]).toBeTruthy();

      // Student DTO reflects persisted graded_marks / graded_at / graded_by
      const stuGradedDetail = createRes();
      await submissionController.getSubmissionDetails(
        { user: seedStudentUser, params: { id: subId }, body: {} } as ControllerRequest,
        stuGradedDetail.res,
      );
      expect(stuGradedDetail.state.statusCode).toBe(200);
      const stuGradedData = (stuGradedDetail.state.body as { data: Record<string, unknown> }).data;
      expect(Number(stuGradedData["graded_marks"])).toBe(0);
      expect(stuGradedData["graded_at"]).toBeTruthy();
      // Review without gradedMarks also omits internal storage fields
      const noteOnlyRes = createRes();
      await submissionController.reviewSubmission(
        {
          user: seedTeacherUser,
          params: { id: subId },
          body: { status: "Approved", reviewNotes: "Verified clean" },
        } as ControllerRequest,
        noteOnlyRes.res,
      );
      expect(noteOnlyRes.state.statusCode).toBe(200);
      const noteOnlyData = (noteOnlyRes.state.body as { data: Record<string, unknown> }).data;
      expect(noteOnlyData["storage_path"]).toBeUndefined();
      expect(noteOnlyData["stored_filename"]).toBeUndefined();
    }, 60000);

    it("never leaks storage_path or stored_filename in submitAssignment responses", async () => {
      const { sql } = await import("../../src/config/database");
      const crypto = await import("node:crypto");
      const runId = crypto.randomUUID().slice(0, 8);
      const asgId = `asg-leak-${runId}`;
      createdAssignmentIds.push(asgId);

      await sql`
        INSERT INTO public.assignments (id, institution_id, section_id, title, subject, description, deadline, status, created_by)
        VALUES (${asgId}, 'inst-college-1', 'sec-seed-cse-a', 'Leak Regression Assignment', 'CS', 'Test', '2026-12-31', 'Active', 'usr-seed-teacher-1')
      `;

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

      const seedStudentUser: User = {
        id: "usr-seed-student-1",
        institutionId: "inst-college-1",
        email: "a.wright@student.university.edu",
        name: "Seed Student",
        role: "student",
        createdAt: new Date().toISOString(),
      };

      const sampleTxtB64 = Buffer.from(
        "Student submission content for storage path leak regression test.",
      ).toString("base64");
      await submissionController.submitAssignment(
        {
          user: seedStudentUser,
          body: {
            assignmentId: asgId,
            filename: `leak-check-${runId}.txt`,
            fileBase64: sampleTxtB64,
            autoConvertDocx: false,
          },
        } as ControllerRequest,
        res,
      );
      expect(state.statusCode).toBe(201);
      const submitPayload = state.body as {
        data: {
          submission: Record<string, unknown>;
          convertedFile: Record<string, unknown> | null;
        };
      };
      const newSubId = String(submitPayload.data.submission["id"]);
      createdSubmissionIds.push(newSubId);
      const savedPaths = await sql<Array<{ storage_path: string }>>`
        SELECT storage_path FROM public.submission_files WHERE submission_id = ${newSubId}
      `;
      for (const row of savedPaths) {
        if (row.storage_path) createdFilePaths.push(row.storage_path);
      }

      const serializedSubmit = JSON.stringify(submitPayload);
      expect(serializedSubmit).not.toContain("storage_path");
      expect(serializedSubmit).not.toContain("storagePath");
      expect(serializedSubmit).not.toContain("stored_filename");
      expect(serializedSubmit).not.toContain("storedFilename");

      // Wait for the background verification worker triggered by submitAssignment to finish cleanly
      const waitDeadline = Date.now() + 12000;
      while (Date.now() < waitDeadline) {
        const jobRows = await sql<Array<{ status: string }>>`
          SELECT status FROM public.verification_jobs WHERE submission_id = ${newSubId} LIMIT 1
        `;
        if (!jobRows[0] || jobRows[0].status === "COMPLETED" || jobRows[0].status === "FAILED") {
          break;
        }
        await new Promise((r) => setTimeout(r, 200));
      }
      await VerificationQueueService.drainQueueForTests("test-vr-worker-cleanup");
    }, 20000);
  });
});
