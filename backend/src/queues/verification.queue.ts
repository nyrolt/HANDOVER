import crypto from "crypto";
import { sql } from "../config/database";
import {
  DocumentVerificationService,
  ExistingSubmissionText,
} from "../modules/submissions/documentVerification.service";
import { NotificationService } from "../modules/submissions/notification.service";
import { logger } from "../config/logger";
import { SCHEDULER_LOCK_KEYS, withAdvisoryLock } from "../jobs/schedulerLock";
import type { VerificationJob, VerificationResult } from "@handover/shared";

export interface QueueProgress {
  batchId: string;
  total: number;
  processed: number;
  pending: number;
  processing: number;
  verified: number;
  needsReview: number;
  failed: number;
  percent: number;
  isComplete: boolean;
}

export class VerificationQueueService {
  private static concurrencyLimit = 5;
  private static activeWorkers = 0;
  private static isLoopRunning = false;
  private static acceptingJobs = true;
  private static recoveryTimer: ReturnType<typeof setInterval> | null = null;

  public static stopAcceptingJobs(): void {
    this.acceptingJobs = false;
  }

  public static resumeAcceptingJobs(): void {
    this.acceptingJobs = true;
  }

  public static getActiveWorkerCount(): number {
    return this.activeWorkers;
  }

  /**
   * Waits for currently executing background workers to finish before process shutdown.
   */
  public static async drainActiveWorkers(timeoutMs = 15_000): Promise<boolean> {
    this.acceptingJobs = false;
    const deadline = Date.now() + Math.max(100, timeoutMs);
    while (this.activeWorkers > 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100));
    }
    return this.activeWorkers === 0;
  }

  /**
   * Checks whether any PENDING jobs are eligible for immediate claiming (past retry backoff).
   */
  public static async hasReadyPendingJobs(): Promise<boolean> {
    try {
      const rows = await sql<Array<{ id: string }>>`
        SELECT id FROM verification_jobs
        WHERE status = 'PENDING'
          AND (attempt_count = 0 OR updated_at <= NOW() - (POWER(2, LEAST(attempt_count, 5)) * INTERVAL '5 seconds'))
        LIMIT 1
      `;
      return rows.length > 0;
    } catch {
      return false;
    }
  }

  /**
   * Enqueues a batch of submissions for verification.
   */
  public static async enqueueBatch(
    submissions: Array<{
      id: string;
      institutionId: string;
      sectionId: string;
      assignmentId: string;
      studentId: string;
      studentName: string;
    }>,
    batchId = `batch_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
    options: { autoStart?: boolean } = {},
  ): Promise<{ batchId: string; queuedCount: number }> {
    if (submissions.length === 0) {
      return { batchId, queuedCount: 0 };
    }

    // Deduplicate identical submissionIds inside the same batch before unnest() insert
    const seenSubIds = new Set<string>();
    const uniqueSubs = submissions.filter((s) => {
      if (seenSubIds.has(s.id)) return false;
      seenSubIds.add(s.id);
      return true;
    });

    const nowIso = new Date().toISOString();
    const jobIds = uniqueSubs.map(
      () => `job_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`,
    );
    const instIds = uniqueSubs.map((s) => s.institutionId);
    const secIds = uniqueSubs.map((s) => s.sectionId);
    const asgIds = uniqueSubs.map((s) => s.assignmentId);
    const subIds = uniqueSubs.map((s) => s.id);
    const stuIds = uniqueSubs.map((s) => s.studentId);
    const positions = uniqueSubs.map((_, idx) => idx + 1);

    let actualQueuedCount = 0;

    await sql.begin(async (tx) => {
      const q = tx as unknown as typeof sql;
      const inserted = await q<Array<{ id: string; submission_id: string }>>`
        INSERT INTO verification_jobs (
          id, institution_id, section_id, assignment_id, submission_id, student_id,
          batch_id, status, attempt_count, max_attempts, queue_position, priority, created_at, updated_at
        )
        SELECT
          u.id,
          u.institution_id,
          u.section_id,
          u.assignment_id,
          u.submission_id,
          u.student_id,
          ${batchId},
          'PENDING',
          0,
          3,
          u.queue_position,
          0,
          ${nowIso},
          ${nowIso}
        FROM unnest(
          ${jobIds}::text[],
          ${instIds}::text[],
          ${secIds}::text[],
          ${asgIds}::text[],
          ${subIds}::text[],
          ${stuIds}::text[],
          ${positions}::int[]
        ) AS u(id, institution_id, section_id, assignment_id, submission_id, student_id, queue_position)
        ON CONFLICT (submission_id) WHERE status IN ('PENDING', 'QUEUED', 'PROCESSING') DO NOTHING
        RETURNING id, submission_id
      `;

      actualQueuedCount = inserted.length;
      if (inserted.length > 0) {
        const queuedSubIds = inserted.map((r) => r.submission_id);
        await q`
          UPDATE assignment_submissions
          SET status = 'Queued for Verification', verification_status = 'Queued', updated_at = NOW()
          WHERE id = ANY(${queuedSubIds}::text[]) AND deleted_at IS NULL
        `;
      }
    });

    // Trigger queue worker processing in background (unless disabled in tests)
    if (options.autoStart !== false && actualQueuedCount > 0) {
      this.startWorkerPool();
    }

    return { batchId, queuedCount: actualQueuedCount };
  }

  /**
   * Deterministically processes all currently PENDING jobs in-process for tests.
   */
  public static async drainQueueForTests(_workerId = "test-worker"): Promise<number> {
    let processed = 0;
    while (true) {
      const job = await this.claimNextPendingJob({ ignoreBackoff: true });
      if (!job) break;
      await this.executeJob(job);
      processed++;
    }
    return processed;
  }

  /**
   * Periodically recovers stale PROCESSING jobs and picks up ready PENDING retry jobs
   * (coordinated via Postgres advisory lock across replicas).
   */
  public static startScheduledRecovery(intervalMs = 5 * 60 * 1000): void {
    this.stopScheduledRecovery();
    const safeInterval = Math.max(30_000, intervalMs);
    this.recoveryTimer = setInterval(() => {
      void withAdvisoryLock(
        SCHEDULER_LOCK_KEYS.VERIFICATION_RECOVERY,
        "verification.recovery",
        async () => {
          const recovered = await this.recoverStaleJobs();
          if (recovered > 0 || (await this.hasReadyPendingJobs())) {
            this.startWorkerPool();
          }
        },
      );
    }, safeInterval);
    if (typeof this.recoveryTimer.unref === "function") {
      this.recoveryTimer.unref();
    }
  }

  public static stopScheduledRecovery(): void {
    if (this.recoveryTimer) {
      clearInterval(this.recoveryTimer);
      this.recoveryTimer = null;
    }
  }

  /**
   * Recovers jobs that were left in 'PROCESSING' state due to server restart or process crash.
   */
  public static async recoverStaleJobs(): Promise<number> {
    try {
      const recovered = await sql`
        UPDATE verification_jobs
        SET status = 'PENDING', started_at = NULL, worker_id = NULL, updated_at = NOW()
        WHERE status = 'PROCESSING'
          AND (started_at IS NULL OR started_at < NOW() - INTERVAL '5 minutes')
        RETURNING id
      `;
      return recovered ? recovered.length : 0;
    } catch (err) {
      logger.error(
        "VerificationQueueService failed to recover orphaned jobs",
        err instanceof Error ? err : new Error(String(err)),
      );
      throw err;
    }
  }

  /**
   * Starts worker pool to process pending jobs up to concurrency limit.
   */
  public static startWorkerPool(): void {
    if (!this.acceptingJobs || this.isLoopRunning) return;
    this.isLoopRunning = true;
    this.recoverStaleJobs()
      .catch(() => {})
      .finally(() => {
        this.processNextJobs().catch(() => {});
      });
  }

  private static async processNextJobs(): Promise<void> {
    try {
      while (this.acceptingJobs && this.activeWorkers < this.concurrencyLimit) {
        // Find next pending job from DB or memory
        const nextJob = await this.claimNextPendingJob();
        if (!nextJob) break;

        this.activeWorkers++;
        this.executeJob(nextJob)
          .catch((err) => {
            logger.error(
              `VerificationQueue job ${nextJob.id} failed`,
              err instanceof Error ? err : new Error(String(err)),
            );
          })
          .finally(() => {
            this.activeWorkers--;
            // Recursively process remaining queue if still accepting jobs
            if (this.acceptingJobs) {
              this.processNextJobs().catch(() => {});
            }
          });
      }
    } finally {
      this.isLoopRunning = false;
    }
  }

  /**
   * Atomically claims the next pending job from the queue, respecting exponential retry backoff.
   */
  private static async claimNextPendingJob(options?: {
    ignoreBackoff?: boolean;
  }): Promise<VerificationJob | null> {
    const workerId = `worker_${process.pid}_${Math.random().toString(36).substring(2, 7)}`;
    const backoffClause = options?.ignoreBackoff
      ? sql``
      : sql`AND (attempt_count = 0 OR updated_at <= NOW() - (POWER(2, LEAST(attempt_count, 5)) * INTERVAL '5 seconds'))`;

    try {
      const rows = await sql<VerificationJob[]>`
        UPDATE verification_jobs
        SET status = 'PROCESSING', started_at = NOW(), worker_id = ${workerId}, updated_at = NOW(), attempt_count = attempt_count + 1
        WHERE id = (
          SELECT id FROM verification_jobs
          WHERE status = 'PENDING'
            ${backoffClause}
          ORDER BY priority DESC, queue_position ASC, created_at ASC
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        )
        RETURNING
          id,
          institution_id AS "institutionId",
          section_id AS "sectionId",
          assignment_id AS "assignmentId",
          submission_id AS "submissionId",
          student_id AS "studentId",
          batch_id AS "batchId",
          status,
          attempt_count AS "attemptCount",
          max_attempts AS "maxAttempts",
          queue_position AS "queuePosition",
          priority,
          worker_id AS "workerId",
          started_at AS "startedAt",
          completed_at AS "completedAt",
          error_message AS "errorMessage",
          created_at AS "createdAt",
          updated_at AS "updatedAt"
      `;
      return rows && rows.length > 0 && rows[0] ? rows[0] : null;
    } catch (err) {
      logger.error(
        "VerificationQueueService failed to dequeue next job",
        err instanceof Error ? err : new Error(String(err)),
      );
      throw err;
    }
  }

  /**
   * Executes verification on a single claimed job.
   */
  private static async executeJob(job: VerificationJob): Promise<void> {
    try {
      // 1. Fetch submission details
      interface DbSubmissionRow {
        id: string;
        student_id: string;
        student_name: string;
        storage_path: string;
        original_filename: string;
        file_mime_type: string;
        file_size: number | string;
        checksum_sha256: string;
        created_at: string;
      }
      let submission: DbSubmissionRow | null = null;
      try {
        const subRows = await sql<DbSubmissionRow[]>`
          SELECT id, student_id, student_name, storage_path, original_filename, file_mime_type, file_size, checksum_sha256, created_at
          FROM public.assignment_submissions
          WHERE id = ${job.submissionId}
            AND institution_id = ${job.institutionId}
            AND deleted_at IS NULL
          LIMIT 1
        `;
        if (subRows && subRows.length > 0 && subRows[0]) submission = subRows[0];
      } catch {
        // Query fallback
      }

      if (!submission) {
        // Skip soft-deleted or missing submissions cleanly without retrying
        await this.finalizeJob(job, "COMPLETED", "Skipped: submission deleted or not found");
        return;
      }

      // 2. Fetch assignment constraints (real schema columns only)
      interface DbAssignmentRow {
        id: string;
        title: string;
        deadline?: string;
      }
      let assignment: DbAssignmentRow = {
        id: job.assignmentId,
        title: "Course Assignment",
      };
      try {
        const assignRows = await sql<DbAssignmentRow[]>`
          SELECT id, title, deadline
          FROM public.assignments
          WHERE id = ${job.assignmentId}
            AND deleted_at IS NULL
          LIMIT 1
        `;
        if (assignRows && assignRows.length > 0 && assignRows[0]) {
          assignment = assignRows[0];
        }
      } catch {
        // Fallback to default assignment constraints
      }

      // 3. Fetch peer submissions + cached extracted text in a single query (eliminates N*N storage downloads)
      const peerList: ExistingSubmissionText[] = [];
      try {
        interface PeerRow {
          id: string;
          student_id: string;
          student_name: string;
          storage_path: string;
          original_filename: string;
          cached_text: string | null;
        }
        const peerRows = await sql<PeerRow[]>`
          SELECT
            s.id,
            s.student_id,
            s.student_name,
            s.storage_path,
            s.original_filename,
            r.cached_text
          FROM public.assignment_submissions s
          LEFT JOIN LATERAL (
            SELECT vr.metadata_findings->>'extractedTextCache' AS cached_text
            FROM public.verification_results vr
            WHERE vr.submission_id = s.id
            ORDER BY vr.created_at DESC
            LIMIT 1
          ) r ON true
          WHERE s.institution_id = ${job.institutionId}
            AND s.section_id = ${job.sectionId}
            AND s.assignment_id = ${job.assignmentId}
            AND s.id != ${job.submissionId}
            AND s.deleted_at IS NULL
          LIMIT 50
        `;
        for (const peer of peerRows) {
          const text =
            peer.cached_text && peer.cached_text.length > 0
              ? peer.cached_text
              : await DocumentVerificationService.extractTextFromFile(
                  peer.storage_path,
                  peer.original_filename,
                );
          if (text) {
            peerList.push({
              submissionId: peer.id,
              studentId: peer.student_id,
              studentName: peer.student_name,
              text,
            });
          }
        }
      } catch {
        // Peer fetch fallback
      }

      // 4. Run modular document verification pipeline
      const evaluation = await DocumentVerificationService.evaluateSubmission(
        {
          id: submission.id,
          studentId: submission.student_id,
          studentName: submission.student_name,
          storagePath: submission.storage_path,
          originalFilename: submission.original_filename,
          fileMimeType: submission.file_mime_type,
          fileSize: Number(submission.file_size),
          checksumSha256: submission.checksum_sha256,
          submittedAt: submission.created_at,
        },
        {
          title: assignment.title,
          deadline: assignment.deadline,
          allowedFormats: ["pdf", "docx", "doc", "txt", "png", "jpg", "jpeg"],
        },
        peerList,
      );

      // 5. Store Verification Result
      const resultId = `res_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
      const overallStatus =
        evaluation.status === "Verified"
          ? "Verified"
          : evaluation.status === "Needs Review"
            ? "Needs Teacher Review"
            : evaluation.status === "Invalid File"
              ? "Invalid File"
              : "Processing Failed";

      const metadataFindingsPayload = {
        wordCount: evaluation.extractedWordCount,
        extractedTextCache: evaluation.extractedText || "",
        author: evaluation.editPrediction?.author,
        lastModifiedBy: evaluation.editPrediction?.lastModifiedBy,
        suspiciousFlags: evaluation.editPrediction?.editIndicators || [],
        checks: evaluation.checks,
        editPrediction: evaluation.editPrediction || null,
        forensics: evaluation.forensics
          ? {
              success: evaluation.forensics.success,
              riskScore: evaluation.forensics.riskScore,
              badgeLevel: evaluation.forensics.badgeLevel,
              verdict: evaluation.forensics.verdict,
              signals: evaluation.forensics.signals,
              warnings: evaluation.forensics.warnings,
              metadata: evaluation.forensics.metadata,
              inspectedAt: evaluation.forensics.inspectedAt,
            }
          : null,
      };

      const result: VerificationResult = {
        id: resultId,
        jobId: job.id,
        submissionId: job.submissionId,
        overallStatus,
        integrityStatus: evaluation.status,
        formatValid: evaluation.status !== "Invalid File",
        metadataFindings: metadataFindingsPayload as VerificationResult["metadataFindings"],
        textSimilarityFindings: {
          maxSimilarityScore: evaluation.similarityMetrics.maxSimilarity,
          matchedSubmissionId: evaluation.similarityMetrics.matchedSubmissionId,
          matchedStudentName: evaluation.similarityMetrics.matchedStudentName,
          isFlagged: evaluation.similarityMetrics.flagged,
        },
        imageSimilarityFindings: {
          maxVisualSimilarity: 0,
          isFlagged: false,
        },
        warnings: evaluation.checks.filter((c) => !c.passed).map((c) => c.details),
        recommendation: evaluation.summary,
        confidenceScore: evaluation.score,
        createdAt: new Date().toISOString(),
      };

      const newSubStatus =
        evaluation.status === "Verified"
          ? "Verified"
          : evaluation.status === "Needs Review"
            ? "Needs Teacher Review"
            : "Rejected";

      await sql.begin(async (tx) => {
        const q = tx as unknown as typeof sql;
        await q`
          INSERT INTO verification_results (
            id, job_id, submission_id, overall_status, integrity_status, format_valid,
            metadata_findings, text_similarity_findings, image_similarity_findings,
            warnings, recommendation, confidence_score, created_at
          ) VALUES (
            ${result.id},
            ${result.jobId || null},
            ${result.submissionId},
            ${result.overallStatus},
            ${result.integrityStatus},
            ${result.formatValid},
            ${sql.json(result.metadataFindings as unknown as Parameters<typeof sql.json>[0])},
            ${sql.json(result.textSimilarityFindings as unknown as Parameters<typeof sql.json>[0])},
            ${sql.json(result.imageSimilarityFindings as unknown as Parameters<typeof sql.json>[0])},
            ${sql.json(result.warnings as unknown as Parameters<typeof sql.json>[0])},
            ${result.recommendation},
            ${result.confidenceScore},
            ${result.createdAt}::timestamptz
          )
        `;

        await q`
          UPDATE assignment_submissions
          SET status = ${newSubStatus}, verification_status = ${evaluation.status}, updated_at = NOW()
          WHERE id = ${job.submissionId} AND deleted_at IS NULL
        `;
      });

      // 6. Notify Student (linked users.id, not students.id)
      if (!job.institutionId) {
        throw new Error(`Missing institutionId on verification job ${job.id}`);
      }
      const studentUserRows = await sql<Array<{ user_id: string | null }>>`
        SELECT user_id FROM public.students WHERE id = ${job.studentId} AND deleted_at IS NULL LIMIT 1
      `;
      const recipientUserId = studentUserRows[0]?.user_id;
      if (recipientUserId) {
        await NotificationService.createNotification({
          institutionId: job.institutionId,
          userId: recipientUserId,
          role: "student",
          title:
            evaluation.status === "Verified"
              ? "Submission Verified"
              : "Submission Flagged for Review",
          message:
            evaluation.status === "Verified"
              ? `Your submission for "${assignment.title || "Assignment"}" has successfully passed automated verification.`
              : `Your submission for "${assignment.title || "Assignment"}" requires teacher review: ${evaluation.summary}`,
          type: evaluation.status === "Verified" ? "verification_completed" : "needs_review",
        });
      }

      // 7. Finalize Job Status
      const finalJobStatus = evaluation.status === "Needs Review" ? "NEEDS_REVIEW" : "COMPLETED";
      await this.finalizeJob(job, finalJobStatus);
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      if (job.attemptCount < job.maxAttempts) {
        // Re-queue with exponential backoff trigger
        job.status = "PENDING";
        job.errorMessage = errMsg;
        try {
          await sql`
            UPDATE verification_jobs
            SET status = 'PENDING', error_message = ${errMsg}, updated_at = NOW()
            WHERE id = ${job.id}
          `;
        } catch {
          // Re-queue error fallback
        }
        const backoffMs = Math.pow(2, Math.min(job.attemptCount, 5)) * 5000;
        const retryTimer = setTimeout(() => {
          this.startWorkerPool();
        }, backoffMs);
        if (typeof retryTimer.unref === "function") {
          retryTimer.unref();
        }
      } else {
        await this.finalizeJob(job, "FAILED", errMsg);
      }
    }
  }

  private static async finalizeJob(
    job: VerificationJob,
    status: "COMPLETED" | "NEEDS_REVIEW" | "FAILED",
    errorMsg?: string,
  ): Promise<void> {
    job.status = status;
    job.completedAt = new Date().toISOString();
    if (errorMsg) job.errorMessage = errorMsg;

    try {
      await sql`
        UPDATE verification_jobs
        SET status = ${status}, completed_at = NOW(), error_message = ${errorMsg || null}, updated_at = NOW()
        WHERE id = ${job.id}
      `;
      if (status === "FAILED") {
        await sql`
          UPDATE assignment_submissions
          SET status = 'Processing Failed', verification_status = 'Failed', updated_at = NOW()
          WHERE id = ${job.submissionId} AND deleted_at IS NULL
        `;
      }
    } catch {
      // Memory state already preserved
    }
  }

  /**
   * Returns current progress of a verification batch or overall queue,
   * scoped by institution and (for non-admin teachers) section ownership.
   */
  public static async getBatchProgress(
    batchId?: string,
    scope?: { institutionId: string; teacherId?: string },
  ): Promise<QueueProgress> {
    try {
      const batchFilter = batchId ? sql`AND vj.batch_id = ${batchId}` : sql``;
      const instFilter = scope ? sql`AND sub.institution_id = ${scope.institutionId}` : sql``;
      const teacherFilter = scope?.teacherId ? sql`AND sec.teacher_id = ${scope.teacherId}` : sql``;
      const rows = await sql`
        SELECT 
          COUNT(*)::int as total,
          COUNT(*) FILTER (WHERE vj.status = 'PENDING')::int as pending,
          COUNT(*) FILTER (WHERE vj.status = 'PROCESSING')::int as processing,
          COUNT(*) FILTER (WHERE vj.status = 'COMPLETED')::int as completed,
          COUNT(*) FILTER (WHERE vj.status = 'NEEDS_REVIEW')::int as needs_review,
          COUNT(*) FILTER (WHERE vj.status = 'FAILED')::int as failed
        FROM verification_jobs vj
        JOIN public.assignment_submissions sub ON sub.id = vj.submission_id
        JOIN public.sections sec ON sec.id = sub.section_id
        WHERE sub.deleted_at IS NULL
          AND sec.deleted_at IS NULL
          ${batchFilter}
          ${instFilter}
          ${teacherFilter}
      `;

      if (rows && rows.length > 0) {
        const r = rows[0];
        const total = Number(r.total || 0);
        const pending = Number(r.pending || 0);
        const processing = Number(r.processing || 0);
        const completed = Number(r.completed || 0);
        const needsReview = Number(r.needs_review || 0);
        const failed = Number(r.failed || 0);
        const processed = completed + needsReview + failed;
        const percent = total > 0 ? Math.round((processed / total) * 100) : 100;

        return {
          batchId: batchId || "all",
          total,
          processed,
          pending,
          processing,
          verified: completed,
          needsReview,
          failed,
          percent,
          isComplete: processed >= total && total > 0,
        };
      }
      return {
        batchId: batchId || "all",
        total: 0,
        processed: 0,
        pending: 0,
        processing: 0,
        verified: 0,
        needsReview: 0,
        failed: 0,
        percent: 100,
        isComplete: false,
      };
    } catch (err) {
      logger.error(
        "VerificationQueueService failed to load batch progress",
        err instanceof Error ? err : new Error(String(err)),
      );
      throw err;
    }
  }
}
