import { logger } from "../../config/logger";
import crypto from "node:crypto";
import path from "node:path";
import { db } from "../academic/db";
import type { User } from "@handover/shared";
import {
  AuthorizationError,
  assertCan,
  ConvertFileStandaloneSchema,
  PreflightScanSchema,
  ReviewSubmissionSchema,
  SectionIdSchema,
  StudentIdSchema,
  SubmissionFileIdSchema,
  SubmissionIdSchema,
  SubmissionsQuerySchema,
  SubmitAssignmentSchema,
} from "@handover/shared";
import { handleControllerError } from "../../middleware/error.middleware";
import { sql } from "../../config/database";
import { DocumentVerificationService } from "./documentVerification.service";
import { FileConverterService } from "../../integrations/fileConverter.service";
import { FileStorageService } from "../../integrations/fileStorage.service";
import { NotificationService } from "./notification.service";
import {
  PythonForensicsResult,
  PythonForensicsService,
} from "../../integrations/pythonForensics.service";
import { VerificationQueueService } from "../../queues/verification.queue";
import { ControllerRequest, ControllerResponse } from "../auth/auth.controller";

interface SubmissionRow {
  id: string;
  institution_id: string;
  section_id: string;
  assignment_id: string;
  student_id: string;
  student_name: string;
  roll_number: string;
  status: string;
  verification_status: string;
  teacher_review_status: string;
  teacher_review_notes: string | null;
  reviewed_by: string | null;
  reviewed_at: string | Date | null;
  graded_marks?: number | string | null;
  graded_at?: string | Date | null;
  graded_by?: string | null;
  submission_version: number;
  is_latest: boolean;
  converted_from_format: string | null;
  original_filename: string;
  stored_filename?: string;
  storage_path?: string;
  file_mime_type: string;
  file_size: number;
  checksum_sha256: string;
  created_at: string | Date;
  updated_at: string | Date;
  deleted_at?: string | Date | null;
  section_teacher_id?: string;
}

export class SubmissionController {
  /**
   * Submit an assignment (active student in matching assignment section & institution only)
   */
  async submitAssignment(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user || !user.institutionId) {
        return res.status(401).json({ success: false, error: "Authentication required" });
      }

      assertCan(user, "submit:assignment", "submission", { institutionId: user.institutionId });

      const parsedBody = SubmitAssignmentSchema.safeParse(req.body || {});
      if (!parsedBody.success) {
        return res.status(400).json({
          success: false,
          error:
            parsedBody.error.issues[0]?.message ||
            "Missing required parameters: assignmentId, filename, and fileBase64 are required.",
        });
      }
      const body = parsedBody.data;

      const student = await db.getActiveStudentForUser(user);
      if (!student) {
        return res.status(403).json({
          success: false,
          error: "Only actively enrolled students can submit coursework",
        });
      }

      const assignment = await db.getAssignmentById(body.assignmentId, user.institutionId);
      if (!assignment) {
        return res.status(404).json({ success: false, error: "Assignment not found" });
      }

      if (assignment.sectionId !== student.sectionId) {
        return res.status(403).json({
          success: false,
          error: "Forbidden: You are not enrolled in the section for this coursework assignment.",
        });
      }

      if (assignment.status !== "Active") {
        return res.status(400).json({
          success: false,
          error: "This assignment is closed and no longer accepts submissions.",
        });
      }

      const institutionId = user.institutionId;
      const sectionId = student.sectionId;

      const base64Data = body.fileBase64.replace(/^data:.*?;base64,/, "");
      const buffer = Buffer.from(base64Data, "base64");

      if (buffer.length === 0) {
        return res.status(400).json({ success: false, error: "File buffer is empty or corrupt." });
      }

      const maxLimit = 25 * 1024 * 1024;
      if (buffer.length > maxLimit) {
        return res.status(400).json({ success: false, error: "File exceeds 25 MB size limit." });
      }

      const ext = path.extname(body.filename).replace(".", "").toLowerCase();
      const allowedExtensions = ["pdf", "docx", "doc", "txt", "png", "jpg", "jpeg"];
      if (!allowedExtensions.includes(ext)) {
        return res.status(400).json({
          success: false,
          error: "Unsupported file extension. Allowed: pdf, docx, doc, txt, png, jpg, jpeg.",
        });
      }

      const magic = FileStorageService.validateMagicBytes(buffer);
      if (!magic.valid) {
        return res.status(400).json({
          success: false,
          error: magic.message || "Invalid or disallowed file content.",
        });
      }

      const originalSaved = await FileStorageService.saveBuffer(buffer, body.filename, "originals");
      const submissionId = `sub_${crypto.randomUUID()}`;
      const originalFileId = `file_${crypto.randomUUID()}`;

      let convertedInfo = null;
      if (body.autoConvertDocx && (ext === "docx" || ext === "doc" || ext === "txt")) {
        const conv = await FileConverterService.convertFile(
          buffer,
          originalSaved.originalFilename,
          "pdf",
        );
        if (conv.success && conv.convertedInfo) {
          convertedInfo = conv.convertedInfo;
        }
      }

      let insertedSubmission;
      try {
        insertedSubmission = await sql.begin(async (tx) => {
          const q = tx as unknown as typeof sql;

          const prevSubs = (await q<Array<{ submission_version: number }>>`
          SELECT submission_version
          FROM public.assignment_submissions
          WHERE assignment_id = ${assignment.id}
            AND student_id = ${student.id}
            AND deleted_at IS NULL
          ORDER BY submission_version DESC
          LIMIT 1
        `) as Array<{ submission_version: number }>;

          let version = 1;
          if (prevSubs[0]) {
            version = Number(prevSubs[0].submission_version) + 1;
            await q`
            UPDATE public.assignment_submissions
            SET is_latest = false, updated_at = NOW()
            WHERE assignment_id = ${assignment.id}
              AND student_id = ${student.id}
              AND is_latest = true
          `;
          }

          const subRows = (await q<SubmissionRow[]>`
          INSERT INTO public.assignment_submissions (
            id, institution_id, section_id, assignment_id, student_id, student_name, roll_number,
            status, verification_status, teacher_review_status, submission_version, is_latest,
            converted_from_format, original_filename, stored_filename, storage_path,
            file_mime_type, file_size, checksum_sha256, created_at, updated_at
          )
          VALUES (
            ${submissionId}, ${institutionId}, ${sectionId}, ${assignment.id}, ${student.id},
            ${student.name}, ${student.rollNumber}, 'Submitted', 'Pending', 'Pending',
            ${version}, true, ${convertedInfo ? (ext ?? null) : null},
            ${originalSaved.originalFilename}, ${originalSaved.storedFilename},
            ${originalSaved.storagePath}, ${originalSaved.fileMimeType},
            ${originalSaved.fileSize}, ${originalSaved.checksumSha256}, NOW(), NOW()
          )
          RETURNING
            id, institution_id, section_id, assignment_id, student_id, student_name, roll_number,
            status, verification_status, teacher_review_status, teacher_review_notes,
            reviewed_by, reviewed_at, graded_marks, graded_at, graded_by,
            submission_version, is_latest, converted_from_format, original_filename,
            file_mime_type, file_size, checksum_sha256, created_at, updated_at
        `) as SubmissionRow[];

          await q`
          INSERT INTO public.submission_files (
            id, submission_id, file_role, original_filename, stored_filename,
            storage_path, file_mime_type, file_size, checksum_sha256, created_at
          )
          VALUES (
            ${originalFileId}, ${submissionId}, 'original', ${originalSaved.originalFilename},
            ${originalSaved.storedFilename}, ${originalSaved.storagePath},
            ${originalSaved.fileMimeType}, ${originalSaved.fileSize},
            ${originalSaved.checksumSha256}, NOW()
          )
        `;

          if (convertedInfo) {
            const convFileId = `file_${crypto.randomUUID()}`;
            await q`
            INSERT INTO public.submission_files (
              id, submission_id, file_role, original_filename, stored_filename,
              storage_path, file_mime_type, file_size, checksum_sha256, created_at
            )
            VALUES (
              ${convFileId}, ${submissionId}, 'converted', ${convertedInfo.originalFilename},
              ${convertedInfo.storedFilename}, ${convertedInfo.storagePath},
              ${convertedInfo.fileMimeType}, ${convertedInfo.fileSize},
              ${convertedInfo.checksumSha256}, NOW()
            )
          `;
          }

          return subRows[0]!;
        });
      } catch (dbErr: unknown) {
        await FileStorageService.deleteFile(originalSaved.storagePath).catch(() => {});
        if (convertedInfo?.storagePath) {
          await FileStorageService.deleteFile(convertedInfo.storagePath).catch(() => {});
        }
        if ((dbErr as { code?: string })?.code === "23505") {
          return res.status(409).json({
            success: false,
            error: "Concurrent submission conflict detected; please retry.",
          });
        }
        throw dbErr;
      }

      await VerificationQueueService.enqueueBatch([
        {
          id: insertedSubmission.id,
          institutionId,
          sectionId,
          assignmentId: assignment.id,
          studentId: student.id,
          studentName: student.name,
        },
      ]);

      const secRow = await sql<Array<{ teacher_id: string }>>`
        SELECT teacher_id FROM public.sections WHERE id = ${sectionId} LIMIT 1
      `;
      if (secRow[0]?.teacher_id) {
        await NotificationService.createNotification({
          institutionId,
          userId: secRow[0].teacher_id,
          role: "teacher",
          title: "New Assignment Submitted",
          message: `${student.name} (${student.rollNumber}) submitted assignment: "${assignment.title}"`,
          type: "submission_received",
          relatedAssignmentId: assignment.id,
          relatedSubmissionId: submissionId,
        }).catch(() => {});
      }

      const safeConvertedFile = convertedInfo
        ? {
            originalFilename: convertedInfo.originalFilename,
            fileMimeType: convertedInfo.fileMimeType,
            fileSize: convertedInfo.fileSize,
            checksumSha256: convertedInfo.checksumSha256,
          }
        : null;

      return res.status(201).json({
        success: true,
        data: {
          message: "Assignment submitted successfully and queued for verification.",
          submission: insertedSubmission,
          convertedFile: safeConvertedFile,
        },
      });
    } catch (err: unknown) {
      return handleControllerError(err, res);
    }
  }

  /**
   * List submissions strictly scoped by institution & ownership (paginated, compact payload)
   */
  async getSubmissions(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user || !user.institutionId) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }

      const rawQuery = (req.query || {}) as Record<string, unknown>;
      const parsedQuery = SubmissionsQuerySchema.safeParse(rawQuery);
      if (!parsedQuery.success) {
        return res.status(400).json({
          success: false,
          error: parsedQuery.error.issues[0]?.message || "Invalid submission query parameters",
        });
      }
      const { limit, offset, assignmentId, sectionId, status } = parsedQuery.data;
      if (sectionId) {
        const parsedSectionId = SectionIdSchema.safeParse(sectionId);
        if (!parsedSectionId.success) {
          return res.status(400).json({
            success: false,
            error: parsedSectionId.error.issues[0]?.message || "Invalid section ID format",
          });
        }
      }
      const rawStudentId = rawQuery["studentId"];
      let requestedStudentId: string | undefined;
      if (rawStudentId !== undefined && rawStudentId !== "") {
        const parsedStudentId = StudentIdSchema.safeParse(rawStudentId);
        if (!parsedStudentId.success) {
          return res.status(400).json({
            success: false,
            error: parsedStudentId.error.issues[0]?.message || "Invalid student ID format",
          });
        }
        requestedStudentId = parsedStudentId.data;
      }

      let studentIdFilter = requestedStudentId;
      if (user.role === "student") {
        const student = await db.getActiveStudentForUser(user);
        if (!student) {
          return res.status(403).json({ success: false, error: "Active student profile required" });
        }
        assertCan(user, "read:submission", "submission", {
          institutionId: user.institutionId,
          studentId: student.id,
        });
        studentIdFilter = student.id;
      } else {
        assertCan(user, "read:submission", "submission", { institutionId: user.institutionId });
        if (sectionId) {
          await db.assertSectionAccess(sectionId, user);
        }
      }

      const teacherFilter = user.role === "teacher" ? sql`AND sec.teacher_id = ${user.id}` : sql``;

      const rows = await sql`
        SELECT
          COUNT(*) OVER()::int AS total_count,
          s.id,
          s.institution_id,
          s.section_id,
          s.assignment_id,
          s.student_id,
          s.student_name,
          s.roll_number,
          s.status,
          s.verification_status,
          s.teacher_review_status,
          s.teacher_review_notes,
          s.reviewed_by,
          s.reviewed_at,
          s.graded_marks,
          s.graded_at,
          s.graded_by,
          s.submission_version,
          s.is_latest,
          s.converted_from_format,
          s.original_filename,
          s.file_mime_type,
          s.file_size,
          s.checksum_sha256,
          s.created_at,
          s.updated_at,
          r.id AS result_id,
          r.overall_status AS verified_status,
          r.confidence_score AS verification_score,
          r.metadata_findings,
          r.text_similarity_findings,
          r.warnings,
          r.recommendation AS verification_summary
        FROM public.assignment_submissions s
        JOIN public.sections sec ON sec.id = s.section_id
        LEFT JOIN LATERAL (
          SELECT
            vr.id,
            vr.overall_status,
            vr.confidence_score,
            CASE
              WHEN vr.metadata_findings IS NOT NULL AND jsonb_typeof(vr.metadata_findings) = 'object'
              THEN vr.metadata_findings - 'extractedTextCache'
              ELSE vr.metadata_findings
            END AS metadata_findings,
            vr.text_similarity_findings,
            vr.warnings,
            vr.recommendation
          FROM public.verification_results vr
          WHERE vr.submission_id = s.id
          ORDER BY vr.created_at DESC
          LIMIT 1
        ) r ON true
        WHERE s.institution_id = ${user.institutionId}
          AND s.deleted_at IS NULL
          AND sec.deleted_at IS NULL
          ${teacherFilter}
          AND (${assignmentId || null}::text IS NULL OR s.assignment_id = ${assignmentId || null})
          AND (${sectionId || null}::text IS NULL OR s.section_id = ${sectionId || null})
          AND (${studentIdFilter || null}::text IS NULL OR s.student_id = ${studentIdFilter || null})
          AND (${status || null}::text IS NULL OR s.status = ${status || null})
        ORDER BY s.created_at DESC
        LIMIT ${limit}
        OFFSET ${offset}
      `;

      const total = rows[0] ? Number((rows[0] as Record<string, unknown>)["total_count"] || 0) : 0;

      const mapped = rows.map((row) => {
        const meta =
          typeof row.metadata_findings === "string"
            ? (JSON.parse(row.metadata_findings) as Record<string, unknown>)
            : ((row.metadata_findings || {}) as Record<string, unknown>);
        const sim =
          typeof row.text_similarity_findings === "string"
            ? (JSON.parse(row.text_similarity_findings) as Record<string, unknown>)
            : ((row.text_similarity_findings || {}) as Record<string, unknown>);
        const isFaculty = user.role === "teacher" || user.role === "admin";
        const verificationChecks = Array.isArray(meta["checks"]) ? meta["checks"] : undefined;

        if (!isFaculty) {
          return {
            id: row.id,
            institution_id: row.institution_id,
            section_id: row.section_id,
            assignment_id: row.assignment_id,
            student_id: row.student_id,
            student_name: row.student_name,
            roll_number: row.roll_number,
            status: row.status,
            verification_status: row.verification_status,
            teacher_review_status: row.teacher_review_status,
            teacher_review_notes: row.teacher_review_notes,
            reviewed_by: row.reviewed_by,
            reviewed_at: row.reviewed_at,
            graded_marks: row.graded_marks ?? null,
            graded_at: row.graded_at ?? null,
            graded_by: row.graded_by ?? null,
            submission_version: row.submission_version,
            is_latest: row.is_latest,
            converted_from_format: row.converted_from_format,
            original_filename: row.original_filename,
            file_mime_type: row.file_mime_type,
            file_size: row.file_size,
            checksum_sha256: row.checksum_sha256,
            created_at: row.created_at,
            updated_at: row.updated_at,
            result_id: row.result_id,
            verified_status: row.verified_status,
            verification_score: row.verification_score,
            warnings: row.warnings,
            verification_summary: row.verification_summary,
            verification_checks: verificationChecks,
            similarity_metrics:
              sim["maxSimilarityScore"] !== undefined
                ? {
                    maxSimilarity: Number(sim["maxSimilarityScore"] || 0),
                    flagged: Boolean(sim["isFlagged"]),
                  }
                : undefined,
          };
        }

        const rawForensics = meta["forensics"] as Record<string, unknown> | undefined;
        let compactForensics: Record<string, unknown> | undefined;
        if (rawForensics && typeof rawForensics === "object") {
          const { rawArtifacts: _omittedArtifacts, ...summaryForensics } = rawForensics;
          compactForensics = summaryForensics;
        }

        const {
          total_count: _omittedTotal,
          storage_path: _omittedStoragePath,
          stored_filename: _omittedStoredFilename,
          deleted_at: _omittedDeletedAt,
          metadata_findings: _omittedMetaFindings,
          text_similarity_findings: _omittedSimFindings,
          ...facultyRow
        } = row as Record<string, unknown>;
        return {
          ...facultyRow,
          verification_checks: verificationChecks,
          similarity_metrics:
            sim["maxSimilarityScore"] !== undefined
              ? {
                  maxSimilarity: Number(sim["maxSimilarityScore"] || 0),
                  matchedSubmissionId: sim["matchedSubmissionId"],
                  matchedStudentName: sim["matchedStudentName"],
                  flagged: Boolean(sim["isFlagged"]),
                }
              : undefined,
          edit_prediction: meta["editPrediction"] || undefined,
          forensic_analysis: compactForensics,
        };
      });

      return res.status(200).json({
        success: true,
        data: mapped,
        pagination: {
          limit,
          offset,
          total,
          hasMore: offset + mapped.length < total,
        },
      });
    } catch (err: unknown) {
      return handleControllerError(err, res);
    }
  }

  private async loadAuthorizedSubmission(submissionId: string, user: User): Promise<SubmissionRow> {
    if (!user.institutionId) {
      throw new AuthorizationError("Institution scope missing", "FORBIDDEN");
    }

    const rows = (await sql<SubmissionRow[]>`
      SELECT
        s.*,
        sec.teacher_id AS section_teacher_id
      FROM public.assignment_submissions s
      JOIN public.sections sec ON sec.id = s.section_id
      WHERE s.id = ${submissionId}
        AND s.institution_id = ${user.institutionId}
        AND sec.institution_id = ${user.institutionId}
        AND s.deleted_at IS NULL
        AND sec.deleted_at IS NULL
      LIMIT 1
    `) as SubmissionRow[];

    const submission = rows[0];
    if (!submission) {
      throw new AuthorizationError("Submission not found", "NOT_FOUND");
    }

    if (submission.institution_id !== user.institutionId) {
      throw new AuthorizationError("Access denied across institutions", "FORBIDDEN");
    }

    if (user.role === "student") {
      const student = await db.getActiveStudentForUser(user);
      if (!student || student.id !== submission.student_id) {
        throw new AuthorizationError("Access denied", "FORBIDDEN");
      }
    } else if (user.role === "teacher") {
      if (submission.section_teacher_id !== user.id) {
        throw new AuthorizationError("Access denied: you do not own this section", "FORBIDDEN");
      }
    } else if (user.role !== "admin") {
      throw new AuthorizationError("Forbidden", "FORBIDDEN");
    }

    return submission;
  }

  /**
   * Get single submission details with verification results and file attachments
   */
  async getSubmissionDetails(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user || !user.institutionId) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }

      const parsedId = SubmissionIdSchema.safeParse(req.params?.["id"]);
      if (!parsedId.success) {
        return res.status(400).json({
          success: false,
          error: parsedId.error.issues[0]?.message || "Invalid submission ID format",
        });
      }
      const id = parsedId.data;

      const submission = await this.loadAuthorizedSubmission(id, user);

      const [files, latestResults] = await Promise.all([
        sql`
          SELECT id, submission_id, file_role, original_filename, file_mime_type, file_size, checksum_sha256, created_at
          FROM public.submission_files
          WHERE submission_id = ${id}
          ORDER BY created_at ASC
        `,
        sql`
          SELECT id, overall_status, confidence_score, metadata_findings, text_similarity_findings, warnings, recommendation, created_at
          FROM public.verification_results
          WHERE submission_id = ${id}
          ORDER BY created_at DESC
          LIMIT 1
        `,
      ]);

      const latest = latestResults[0];
      const meta =
        latest?.metadata_findings && typeof latest.metadata_findings === "string"
          ? (JSON.parse(latest.metadata_findings) as Record<string, unknown>)
          : ((latest?.metadata_findings || {}) as Record<string, unknown>);
      const sim =
        latest?.text_similarity_findings && typeof latest.text_similarity_findings === "string"
          ? (JSON.parse(latest.text_similarity_findings) as Record<string, unknown>)
          : ((latest?.text_similarity_findings || {}) as Record<string, unknown>);
      const isFaculty = user.role === "teacher" || user.role === "admin";
      const safeFiles = files.map((f) => {
        const fileRec = f as Record<string, unknown>;
        const {
          storage_path: _omittedFilePath,
          stored_filename: _omittedStoredFilename,
          ...restFile
        } = fileRec;
        return restFile;
      });

      if (!isFaculty) {
        return res.status(200).json({
          success: true,
          data: {
            id: submission.id,
            institution_id: submission.institution_id,
            section_id: submission.section_id,
            assignment_id: submission.assignment_id,
            student_id: submission.student_id,
            student_name: submission.student_name,
            roll_number: submission.roll_number,
            status: submission.status,
            verification_status: submission.verification_status,
            teacher_review_status: submission.teacher_review_status,
            teacher_review_notes: submission.teacher_review_notes,
            reviewed_by: submission.reviewed_by,
            reviewed_at: submission.reviewed_at,
            graded_marks: submission.graded_marks ?? null,
            graded_at: submission.graded_at ?? null,
            graded_by: submission.graded_by ?? null,
            submission_version: submission.submission_version,
            is_latest: submission.is_latest,
            converted_from_format: submission.converted_from_format,
            original_filename: submission.original_filename,
            file_mime_type: submission.file_mime_type,
            file_size: submission.file_size,
            checksum_sha256: submission.checksum_sha256,
            created_at: submission.created_at,
            updated_at: submission.updated_at,
            files: safeFiles,
            result_id: latest?.id,
            result_status: latest?.overall_status,
            verification_score:
              latest?.confidence_score !== undefined ? Number(latest.confidence_score) : undefined,
            verification_summary: latest?.recommendation,
            verification_checks: Array.isArray(meta["checks"]) ? meta["checks"] : [],
            similarity_metrics:
              sim["maxSimilarityScore"] !== undefined
                ? {
                    maxSimilarity: Number(sim["maxSimilarityScore"] || 0),
                    flagged: Boolean(sim["isFlagged"]),
                  }
                : undefined,
          },
        });
      }

      const {
        storage_path: _omittedSubPath,
        stored_filename: _omittedSubStoredName,
        deleted_at: _omittedSubDeletedAt,
        section_teacher_id: _omittedSectionTeacherId,
        ...facultySubmission
      } = submission as unknown as Record<string, unknown>;
      return res.status(200).json({
        success: true,
        data: {
          ...facultySubmission,
          files: safeFiles,
          result_id: latest?.id,
          result_status: latest?.overall_status,
          verification_score:
            latest?.confidence_score !== undefined ? Number(latest.confidence_score) : undefined,
          verification_summary: latest?.recommendation,
          verification_checks: Array.isArray(meta["checks"]) ? meta["checks"] : [],
          similarity_metrics:
            sim["maxSimilarityScore"] !== undefined
              ? {
                  maxSimilarity: Number(sim["maxSimilarityScore"] || 0),
                  matchedSubmissionId: sim["matchedSubmissionId"],
                  matchedStudentName: sim["matchedStudentName"],
                  flagged: Boolean(sim["isFlagged"]),
                }
              : undefined,
          edit_prediction: meta["editPrediction"] || null,
          forensic_analysis: meta["forensics"] || null,
        },
      });
    } catch (err: unknown) {
      if (err instanceof AuthorizationError) {
        return res.status(err.status).json({ success: false, error: err.message });
      }
      logger.error("Controller error", err instanceof Error ? err : new Error(String(err)));
      return res.status(500).json({ success: false, error: "Internal server error" });
    }
  }

  /**
   * Download a submitted file safely with strict IDOR, ownership & institution verification
   */
  async downloadFile(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user || !user.institutionId) {
        return res.status(401).json({ success: false, error: "Authentication required" });
      }

      const parsedId = SubmissionFileIdSchema.safeParse(req.params?.["id"]);
      if (!parsedId.success) {
        return res.status(400).json({
          success: false,
          error: parsedId.error.issues[0]?.message || "Invalid submission file ID format",
        });
      }
      const id = parsedId.data;
      const rows = await sql`
        SELECT
          f.*,
          s.institution_id,
          s.section_id,
          s.student_id,
          sec.teacher_id AS section_teacher_id
        FROM public.submission_files f
        JOIN public.assignment_submissions s ON s.id = f.submission_id
        JOIN public.sections sec ON sec.id = s.section_id
        WHERE f.id = ${id}
          AND s.institution_id = ${user.institutionId}
          AND sec.institution_id = ${user.institutionId}
          AND s.deleted_at IS NULL
          AND sec.deleted_at IS NULL
        LIMIT 1
      `;
      const fileRecord = rows[0];
      if (!fileRecord) {
        return res.status(404).json({ success: false, error: "File not found" });
      }

      if (fileRecord.institution_id !== user.institutionId) {
        return res.status(403).json({
          success: false,
          error: "Access denied: submission belongs to another institution",
        });
      }

      if (user.role === "student") {
        const student = await db.getActiveStudentForUser(user);
        if (!student || student.id !== fileRecord.student_id) {
          return res.status(403).json({
            success: false,
            error: "Access denied: you are not authorized to download this student's file",
          });
        }
      } else if (user.role === "teacher") {
        if (fileRecord.section_teacher_id !== user.id) {
          return res.status(403).json({
            success: false,
            error: "Access denied: you do not own this section",
          });
        }
      } else if (user.role !== "admin") {
        return res.status(403).json({ success: false, error: "Forbidden" });
      }

      let buffer: Buffer;
      try {
        buffer = await FileStorageService.readFile(String(fileRecord.storage_path || ""));
      } catch (readErr: unknown) {
        const msg = readErr instanceof Error ? readErr.message : "";
        if (msg.toLowerCase().includes("traversal") || msg.toLowerCase().includes("invalid")) {
          return res.status(403).json({ success: false, error: "Invalid storage path" });
        }
        return res
          .status(404)
          .json({ success: false, error: "File removed or missing in storage" });
      }

      const streamRes = res as unknown as {
        setHeader: (name: string, value: string) => void;
        status: (code: number) => { send: (chunk: Buffer) => void };
      };
      const SAFE_DOWNLOAD_MIMES = new Set([
        "application/pdf",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/msword",
        "text/plain",
        "image/png",
        "image/jpeg",
      ]);
      const rawMime = String(fileRecord.file_mime_type || "").toLowerCase();
      const safeContentType = SAFE_DOWNLOAD_MIMES.has(rawMime)
        ? rawMime
        : "application/octet-stream";
      const safeDownloadName =
        path
          .basename(String(fileRecord.original_filename || "download"))
          .replace(/[\r\n"\\]/g, "_") || "download";
      streamRes.setHeader("X-Content-Type-Options", "nosniff");
      streamRes.setHeader("Cache-Control", "private, no-store");
      streamRes.setHeader("Content-Type", safeContentType);
      streamRes.setHeader("Content-Disposition", `attachment; filename="${safeDownloadName}"`);
      return streamRes.status(200).send(buffer);
    } catch (err: unknown) {
      logger.error("Controller error", err instanceof Error ? err : new Error(String(err)));
      return res.status(500).json({ success: false, error: "Internal server error" });
    }
  }

  /**
   * Standalone File Converter (DOCX -> PDF, Image -> PDF, TXT -> PDF)
   */
  async convertFileStandalone(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user || !user.institutionId) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }
      assertCan(user, "convert:file", "submission", { institutionId: user.institutionId });

      const parsedConvert = ConvertFileStandaloneSchema.safeParse(req.body || {});
      if (!parsedConvert.success) {
        return res.status(400).json({
          success: false,
          error: parsedConvert.error.issues[0]?.message || "Filename and fileBase64 required.",
        });
      }
      const { filename, fileBase64, targetFormat } = parsedConvert.data;

      const base64Data = fileBase64.replace(/^data:.*?;base64,/, "");
      const buffer = Buffer.from(base64Data, "base64");

      if (buffer.length === 0 || buffer.length > 25 * 1024 * 1024) {
        return res
          .status(400)
          .json({ success: false, error: "File must be between 1 byte and 25 MB." });
      }

      // Always validate magic bytes (including .txt to block disguised HTML/SVG/scripts)
      const magic = FileStorageService.validateMagicBytes(buffer);
      if (!magic.valid) {
        return res.status(400).json({
          success: false,
          error: magic.message || "Invalid or unsupported file signature.",
        });
      }

      const result = await FileConverterService.convertBuffer(
        buffer,
        path.basename(filename),
        targetFormat || "pdf",
      );

      if (!result.success || !result.convertedBuffer || !result.convertedFilename) {
        return res.status(400).json({ success: false, error: result.error || "Conversion failed" });
      }

      const mimeType = result.fileMimeType || "application/pdf";
      const convertedBase64 = `data:${mimeType};base64,${result.convertedBuffer.toString("base64")}`;

      return res.status(200).json({
        success: true,
        data: {
          originalFilename: path.basename(filename),
          convertedFilename: result.convertedFilename,
          fileMimeType: mimeType,
          fileSize: result.fileSize ?? result.convertedBuffer.length,
          convertedBase64,
          extractedText: result.extractedText || "",
        },
      });
    } catch (err: unknown) {
      logger.error("Controller error", err instanceof Error ? err : new Error(String(err)));
      return res.status(500).json({ success: false, error: "Internal server error" });
    }
  }

  /**
   * Teacher manual review of submission (ownership & institution enforced)
   */
  async reviewSubmission(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user || !user.institutionId) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }

      assertCan(user, "review:submission", "submission", { institutionId: user.institutionId });

      const parsedId = SubmissionIdSchema.safeParse(req.params?.["id"]);
      if (!parsedId.success) {
        return res.status(400).json({
          success: false,
          error: parsedId.error.issues[0]?.message || "Invalid submission ID format",
        });
      }
      const id = parsedId.data;
      const parsedReview = ReviewSubmissionSchema.safeParse(req.body || {});
      if (!parsedReview.success) {
        return res.status(400).json({
          success: false,
          error: parsedReview.error.issues[0]?.message || "Invalid review payload",
        });
      }
      const { status, reviewNotes, gradedMarks: validatedGradedMarks } = parsedReview.data;

      const existing = await this.loadAuthorizedSubmission(id, user);
      const nextStatus =
        status === "Approved"
          ? "Verified"
          : status === "Rejected"
            ? "Rejected"
            : "Resubmission Required";

      const rows =
        validatedGradedMarks !== undefined
          ? await sql`
              UPDATE public.assignment_submissions
              SET
                teacher_review_status = ${status},
                teacher_review_notes = ${reviewNotes || null},
                reviewed_by = ${user.id},
                reviewed_at = NOW(),
                graded_marks = ${validatedGradedMarks},
                graded_at = NOW(),
                graded_by = ${user.id},
                status = ${nextStatus},
                updated_at = NOW()
              WHERE id = ${existing.id}
                AND institution_id = ${user.institutionId}
              RETURNING
                id, institution_id, section_id, assignment_id, student_id, student_name, roll_number,
                status, verification_status, teacher_review_status, teacher_review_notes,
                reviewed_by, reviewed_at, graded_marks, graded_at, graded_by,
                submission_version, is_latest, converted_from_format, original_filename,
                file_mime_type, file_size, checksum_sha256, created_at, updated_at
            `
          : await sql`
              UPDATE public.assignment_submissions
              SET
                teacher_review_status = ${status},
                teacher_review_notes = ${reviewNotes || null},
                reviewed_by = ${user.id},
                reviewed_at = NOW(),
                status = ${nextStatus},
                updated_at = NOW()
              WHERE id = ${existing.id}
                AND institution_id = ${user.institutionId}
              RETURNING
                id, institution_id, section_id, assignment_id, student_id, student_name, roll_number,
                status, verification_status, teacher_review_status, teacher_review_notes,
                reviewed_by, reviewed_at, graded_marks, graded_at, graded_by,
                submission_version, is_latest, converted_from_format, original_filename,
                file_mime_type, file_size, checksum_sha256, created_at, updated_at
            `;

      const updated = rows[0];
      if (!updated) {
        return res.status(404).json({ success: false, error: "Submission not found" });
      }

      if (validatedGradedMarks !== undefined) {
        await sql`
          UPDATE public.marks_reconciliation_alerts
          SET status = 'RESOLVED', resolved_at = NOW(), resolved_by = ${user.id}, updated_at = NOW()
          WHERE institution_id = ${user.institutionId}
            AND status = 'ACTIVE'
            AND (
              submission_id = ${existing.id}
              OR (student_id = ${existing.student_id} AND assignment_id = ${existing.assignment_id})
            )
        `.catch(() => {});
      }

      const studentRows = await sql<Array<{ user_id: string | null }>>`
        SELECT user_id FROM public.students WHERE id = ${existing.student_id} LIMIT 1
      `;
      if (studentRows[0]?.user_id) {
        await NotificationService.createNotification({
          institutionId: existing.institution_id,
          userId: studentRows[0].user_id,
          role: "student",
          title: `Submission Review: ${status}`,
          message: reviewNotes
            ? `Teacher review feedback: "${reviewNotes}"`
            : `Your submission has been reviewed by your faculty and marked as ${status}.`,
          type: status === "Approved" ? "verification_completed" : "resubmission_required",
          relatedAssignmentId: existing.assignment_id,
          relatedSubmissionId: existing.id,
        }).catch(() => {});
      }

      return res.status(200).json({ success: true, data: updated });
    } catch (err: unknown) {
      if (err instanceof AuthorizationError) {
        return res.status(err.status).json({ success: false, error: err.message });
      }
      logger.error("Controller error", err instanceof Error ? err : new Error(String(err)));
      return res.status(500).json({ success: false, error: "Internal server error" });
    }
  }

  /**
   * Preflight scan without auto-creating students or assignments
   */
  async preflightScan(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user || !user.institutionId) {
        return res.status(401).json({ success: false, error: "Authentication required" });
      }

      const student = user.role === "student" ? await db.getActiveStudentForUser(user) : null;
      if (user.role === "student" && !student) {
        return res.status(403).json({
          success: false,
          error: "Active student enrollment required to run preflight scan.",
        });
      }

      const parsedPreflight = PreflightScanSchema.safeParse(req.body || {});
      if (!parsedPreflight.success) {
        return res.status(400).json({
          success: false,
          error:
            parsedPreflight.error.issues[0]?.message ||
            "Missing required parameters: filename and fileBase64 are required.",
        });
      }
      const body = parsedPreflight.data;

      const cleanBase64 = body.fileBase64.replace(/^data:.*?;base64,/, "");
      const buffer = Buffer.from(cleanBase64, "base64");
      const maxAllowedSize = 25 * 1024 * 1024;
      const fileSize = buffer.length;

      if (fileSize === 0 || fileSize > maxAllowedSize) {
        return res.status(400).json({
          success: false,
          error: "File must be between 1 byte and 25 MB.",
        });
      }

      const fileFingerprint = crypto.createHash("sha256").update(buffer).digest("hex");
      const ext = body.filename.split(".").pop()?.toLowerCase() || "";

      const magic = FileStorageService.validateMagicBytes(buffer);
      const detectedMime = magic.detectedMime;
      const allowedFormats = ["pdf", "docx", "doc", "txt", "png", "jpg", "jpeg"];
      let assignmentTitle = "Academic Document";
      let contextType: "assignment" | "project" | "general" = "general";

      if (body.assignmentId) {
        const assignment = await db.getAssignmentById(body.assignmentId, user.institutionId);
        if (!assignment) {
          return res.status(404).json({ success: false, error: "Assignment not found" });
        }
        if (student) {
          if (assignment.sectionId !== student.sectionId) {
            return res.status(403).json({
              success: false,
              error:
                "Forbidden: You are not enrolled in the section for this coursework assignment.",
            });
          }
        } else {
          await db.assertSectionAccess(assignment.sectionId, user);
        }
        contextType = "assignment";
        assignmentTitle = assignment.title;
      } else if (body.projectId) {
        const groups = await db.getProjectGroups(user, student?.sectionId);
        const project = groups.find((g) => g.id === body.projectId);
        if (!project) {
          return res.status(404).json({ success: false, error: "Project group not found" });
        }
        contextType = "project";
        assignmentTitle = project.projectTitle;
        if (student) {
          const isMember = project.members.some((m) => m.studentId === student.id);
          if (!isMember) {
            return res.status(403).json({
              success: false,
              error: "Forbidden: You are not an authorized member of this project group.",
            });
          }
        }
      }

      const isFormatSupported = allowedFormats.includes(ext);
      const isIntegrityPassed = magic.valid && fileSize > 50;
      const isSizePassed = fileSize > 0 && fileSize <= maxAllowedSize;

      const inspection = await DocumentVerificationService.inspectDocumentBuffer(
        buffer,
        body.filename,
      );
      const isReadable = inspection.isReadable;
      const extractedWordCount = inspection.extractedWordCount;
      const parsingError = inspection.parsingError;
      const isRequirementsPassed = isFormatSupported && isSizePassed;

      const shouldRunForensics =
        magic.valid && isFormatSupported && isSizePassed && isIntegrityPassed;

      let forensicsResult: PythonForensicsResult | null = null;
      if (shouldRunForensics) {
        try {
          forensicsResult = await PythonForensicsService.scanBuffer(buffer, body.filename);
        } catch (fErr) {
          logger.warn("Preflight forensics notice", {
            reason: fErr instanceof Error ? fErr.message : String(fErr),
          });
        }
      }

      let status:
        "Scan Passed" | "Issues Found" | "Unsupported Format" | "Corrupted File" | "Scan Failed" =
        "Scan Passed";
      const recommendations: string[] = [];

      if (!isFormatSupported) {
        status = "Unsupported Format";
        recommendations.push(
          `The file format .${ext.toUpperCase()} is not accepted. Please convert it to PDF or DOCX using the integrated converter tool.`,
        );
      } else if (!isIntegrityPassed || !isReadable) {
        status = "Corrupted File";
        recommendations.push(
          parsingError ||
            "The file appears damaged, empty, or unreadable. Please re-export or save the document as a clean PDF/DOCX.",
        );
      } else if (!isSizePassed) {
        status = "Issues Found";
        recommendations.push(
          `File size (${(fileSize / (1024 * 1024)).toFixed(1)} MB) exceeds the maximum limit of 25 MB.`,
        );
      }

      const readyToSubmit = status === "Scan Passed";
      const isFaculty = user.role === "teacher" || user.role === "admin";
      const forensicsPassed =
        shouldRunForensics &&
        !forensicsResult?.editPrediction?.authorMismatch &&
        (forensicsResult?.riskScore ?? 0) < 50;

      const forensicsCheck = isFaculty
        ? shouldRunForensics
          ? {
              passed: forensicsPassed,
              label: "Teacher Scan Edit Prediction",
              message:
                forensicsResult?.editPrediction?.summary ||
                "Document parsed via Teacher Scan engine.",
              prediction: forensicsResult?.editPrediction?.prediction || "ORIGINAL",
              isEdited: forensicsResult?.editPrediction?.isEdited ?? false,
              confidence: forensicsResult?.editPrediction?.confidence ?? 90,
              author: forensicsResult?.editPrediction?.author || "Unknown",
              lastModifiedBy: forensicsResult?.editPrediction?.lastModifiedBy || "Unknown",
              authorMismatch: forensicsResult?.editPrediction?.authorMismatch ?? false,
              riskScore: forensicsResult?.riskScore ?? 0,
              editIndicators: forensicsResult?.editPrediction?.editIndicators || [],
            }
          : {
              passed: false,
              label: "Teacher Scan Edit Prediction",
              message: "Forensics check skipped because preliminary file validation failed.",
              prediction: "ORIGINAL" as const,
              isEdited: false,
              confidence: 0,
              author: "Unknown",
              lastModifiedBy: "Unknown",
              authorMismatch: false,
              riskScore: 0,
              editIndicators: [] as string[],
            }
        : {
            passed: forensicsPassed,
            label: "Document Integrity Check",
            message: shouldRunForensics
              ? "Preliminary document check completed."
              : "Forensics check skipped because preliminary file validation failed.",
          };

      return res.status(200).json({
        success: true,
        data: {
          scanResult: {
            fileFingerprint,
            filename: body.filename,
            fileSize,
            detectedMimeType: detectedMime,
            isFormatSupported,
            status,
            readyToSubmit,
            contextType,
            assignmentTitle,
            checks: {
              integrity: {
                passed: isIntegrityPassed,
                label: "File Integrity",
                message: isIntegrityPassed
                  ? `Valid binary signature detected (${detectedMime})`
                  : "Invalid binary signature or empty file.",
              },
              format: {
                passed: isFormatSupported,
                label: "File Format",
                message: isFormatSupported
                  ? `Format .${ext.toUpperCase()} is supported`
                  : `Format .${ext.toUpperCase()} is unsupported`,
                supportedFormats: allowedFormats,
              },
              size: {
                passed: isSizePassed,
                label: "File Size",
                message: `${(fileSize / 1024).toFixed(1)} KB (within 25 MB limit)`,
                maxSizeBytes: maxAllowedSize,
              },
              readability: {
                passed: isReadable,
                label: "Document Readability",
                message: isReadable
                  ? `Document content successfully parsed (${extractedWordCount} words/indicators)`
                  : parsingError || "Unable to extract readable content from document.",
                extractedWordCount,
              },
              forensics: forensicsCheck,
              requirements: {
                passed: isRequirementsPassed,
                label: "Submission Requirements",
                message: isRequirementsPassed
                  ? "Meets all preliminary submission criteria."
                  : "Does not meet basic submission guidelines.",
              },
            },
            ...(isFaculty ? { editPrediction: forensicsResult?.editPrediction } : {}),
            summary: readyToSubmit
              ? "Ready to Submit. All preliminary file guidelines and integrity checks passed."
              : `Preliminary issues detected: ${recommendations[0] || "Please review the file guidelines."}`,
            recommendations,
            canConvert: ["docx", "doc", "txt", "png", "jpg", "jpeg"].includes(ext),
          },
        },
      });
    } catch (err: unknown) {
      return handleControllerError(err, res, "Preflight scan failed. Please try again.");
    }
  }

  /**
   * Deep Python Forensics Scan on an owned submission for Teacher / Faculty
   */
  async inspectForensics(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user || !user.institutionId) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }
      assertCan(user, "verify:submission", "verification", { institutionId: user.institutionId });

      const parsedId = SubmissionIdSchema.safeParse(req.params?.["id"]);
      if (!parsedId.success) {
        return res.status(400).json({
          success: false,
          error: parsedId.error.issues[0]?.message || "Invalid submission ID format",
        });
      }
      const id = parsedId.data;

      const submission = await this.loadAuthorizedSubmission(id, user);
      if (!submission.storage_path) {
        return res.status(404).json({ success: false, error: "Submission storage path missing." });
      }

      let buffer: Buffer;
      try {
        buffer = await FileStorageService.readFile(submission.storage_path);
      } catch {
        return res.status(404).json({
          success: false,
          error: "Submission storage file not found in object storage.",
        });
      }

      const forensics = await PythonForensicsService.scanBuffer(
        buffer,
        submission.original_filename,
      );

      const safeForensics = forensics.success
        ? forensics
        : {
            ...forensics,
            error: "Forensics inspection failed",
            warnings: ["Forensics inspection failed"],
            rawArtifacts: undefined,
          };

      return res.status(200).json({
        success: true,
        data: safeForensics,
      });
    } catch (err: unknown) {
      if (err instanceof AuthorizationError) {
        return res.status(err.status).json({ success: false, error: err.message });
      }
      logger.error("Controller error", err instanceof Error ? err : new Error(String(err)));
      return res.status(500).json({ success: false, error: "Internal server error" });
    }
  }
}

export const submissionController = new SubmissionController();
