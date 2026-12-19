import zlib from "zlib";
import { FileStorageService } from "../../integrations/fileStorage.service";
import {
  PythonForensicsService,
  PythonForensicsResult,
  EditPredictionResult,
} from "../../integrations/pythonForensics.service";
import mammoth from "mammoth";
import { PDFDocument } from "pdf-lib";

export interface VerificationCheckItem {
  name: string;
  passed: boolean;
  score: number;
  details: string;
}

export interface VerificationSimilarityMatch {
  submissionId: string;
  studentId: string;
  studentName: string;
  similarityScore: number;
}

export interface VerificationEvaluation {
  status: "Verified" | "Needs Review" | "Invalid File" | "Failed";
  score: number; // 0 - 100
  checks: VerificationCheckItem[];
  similarityMetrics: {
    maxSimilarity: number;
    matchedSubmissionId?: string;
    matchedStudentName?: string;
    flagged: boolean;
  };
  summary: string;
  notes: string;
  extractedWordCount: number;
  extractedText?: string;
  forensics?: PythonForensicsResult;
  editPrediction?: EditPredictionResult;
}

export interface ExistingSubmissionText {
  submissionId: string;
  studentId: string;
  studentName: string;
  text: string;
}

export class DocumentVerificationService {
  /**
   * Tokenizes text into normalized word list.
   */
  private static tokenize(text?: string): string[] {
    if (!text || typeof text !== "string") return [];
    return text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2);
  }

  /**
   * Generates 3-word shingles for similarity comparison.
   */
  private static getShingles(tokens: string[], n = 3): Set<string> {
    const shingles = new Set<string>();
    for (let i = 0; i <= tokens.length - n; i++) {
      shingles.add(tokens.slice(i, i + n).join(" "));
    }
    return shingles;
  }

  /**
   * Computes Jaccard similarity between two shingle sets.
   */
  public static calculateJaccardSimilarity(setA: Set<string>, setB: Set<string>): number {
    if (setA.size === 0 || setB.size === 0) return 0;
    let intersection = 0;
    for (const item of setA) {
      if (setB.has(item)) intersection++;
    }
    const union = setA.size + setB.size - intersection;
    return union === 0 ? 0 : Number((intersection / union).toFixed(4));
  }

  /**
   * Extracts text from an in-memory buffer according to extension.
   */
  public static async extractTextFromBuffer(buffer: Buffer, filename: string): Promise<string> {
    try {
      const ext = filename.split(".").pop()?.toLowerCase() || "";

      if (ext === "txt") {
        return buffer.toString("utf-8").slice(0, 200_000);
      }
      if (ext === "docx" || ext === "doc") {
        if (
          buffer.length >= 4 &&
          buffer[0] === 0x50 &&
          buffer[1] === 0x4b &&
          buffer[2] === 0x03 &&
          buffer[3] === 0x04
        ) {
          FileStorageService.assertSafeZipArchive(buffer);
        }
        const res = await mammoth.extractRawText({ buffer });
        return (res.value || "").slice(0, 200_000);
      }
      if (ext === "pdf") {
        const MAX_EXTRACTED_CHARS = 200_000;
        const MAX_INFLATE_BYTES = 5 * 1024 * 1024;
        const textParts: string[] = [];
        let totalChars = 0;
        const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
        const binaryContent = buffer.toString("binary");
        let streamMatch;

        while (
          totalChars < MAX_EXTRACTED_CHARS &&
          (streamMatch = streamRegex.exec(binaryContent)) !== null
        ) {
          const rawStream = Buffer.from(streamMatch[1] || "", "binary");
          try {
            const decompressed = zlib
              .inflateSync(rawStream, { maxOutputLength: MAX_INFLATE_BYTES })
              .toString("utf-8");
            const textRegex = /\(([^)]+)\)/g;
            let m;
            while (
              totalChars < MAX_EXTRACTED_CHARS &&
              (m = textRegex.exec(decompressed)) !== null
            ) {
              if (m[1] && m[1].trim().length > 0) {
                const piece = m[1].trim();
                textParts.push(piece);
                totalChars += piece.length + 1;
              }
            }
          } catch {
            const textRegex = /\(([^)]+)\)/g;
            let m;
            while (
              totalChars < MAX_EXTRACTED_CHARS &&
              (m = textRegex.exec(streamMatch[1] || "")) !== null
            ) {
              if (m[1] && m[1].trim().length > 0) {
                const piece = m[1].trim();
                textParts.push(piece);
                totalChars += piece.length + 1;
              }
            }
          }
        }

        if (textParts.length > 0) {
          return textParts.join(" ").slice(0, MAX_EXTRACTED_CHARS);
        }

        const asciiWords = buffer
          .toString("ascii")
          .replace(/[^a-zA-Z0-9\s]/g, " ")
          .split(/\s+/)
          .filter((w) => w.length > 3);
        return asciiWords.slice(0, 100).join(" ").slice(0, MAX_EXTRACTED_CHARS);
      }
    } catch {
      // Text extraction fallback
    }
    return "";
  }

  /**
   * Extracts text from any configured storage path (Local or Supabase Storage).
   */
  public static async extractTextFromFile(storagePath: string, filename: string): Promise<string> {
    try {
      const buffer = await FileStorageService.readFile(storagePath);
      return await this.extractTextFromBuffer(buffer, filename);
    } catch {
      return "";
    }
  }

  /**
   * Evaluates submission against integrity, format, requirements, and peer similarity.
   */
  public static async evaluateSubmission(
    submission: {
      id: string;
      studentId: string;
      studentName: string;
      storagePath: string;
      originalFilename: string;
      fileMimeType: string;
      fileSize: number;
      checksumSha256: string;
      submittedAt: Date | string;
    },
    assignment: {
      title: string;
      deadline?: string | Date;
      maxSizeBytes?: number;
      allowedFormats?: string[];
    },
    peerSubmissions: ExistingSubmissionText[] = [],
  ): Promise<VerificationEvaluation> {
    const checks: VerificationCheckItem[] = [];
    let passedChecks = 0;
    const totalChecks = 4;

    // 1. File Integrity & Storage Check (works for both Local and Supabase Storage)
    let fileBuffer: Buffer | null = null;
    let diskChecksum = "";
    let integrityPassed = false;

    try {
      fileBuffer = await FileStorageService.readFile(submission.storagePath);
      diskChecksum = FileStorageService.computeChecksum(fileBuffer);
      integrityPassed = diskChecksum === submission.checksumSha256 && fileBuffer.length > 0;
    } catch {
      fileBuffer = null;
    }

    checks.push({
      name: "File Integrity & Storage Check",
      passed: integrityPassed,
      score: integrityPassed ? 100 : 0,
      details: integrityPassed
        ? `Checksum verified: ${diskChecksum.substring(0, 12)}... (${fileBuffer?.length} bytes)`
        : fileBuffer
          ? "Checksum mismatch: file may have been altered or corrupted in storage."
          : "File not found in configured object storage.",
    });
    if (integrityPassed) passedChecks++;

    // 2. Binary Magic Bytes Validation
    let magicPassed = false;
    let magicMsg = "";
    if (fileBuffer) {
      const magic = FileStorageService.validateMagicBytes(fileBuffer, submission.fileMimeType);
      magicPassed = magic.valid;
      magicMsg = magic.valid
        ? `Valid binary signature detected (${magic.detectedMime})`
        : `Invalid file signature: header mismatch.`;
    }
    checks.push({
      name: "Binary Header & MIME Verification",
      passed: magicPassed,
      score: magicPassed ? 100 : 0,
      details: magicMsg,
    });
    if (magicPassed) passedChecks++;

    // 3. Academic Requirements & Constraints
    const allowed =
      assignment.allowedFormats && assignment.allowedFormats.length > 0
        ? assignment.allowedFormats
        : ["pdf", "docx", "doc", "txt", "png", "jpg", "jpeg"];
    const ext = submission.originalFilename.split(".").pop()?.toLowerCase() || "";
    const formatAllowed = allowed.includes(ext);
    const maxSize = assignment.maxSizeBytes || 25 * 1024 * 1024; // 25 MB
    const sizeOk = submission.fileSize <= maxSize && submission.fileSize > 0;

    let deadlinePassed = true;
    if (assignment.deadline) {
      const deadlineDate = new Date(assignment.deadline).getTime();
      const subDate = new Date(submission.submittedAt).getTime();
      deadlinePassed = subDate <= deadlineDate + 5 * 60 * 1000; // 5 min grace window
    }

    const reqPassed = formatAllowed && sizeOk;
    checks.push({
      name: "Assignment Guidelines & Format Compliance",
      passed: reqPassed,
      score: reqPassed ? (deadlinePassed ? 100 : 80) : 0,
      details: `Format: .${ext} (${formatAllowed ? "Permitted" : "Disallowed"}), Size: ${(
        submission.fileSize / 1024
      ).toFixed(1)} KB (Max: ${(maxSize / (1024 * 1024)).toFixed(0)} MB), Deadline: ${
        deadlinePassed ? "On-Time" : "Late Submission"
      }`,
    });
    if (reqPassed) passedChecks++;

    // 4. Content Inspection & Pairwise Similarity Check (uses in-memory buffer)
    const extractedText = fileBuffer
      ? await this.extractTextFromBuffer(fileBuffer, submission.originalFilename)
      : "";
    const tokens = this.tokenize(extractedText);
    const wordCount = tokens.length;
    const shingles = this.getShingles(tokens);

    let maxSim = 0;
    let matchedSubId: string | undefined;
    let matchedStudent: string | undefined;

    for (const peer of peerSubmissions) {
      if (peer.submissionId === submission.id || peer.studentId === submission.studentId) continue;
      const peerTokens = this.tokenize(peer.text);
      const peerShingles = this.getShingles(peerTokens);
      const sim = this.calculateJaccardSimilarity(shingles, peerShingles);
      if (sim > maxSim) {
        maxSim = sim;
        matchedSubId = peer.submissionId;
        matchedStudent = peer.studentName;
      }
    }

    const similarityFlagged = maxSim >= 0.7; // > 70% content overlap
    const similarityPassed = !similarityFlagged;

    checks.push({
      name: "Cross-Submission Similarity & Originality Check",
      passed: similarityPassed,
      score: Math.max(0, Math.round((1 - maxSim) * 100)),
      details:
        wordCount < 10
          ? `Document contains minimal or no extractable text (${wordCount} words detected).`
          : similarityFlagged
            ? `High peer similarity detected (${(maxSim * 100).toFixed(1)}% match with ${
                matchedStudent || "another submission"
              }). Flagged for manual review.`
            : `Verified original. Max peer similarity: ${(maxSim * 100).toFixed(1)}% (${wordCount} words).`,
    });
    if (similarityPassed) passedChecks++;

    // 5. Teacher Scan Engine: Python Deep Forensics & Edit Prediction (gated on prior checks)
    const shouldRunForensics =
      integrityPassed && magicPassed && formatAllowed && sizeOk && Boolean(fileBuffer);
    const forensics: PythonForensicsResult = shouldRunForensics
      ? await PythonForensicsService.scanBuffer(fileBuffer!, submission.originalFilename)
      : {
          success: false,
          fileName: submission.originalFilename,
          fileSizeBytes: submission.fileSize,
          fileSizeHuman: `${submission.fileSize} B`,
          sha256: diskChecksum,
          entropy: 0,
          riskScore: 0,
          badgeLevel: "warn",
          verdict: "Forensics Skipped",
          editPrediction: {
            isEdited: false,
            prediction: "ORIGINAL",
            confidence: 0,
            summary: "Forensics check skipped because preliminary file validation failed.",
            author: "Unknown",
            lastModifiedBy: "Unknown",
            authorMismatch: false,
            revisionCount: 1,
            totalEditingTimeMinutes: null,
            editIndicators: [],
          },
          inspectedAt: new Date().toISOString(),
          signals: [],
          automatedAiIndicators: [],
          warnings: ["Forensics check skipped due to failed preliminary validation."],
          metadata: {},
          error: "Forensics check skipped",
        };
    const editPred = forensics.editPrediction;
    const forensicsAvailable = shouldRunForensics && Boolean(forensics.success);
    const requireForensics =
      process.env["REQUIRE_FORENSICS_PASS"] === "true" || process.env["NODE_ENV"] === "production";
    const isCleanForensics =
      forensicsAvailable && !editPred.authorMismatch && forensics.riskScore < 50;

    checks.push({
      name: "Deep Forensics & Edit Prediction (Teacher Scan Engine)",
      passed: shouldRunForensics
        ? forensicsAvailable
          ? isCleanForensics
          : !requireForensics
        : false,
      score: shouldRunForensics
        ? forensicsAvailable
          ? Math.max(0, 100 - (forensics.riskScore || 0))
          : 50
        : 0,
      details: !shouldRunForensics
        ? "Forensics check skipped because file integrity, signature, format, or size validation failed."
        : forensicsAvailable
          ? `${editPred.summary} | Prediction: ${editPred.prediction} (${editPred.confidence}% conf) | Creator: ${editPred.author || "Unknown"} -> Editor: ${editPred.lastModifiedBy || "Unknown"}${editPred.revisionCount > 1 ? ` | Rev: ${editPred.revisionCount}` : ""}${editPred.totalEditingTimeMinutes ? ` | Edit Time: ${editPred.totalEditingTimeMinutes}m` : ""}.`
          : `Forensics engine unavailable (${forensics.error || "no response"}); manual teacher inspection recommended.`,
    });
    if (isCleanForensics) passedChecks++;

    // Overall Status Determination
    let status: "Verified" | "Needs Review" | "Invalid File" | "Failed" = "Verified";
    const isEmptyFile =
      submission.fileSize < 100 || (wordCount < 5 && ["txt", "docx", "doc"].includes(ext));
    if (!integrityPassed || !magicPassed) {
      status = "Invalid File";
    } else if (
      similarityFlagged ||
      !reqPassed ||
      !deadlinePassed ||
      isEmptyFile ||
      (!forensicsAvailable && requireForensics) ||
      forensics.riskScore >= 50 ||
      editPred.authorMismatch
    ) {
      status = "Needs Review";
    } else {
      status = "Verified";
    }

    const totalScore = Math.round(
      checks.reduce((acc, c) => acc + (c.score || 0), 0) / checks.length,
    );

    return {
      status,
      score: totalScore,
      checks,
      similarityMetrics: {
        maxSimilarity: maxSim,
        matchedSubmissionId: matchedSubId,
        matchedStudentName: matchedStudent,
        flagged: similarityFlagged,
      },
      summary:
        status === "Verified"
          ? "All automated verification criteria satisfied. Document intact, original, and compliant."
          : status === "Needs Review"
            ? `Document flagged for teacher attention: ${editPred.authorMismatch ? "Author mismatch detected" : forensics.riskScore >= 50 ? "Deep tampering risk flagged" : similarityFlagged ? "High similarity detected" : "Formatting or deadline anomaly"}.`
            : "Verification failed: Corrupt binary or invalid file signature.",
      notes: `Evaluated by Handover Automated Verification Engine v2.0 (with Teacher Scan Python Engine) on ${new Date().toISOString()}`,
      extractedWordCount: wordCount,
      extractedText: extractedText.slice(0, 50_000),
      forensics,
      editPrediction: editPred,
    };
  }

  /**
   * Safe preflight inspection of an in-memory document buffer.
   * Tests whether document binary is structurally valid, can be parsed, and contains readable content.
   */
  public static async inspectDocumentBuffer(
    buffer: Buffer,
    filename: string,
  ): Promise<{ isReadable: boolean; extractedWordCount: number; parsingError?: string }> {
    const ext = filename.split(".").pop()?.toLowerCase() || "";
    try {
      if (buffer.length === 0) {
        return {
          isReadable: false,
          extractedWordCount: 0,
          parsingError: "File is empty (0 bytes).",
        };
      }

      if (ext === "txt") {
        const text = buffer.toString("utf-8");
        const tokens = this.tokenize(text);
        return {
          isReadable: tokens.length >= 2,
          extractedWordCount: tokens.length,
          parsingError:
            tokens.length < 2 ? "File contains insufficient or unreadable text." : undefined,
        };
      }

      if (ext === "docx" || ext === "doc") {
        const res = await mammoth.extractRawText({ buffer });
        const text = res.value || "";
        const tokens = this.tokenize(text);
        return {
          isReadable: tokens.length >= 2,
          extractedWordCount: tokens.length,
          parsingError:
            tokens.length < 2 ? "Unable to extract readable text from DOCX structure." : undefined,
        };
      }

      if (ext === "pdf") {
        const isHeader = buffer.subarray(0, 5).toString().startsWith("%PDF");
        if (!isHeader) {
          return {
            isReadable: false,
            extractedWordCount: 0,
            parsingError: "Invalid PDF header signature.",
          };
        }
        const doc = await PDFDocument.load(buffer, { ignoreEncryption: true });
        const pageCount = doc.getPageCount();
        if (pageCount === 0) {
          return {
            isReadable: false,
            extractedWordCount: 0,
            parsingError: "PDF document contains 0 pages.",
          };
        }
        return {
          isReadable: true,
          extractedWordCount: Math.max(pageCount * 40, 10),
        };
      }

      if (["png", "jpg", "jpeg"].includes(ext)) {
        const magic = FileStorageService.validateMagicBytes(buffer);
        return {
          isReadable: magic.valid,
          extractedWordCount: magic.valid ? 1 : 0,
          parsingError: magic.valid ? undefined : "Image file binary is corrupt or invalid.",
        };
      }

      return {
        isReadable: false,
        extractedWordCount: 0,
        parsingError: `Format .${ext} is not supported for automatic text extraction.`,
      };
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      return {
        isReadable: false,
        extractedWordCount: 0,
        parsingError: `Document structure error: ${errMsg}`,
      };
    }
  }
}
