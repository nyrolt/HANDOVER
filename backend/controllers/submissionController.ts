import { assertCan } from "../services/permissions";
import { User } from "../models/types";
import { ControllerRequest, ControllerResponse } from "./authController";
import { sql } from "../../server/db/supabase";
import { FileStorageService } from "../../server/services/fileStorageService";
import { FileConverterService } from "../../server/services/fileConverterService";
import { VerificationQueueService } from "../../server/services/verificationQueueService";
import { NotificationService } from "../../server/services/notificationService";
import { DocumentVerificationService } from "../../server/services/documentVerificationService";
import { db } from "../db/database";
import crypto from "crypto";
import fs from "fs";

export class SubmissionController {
  /**
   * Submit an assignment (with file upload or base64 payload)
   */
  async submitAssignment(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) {
        return res.status(401).json({ success: false, error: "Authentication required" });
      }

      assertCan(user, "submit:assignment", "submission");

      const body = req.body as {
        assignmentId: string;
        assignmentTitle?: string;
        assignmentDeadline?: string;
        sectionId?: string;
        filename: string;
        fileBase64: string; // Base64 encoded file payload
        fileMimeType?: string;
        autoConvertDocx?: boolean;
      };

      if (!body.assignmentId || !body.filename || !body.fileBase64) {
        return res.status(400).json({
          success: false,
          error:
            "Missing required parameters: assignmentId, filename, and fileBase64 are required.",
        });
      }

      let student =
        db.getStudentByUserId(user.id) ||
        db.getStudents().find((s) => s.email.toLowerCase() === user.email.toLowerCase());

      if (!student && (user.role === "student" || user.role === "admin")) {
        const defaultSec = db.getSections()[0];
        const targetSectionId = body.sectionId || (defaultSec ? defaultSec.id : "sec_demo");
        student = db.addStudent({
          name: user.name,
          email: user.email,
          rollNumber:
            "2024-CS-" + String(db.getStudents(targetSectionId).length + 1).padStart(3, "0"),
          sectionId: targetSectionId,
        });
      }

      if (!student) {
        return res
          .status(403)
          .json({ success: false, error: "Only enrolled students can submit assignments" });
      }

      let assignment = db.getAssignments().find((a) => a.id === body.assignmentId);
      if (!assignment) {
        assignment = {
          id: body.assignmentId,
          title: body.assignmentTitle || "Coursework Assignment",
          subject: "Computer Science",
          description: "Coursework Assignment Submission",
          sectionId: body.sectionId || student.sectionId,
          institutionId: user.institutionId || "inst_demo",
          deadline: body.assignmentDeadline || new Date(Date.now() + 7 * 86400000).toISOString(),
          status: "Active",
          createdBy: "Faculty",
          createdAt: new Date().toISOString(),
        };
        db.addAssignment(assignment);
      } else if (
        assignment.sectionId &&
        assignment.sectionId !== student.sectionId &&
        body.sectionId === assignment.sectionId
      ) {
        student.sectionId = assignment.sectionId;
      } else if (assignment.sectionId && assignment.sectionId !== student.sectionId) {
        return res.status(403).json({
          success: false,
          error: "Forbidden: You are not enrolled in the section for this coursework assignment.",
        });
      }
      const sectionId = student.sectionId;
      const institutionId = user.institutionId || "inst_demo";

      // 1. Decode buffer
      const base64Data = body.fileBase64.replace(/^data:.*?;base64,/, "");
      const buffer = Buffer.from(base64Data, "base64");

      if (buffer.length === 0) {
        return res.status(400).json({ success: false, error: "File buffer is empty or corrupt." });
      }

      // Max file size check: default 25 MB
      const maxLimit = 25 * 1024 * 1024;
      if (buffer.length > maxLimit) {
        return res.status(400).json({ success: false, error: "File exceeds 25 MB size limit." });
      }

      // 2. Save original file
      const originalSaved = await FileStorageService.saveBuffer(buffer, body.filename, "originals");

      // 3. Check existing submissions for version incrementing
      let version = 1;
      try {
        const prevSubs = await sql`
          SELECT submission_version FROM assignment_submissions
          WHERE assignment_id = ${body.assignmentId} AND student_id = ${student.id}
          ORDER BY submission_version DESC LIMIT 1
        `;
        if (prevSubs && prevSubs.length > 0 && prevSubs[0]) {
          version = Number(prevSubs[0].submission_version) + 1;
          // Mark previous submissions as is_latest = false
          await sql`
            UPDATE assignment_submissions
            SET is_latest = false
            WHERE assignment_id = ${body.assignmentId} AND student_id = ${student.id}
          `;
        }
      } catch {
        // Fallback to version 1 if query fails
      }

      // 4. Create new submission record
      const submissionId = `sub_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
      const originalFileId = `file_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;

      const newSubmission = {
        id: submissionId,
        institution_id: institutionId,
        section_id: sectionId,
        assignment_id: body.assignmentId,
        student_id: student.id,
        student_name: student.name,
        roll_number: student.rollNumber,
        status: "Submitted",
        verification_status: "Pending",
        teacher_review_status: "Pending",
        submission_version: version,
        is_latest: true,
        original_filename: originalSaved.originalFilename,
        stored_filename: originalSaved.storedFilename,
        storage_path: originalSaved.storagePath,
        file_mime_type: originalSaved.fileMimeType,
        file_size: originalSaved.fileSize,
        checksum_sha256: originalSaved.checksumSha256,
        created_at: new Date().toISOString(),
      };

      try {
        await sql`
          INSERT INTO assignment_submissions (
            id, institution_id, section_id, assignment_id, student_id, student_name, roll_number,
            status, verification_status, teacher_review_status, submission_version, is_latest,
            original_filename, stored_filename, storage_path, file_mime_type, file_size, checksum_sha256, created_at
          ) VALUES (
            ${newSubmission.id}, ${newSubmission.institution_id}, ${newSubmission.section_id},
            ${newSubmission.assignment_id}, ${newSubmission.student_id}, ${newSubmission.student_name},
            ${newSubmission.roll_number}, ${newSubmission.status}, ${newSubmission.verification_status},
            ${newSubmission.teacher_review_status}, ${newSubmission.submission_version}, ${newSubmission.is_latest},
            ${newSubmission.original_filename}, ${newSubmission.stored_filename}, ${newSubmission.storage_path},
            ${newSubmission.file_mime_type}, ${newSubmission.file_size}, ${newSubmission.checksum_sha256},
            ${newSubmission.created_at}
          )
        `;

        // Insert into submission_files
        await sql`
          INSERT INTO submission_files (
            id, submission_id, file_role, original_filename, stored_filename, storage_path, file_mime_type, file_size, checksum_sha256
          ) VALUES (
            ${originalFileId}, ${newSubmission.id}, 'original', ${originalSaved.originalFilename},
            ${originalSaved.storedFilename}, ${originalSaved.storagePath}, ${originalSaved.fileMimeType},
            ${originalSaved.fileSize}, ${originalSaved.checksumSha256}
          )
        `;
      } catch (dbErr) {
        console.error("Database insert error:", dbErr);
      }

      // 5. Automatic DOCX/Image conversion if requested or appropriate
      let convertedInfo = null;
      const ext = originalSaved.originalFilename.split(".").pop()?.toLowerCase();
      if (body.autoConvertDocx && (ext === "docx" || ext === "doc" || ext === "txt")) {
        const conv = await FileConverterService.convertFile(
          buffer,
          originalSaved.originalFilename,
          "pdf",
        );
        if (conv.success && conv.convertedInfo) {
          convertedInfo = conv.convertedInfo;
          const convFileId = `file_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
          try {
            await sql`
              INSERT INTO submission_files (
                id, submission_id, file_role, original_filename, stored_filename, storage_path, file_mime_type, file_size, checksum_sha256
              ) VALUES (
                ${convFileId}, ${newSubmission.id}, 'converted', ${conv.convertedInfo.originalFilename},
                ${conv.convertedInfo.storedFilename}, ${conv.convertedInfo.storagePath}, ${conv.convertedInfo.fileMimeType},
                ${conv.convertedInfo.fileSize}, ${conv.convertedInfo.checksumSha256}
              )
            `;
            await sql`
              UPDATE assignment_submissions
              SET converted_from_format = ${ext}
              WHERE id = ${newSubmission.id}
            `;
          } catch {
            // Conversion record failure fallback
          }
        }
      }

      // 6. Automatically trigger background verification queue
      await VerificationQueueService.enqueueBatch([
        {
          id: newSubmission.id,
          institutionId,
          sectionId,
          assignmentId: body.assignmentId,
          studentId: student.id,
          studentName: student.name,
        },
      ]);

      // 7. Dispatch Notification to Teacher
      await NotificationService.createNotification({
        institutionId,
        userId: "teacher",
        role: "teacher",
        title: "New Assignment Submitted",
        message: `${student.name} (${student.rollNumber}) submitted assignment: "${assignment?.title || body.assignmentId}"`,
        type: "info",
        link: `/teacher/assignments`,
        metadata: { submissionId, studentId: student.id, assignmentId: body.assignmentId },
      });

      return res.status(201).json({
        success: true,
        data: {
          message: "Assignment submitted successfully and queued for verification.",
          submission: newSubmission,
          convertedFile: convertedInfo,
        },
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Submission failed";
      return res.status(500).json({ success: false, error: msg });
    }
  }

  /**
   * List submissions with section, assignment, and role-based filtering
   */
  async getSubmissions(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }

      assertCan(user, "read:submission", "submission");

      const query = req.query as {
        assignmentId?: string;
        sectionId?: string;
        studentId?: string;
        status?: string;
      };

      let studentIdFilter = query.studentId;
      if (user.role === "student") {
        const student =
          db.getStudentByUserId(user.id) ||
          db.getStudents().find((s) => s.email.toLowerCase() === user.email.toLowerCase());
        studentIdFilter = student?.id;
      }

      const userInstId = user.institutionId || "inst_demo";

      try {
        const rows = await sql`
          SELECT s.*, 
            r.status as verified_status, r.score as verification_score, r.checks as verification_checks,
            r.similarity_metrics, r.summary as verification_summary
          FROM assignment_submissions s
          LEFT JOIN verification_results r ON r.submission_id = s.id
          WHERE (s.institution_id = ${userInstId} OR ${user.role} = 'admin')
            AND (${query.assignmentId || null}::text IS NULL OR s.assignment_id = ${query.assignmentId || null})
            AND (${query.sectionId || null}::text IS NULL OR s.section_id = ${query.sectionId || null})
            AND (${studentIdFilter || null}::text IS NULL OR s.student_id = ${studentIdFilter || null})
            AND (${query.status || null}::text IS NULL OR s.status = ${query.status || null})
          ORDER BY s.created_at DESC
        `;

        return res.status(200).json({ success: true, data: rows || [] });
      } catch {
        return res.status(200).json({ success: true, data: [] });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to load submissions";
      return res.status(500).json({ success: false, error: msg });
    }
  }

  /**
   * Get single submission details with verification results and file attachments
   */
  async getSubmissionDetails(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }

      const { id } = req.params as { id: string };
      if (!id) {
        return res.status(400).json({ success: false, error: "Submission ID required" });
      }

      const rows = await sql`
        SELECT s.*,
          r.id as result_id, r.status as result_status, r.score as verification_score,
          r.checks as verification_checks, r.similarity_metrics, r.summary as verification_summary,
          r.notes as verification_notes
        FROM assignment_submissions s
        LEFT JOIN verification_results r ON r.submission_id = s.id
        WHERE s.id = ${id}
      `;

      if (!rows || rows.length === 0 || !rows[0]) {
        return res.status(404).json({ success: false, error: "Submission not found" });
      }

      const submission = rows[0];

      // Multi-tenancy check
      if (
        user.institutionId &&
        submission.institution_id !== user.institutionId &&
        user.role !== "admin"
      ) {
        return res.status(403).json({ success: false, error: "Access denied across institutions" });
      }

      // IDOR protection: student can only read their own
      if (user.role === "student") {
        const student =
          db.getStudentByUserId(user.id) ||
          db.getStudents().find((s) => s.email.toLowerCase() === user.email.toLowerCase());
        if (student?.id !== submission.student_id) {
          return res.status(403).json({ success: false, error: "Access denied" });
        }
      }

      // Fetch attached files
      const files = await sql`
        SELECT * FROM submission_files WHERE submission_id = ${id} ORDER BY created_at ASC
      `;

      return res.status(200).json({
        success: true,
        data: {
          ...submission,
          files: files || [],
        },
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to load submission";
      return res.status(500).json({ success: false, error: msg });
    }
  }

  /**
   * Download a submitted file safely with strict IDOR verification
   */
  async downloadFile(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) {
        return res.status(401).json({ success: false, error: "Authentication required" });
      }

      const { id } = req.params as { id: string };
      const rows = await sql`
        SELECT f.*, s.institution_id, s.section_id, s.student_id
        FROM submission_files f
        JOIN assignment_submissions s ON s.id = f.submission_id
        WHERE f.id = ${id}
      `;
      if (!rows || rows.length === 0 || !rows[0]) {
        return res.status(404).json({ success: false, error: "File not found" });
      }

      const fileRecord = rows[0];

      // IDOR verification
      if (user.role === "student") {
        const student =
          db.getStudentByUserId(user.id) ||
          db.getStudents().find((s) => s.email.toLowerCase() === user.email.toLowerCase());
        if (!student || student.id !== fileRecord.student_id) {
          return res.status(403).json({
            success: false,
            error: "Access denied: you are not authorized to download this student's file",
          });
        }
      } else if (user.role === "teacher") {
        if (user.institutionId && fileRecord.institution_id !== user.institutionId) {
          return res.status(403).json({
            success: false,
            error: "Access denied: submission belongs to another institution",
          });
        }
      } else if (user.role !== "admin") {
        return res.status(403).json({ success: false, error: "Forbidden" });
      }

      if (!fs.existsSync(fileRecord.storage_path)) {
        return res.status(404).json({ success: false, error: "File removed or missing on disk" });
      }

      const buffer = await fs.promises.readFile(fileRecord.storage_path);
      const streamRes = res as unknown as {
        setHeader: (name: string, value: string) => void;
        status: (code: number) => { send: (chunk: Buffer) => void };
      };
      streamRes.setHeader("Content-Type", fileRecord.file_mime_type);
      streamRes.setHeader(
        "Content-Disposition",
        `attachment; filename="${fileRecord.original_filename}"`,
      );
      return streamRes.status(200).send(buffer);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "File download error";
      return res.status(500).json({ success: false, error: msg });
    }
  }

  /**
   * Standalone File Converter (DOCX -> PDF, Image -> PDF, TXT -> PDF)
   */
  async convertFileStandalone(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }

      const { filename, fileBase64, targetFormat } = req.body as {
        filename: string;
        fileBase64: string;
        targetFormat?: "pdf" | "png" | "jpg";
      };

      if (!filename || !fileBase64) {
        return res.status(400).json({ success: false, error: "Filename and fileBase64 required." });
      }

      const base64Data = fileBase64.replace(/^data:.*?;base64,/, "");
      const buffer = Buffer.from(base64Data, "base64");

      if (buffer.length > 25 * 1024 * 1024) {
        return res.status(400).json({ success: false, error: "File exceeds 25 MB size limit." });
      }

      const result = await FileConverterService.convertFile(
        buffer,
        filename,
        targetFormat || "pdf",
      );

      if (!result.success || !result.convertedInfo) {
        return res.status(400).json({ success: false, error: result.error || "Conversion failed" });
      }

      // Read converted buffer to return base64 for direct browser download / preview
      const convertedBuffer = await fs.promises.readFile(result.convertedInfo.storagePath);
      const convertedBase64 = `data:${result.convertedInfo.fileMimeType};base64,${convertedBuffer.toString("base64")}`;

      return res.status(200).json({
        success: true,
        data: {
          originalFilename: filename,
          convertedFilename: result.convertedInfo.originalFilename,
          fileMimeType: result.convertedInfo.fileMimeType,
          fileSize: result.convertedInfo.fileSize,
          convertedBase64,
          extractedText: result.extractedText || "",
        },
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "File conversion error";
      return res.status(500).json({ success: false, error: msg });
    }
  }

  /**
   * Teacher manual review of submission (Approve, Reject, Request Resubmission)
   */
  async reviewSubmission(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) {
        return res.status(401).json({ success: false, error: "Unauthorized" });
      }

      assertCan(user, "review:submission", "submission");

      const { id } = req.params as { id: string };
      const { status, reviewNotes } = req.body as {
        status: "Approved" | "Rejected" | "Resubmission Requested";
        reviewNotes?: string;
      };

      if (!["Approved", "Rejected", "Resubmission Requested"].includes(status)) {
        return res.status(400).json({ success: false, error: "Invalid review status" });
      }

      const rows = await sql`
        UPDATE assignment_submissions
        SET 
          teacher_review_status = ${status},
          teacher_review_notes = ${reviewNotes || null},
          reviewed_by = ${user.name || user.id},
          reviewed_at = NOW(),
          status = ${
            status === "Approved"
              ? "Verified"
              : status === "Rejected"
                ? "Rejected"
                : "Resubmission Required"
          },
          updated_at = NOW()
        WHERE id = ${id}
        RETURNING *
      `;

      if (!rows || rows.length === 0 || !rows[0]) {
        return res.status(404).json({ success: false, error: "Submission not found" });
      }

      const updated = rows[0];

      // Notify Student
      await NotificationService.createNotification({
        institutionId: updated.institution_id,
        userId: updated.student_id,
        role: "student",
        title: `Submission Review: ${status}`,
        message: reviewNotes
          ? `Teacher review feedback: "${reviewNotes}"`
          : `Your submission has been reviewed by your faculty and marked as ${status}.`,
        type: status === "Approved" ? "success" : "warning",
      });

      return res.status(200).json({ success: true, data: updated });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Review submission failed";
      return res.status(500).json({ success: false, error: msg });
    }
  }

  /**
   * Preflight scan: Validates file integrity, format, readability, and guidelines
   * before submission. Does NOT create official submission records, does NOT trigger
   * official teacher verification queues, and cleans up all temporary buffers in-memory.
   */
  async preflightScan(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user as User;
      if (!user) {
        return res.status(401).json({ success: false, error: "Authentication required" });
      }

      // Check student authorization
      let student =
        db.getStudentByUserId(user.id) ||
        db.getStudents().find((s) => s.email.toLowerCase() === user.email.toLowerCase());

      const body = req.body as {
        filename: string;
        fileBase64: string;
        assignmentId?: string;
        assignmentTitle?: string;
        assignmentDeadline?: string;
        projectId?: string;
        sectionId?: string;
      };

      if (!student && (user.role === "student" || user.role === "admin")) {
        const defaultSec = db.getSections()[0];
        const targetSectionId = body.sectionId || (defaultSec ? defaultSec.id : "sec_demo");
        student = db.addStudent({
          name: user.name,
          email: user.email,
          rollNumber:
            "2024-CS-" + String(db.getStudents(targetSectionId).length + 1).padStart(3, "0"),
          sectionId: targetSectionId,
        });
      }

      if (!student && user.role !== "student" && user.role !== "admin") {
        return res
          .status(403)
          .json({ success: false, error: "Only enrolled students can perform preflight scans." });
      }

      if (!body.filename || !body.fileBase64) {
        return res.status(400).json({
          success: false,
          error: "Missing required parameters: filename and fileBase64 are required.",
        });
      }

      // Safe base64 decoding
      const cleanBase64 = body.fileBase64.replace(/^data:[^;]+;base64,/, "");
      const buffer = Buffer.from(cleanBase64, "base64");

      // 1. Check size limit (25MB safety boundary)
      const maxAllowedSize = 25 * 1024 * 1024;
      const fileSize = buffer.length;

      // Calculate SHA-256 fingerprint for association with exact file
      const fileFingerprint = crypto.createHash("sha256").update(buffer).digest("hex");

      // Extract extension
      const ext = body.filename.split(".").pop()?.toLowerCase() || "";

      // 2. Validate magic bytes and MIME
      const magic = FileStorageService.validateMagicBytes(buffer);
      const detectedMime = magic.detectedMime;

      // 3. Assignment or Project context check
      const allowedFormats = ["pdf", "docx", "doc", "txt", "png", "jpg", "jpeg"];
      let assignmentTitle = "Academic Document";
      let contextType: "assignment" | "project" | "general" = "general";

      if (body.assignmentId) {
        let assignment = db.getAssignments().find((a) => a.id === body.assignmentId);
        if (!assignment) {
          assignment = {
            id: body.assignmentId,
            title: body.assignmentTitle || "Coursework Assignment",
            subject: "Computer Science",
            description: "Coursework Assignment Submission",
            sectionId: body.sectionId || (student ? student.sectionId : "sec_demo"),
            institutionId: user.institutionId || "inst_demo",
            deadline: body.assignmentDeadline || new Date(Date.now() + 7 * 86400000).toISOString(),
            status: "Active",
            createdBy: "Faculty",
            createdAt: new Date().toISOString(),
          };
          db.addAssignment(assignment);
        }
        contextType = "assignment";
        assignmentTitle = assignment.title;
        if (
          student &&
          assignment.sectionId &&
          assignment.sectionId !== student.sectionId &&
          body.sectionId === assignment.sectionId
        ) {
          student.sectionId = assignment.sectionId;
        } else if (student && assignment.sectionId && assignment.sectionId !== student.sectionId) {
          return res.status(403).json({
            success: false,
            error: "Forbidden: You are not enrolled in the section for this coursework assignment.",
          });
        }
      } else if (body.projectId) {
        const project = db.getProjectGroups().find((p) => p.id === body.projectId);
        if (project) {
          contextType = "project";
          assignmentTitle = project.projectTitle;
          if (student) {
            const isMember = project.members.some(
              (m) => m.studentId === student.id || m.rollNumber === student.rollNumber,
            );
            if (!isMember && user.role !== "admin") {
              return res.status(403).json({
                success: false,
                error: "Forbidden: You are not an authorized member of this project group.",
              });
            }
          }
        }
      }

      // Check format allowed
      const isFormatSupported = allowedFormats.includes(ext);

      // 4. File integrity check (magic bytes + non-empty)
      const isIntegrityPassed = magic.valid && fileSize > 50;

      // 5. File size check
      const isSizePassed = fileSize > 0 && fileSize <= maxAllowedSize;

      // 6. Document readability inspection
      const inspection = await DocumentVerificationService.inspectDocumentBuffer(
        buffer,
        body.filename,
      );
      const isReadable = inspection.isReadable;
      const extractedWordCount = inspection.extractedWordCount;
      const parsingError = inspection.parsingError;

      // 7. Requirements check
      const isRequirementsPassed = isFormatSupported && isSizePassed;

      // Overall status determination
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
      } else {
        status = "Scan Passed";
      }

      const readyToSubmit = status === "Scan Passed";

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
              requirements: {
                passed: isRequirementsPassed,
                label: "Submission Requirements",
                message: isRequirementsPassed
                  ? "Meets all preliminary submission criteria."
                  : "Does not meet basic submission guidelines.",
              },
            },
            summary: readyToSubmit
              ? "Ready to Submit. All preliminary file guidelines and integrity checks passed."
              : `Preliminary issues detected: ${recommendations[0] || "Please review the file guidelines."}`,
            recommendations,
            canConvert: ["docx", "doc", "txt", "png", "jpg", "jpeg"].includes(ext),
          },
        },
      });
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      return res.status(500).json({
        success: false,
        error: `Preflight scan failed: ${errMsg}`,
      });
    }
  }
}

export const submissionController = new SubmissionController();
