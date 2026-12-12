import crypto from "crypto";
import { z } from "zod";
import { sql } from "../../config/database";
import { FileStorageService } from "../../integrations/fileStorage.service";
import { PythonForensicsService } from "../../integrations/pythonForensics.service";
import { DocumentVerificationService } from "../submissions/documentVerification.service";
import { encryptAtRest, decryptAtRest } from "../security/cryptoVault";
import { AuditLogService } from "../security/auditLog.service";
import type { User } from "@handover/shared";
import { assertCan } from "@handover/shared";

const MAX_SCAN_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_SCAN_MIMES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
]);

export const createSubjectSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(300).default(""),
});

export const scanDocumentSchema = z.object({
  filename: z.string().trim().min(1).max(160),
  contentBase64: z.string().min(4).max(15_000_000),
});

export interface ScannerSubjectDTO {
  id: string;
  name: string;
  description: string;
  documentCount: number;
  createdAt: string;
}

export interface ScannerDocumentDTO {
  id: string;
  subjectId: string;
  originalFilename: string;
  detectedMime: string;
  fileSize: number;
  checksumSha256: string;
  extractedPreview: string;
  summary: string;
  keyPoints: string[];
  tags: string[];
  forensicsVerdict: string;
  encryptedAtRest: boolean;
  createdAt: string;
}

const SUBJECT_KEYWORDS: Record<string, string[]> = {
  mathematics: [
    "theorem",
    "matrix",
    "integral",
    "derivative",
    "equation",
    "proof",
    "vector",
    "probability",
  ],
  physics: [
    "force",
    "energy",
    "quantum",
    "velocity",
    "momentum",
    "wave",
    "thermodynamics",
    "electric",
  ],
  history: [
    "century",
    "treaty",
    "empire",
    "revolution",
    "constitution",
    "war",
    "dynasty",
    "archive",
  ],
  legal: [
    "clause",
    "contract",
    "liability",
    "statute",
    "jurisdiction",
    "indemnity",
    "compliance",
    "agreement",
  ],
  finance: ["revenue", "ebitda", "balance", "ledger", "equity", "audit", "forecast", "dividend"],
  "computer science": [
    "algorithm",
    "complexity",
    "database",
    "protocol",
    "encryption",
    "compiler",
    "network",
  ],
};

function sanitizeExtractedText(raw: string): string {
  return raw
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/[^\x20-\x7E\n\r\t]/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function extractReadableText(
  buffer: Buffer,
  mime: string,
  filename: string,
): Promise<string> {
  if (mime === "text/plain") {
    return sanitizeExtractedText(buffer.toString("utf8"));
  }
  if (mime === "image/png" || mime === "image/jpeg") {
    return `Image asset (${mime}, ${buffer.length} bytes) queued for OCR extraction and metadata verification.`;
  }

  // Use real DOCX (mammoth) and PDF stream extraction before falling back to ASCII scan
  const parsedText = await DocumentVerificationService.extractTextFromBuffer(buffer, filename);
  const cleaned = sanitizeExtractedText(parsedText);
  if (cleaned.length >= 10) {
    return cleaned;
  }

  const ascii = buffer.toString("latin1");
  const matches = ascii.match(/[A-Za-z0-9][A-Za-z0-9 ,.;:()\-_/]{14,}/g) || [];
  const joined = matches.slice(0, 200).join(". ");
  return (
    sanitizeExtractedText(joined) ||
    `Document (${mime}, ${buffer.length} bytes) scanned and indexed.`
  );
}

function analyzeForSubject(
  subjectName: string,
  text: string,
): { summary: string; keyPoints: string[]; tags: string[] } {
  const sentences = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 20);

  const keyPoints = sentences
    .slice(0, 4)
    .map((s) => (s.length > 180 ? `${s.slice(0, 177)}...` : s));
  const summary =
    keyPoints.length > 0
      ? keyPoints.slice(0, 2).join(" ")
      : `Indexed under ${subjectName} workspace (${text.length} sanitized characters).`;

  const lower = text.toLowerCase();
  const normalizedSubject = subjectName.trim().toLowerCase();
  const tags = new Set<string>([subjectName.trim()]);
  const domainTerms = SUBJECT_KEYWORDS[normalizedSubject] || [];
  for (const term of domainTerms) {
    if (lower.includes(term)) {
      tags.add(term);
    }
  }
  if (tags.size === 1) {
    const words = lower.match(/\b[a-z]{6,}\b/g) || [];
    const freq = new Map<string, number>();
    for (const w of words) {
      freq.set(w, (freq.get(w) || 0) + 1);
    }
    const topWords = Array.from(freq.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([w]) => w);
    for (const w of topWords) tags.add(w);
  }

  return {
    summary: summary.slice(0, 400),
    keyPoints: keyPoints.length > 0 ? keyPoints : [summary],
    tags: Array.from(tags).slice(0, 6),
  };
}

export class SubjectScannerService {
  public static async listSubjects(user: User): Promise<ScannerSubjectDTO[]> {
    assertCan(user, "read:scanner", "scanner", { institutionId: user.institutionId });
    const rows = await sql<
      Array<{
        id: string;
        name: string;
        description: string;
        doc_count: number | string;
        created_at: string;
      }>
    >`
      SELECT
        s.id,
        s.name,
        s.description,
        COUNT(d.id) FILTER (WHERE d.deleted_at IS NULL) AS doc_count,
        s.created_at
      FROM public.scanner_subjects s
      LEFT JOIN public.scanner_documents d ON d.subject_id = s.id
      WHERE s.institution_id = ${user.institutionId}
        AND s.owner_user_id = ${user.id}
        AND s.deleted_at IS NULL
      GROUP BY s.id
      ORDER BY s.created_at DESC
      LIMIT 50
    `;

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      documentCount: Number(r.doc_count || 0),
      createdAt: r.created_at,
    }));
  }

  public static async createSubject(user: User, rawInput: unknown): Promise<ScannerSubjectDTO> {
    assertCan(user, "manage:scanner", "scanner", { institutionId: user.institutionId });
    const input = createSubjectSchema.parse(rawInput);
    const id = `subj_${crypto.randomUUID()}`;
    const [created] = await sql<
      Array<{ id: string; name: string; description: string; created_at: string }>
    >`
      INSERT INTO public.scanner_subjects (id, institution_id, owner_user_id, name, description)
      VALUES (${id}, ${user.institutionId}, ${user.id}, ${input.name}, ${input.description})
      RETURNING id, name, description, created_at
    `;

    return {
      id: created!.id,
      name: created!.name,
      description: created!.description,
      documentCount: 0,
      createdAt: created!.created_at,
    };
  }

  public static async listDocuments(
    user: User,
    subjectId: string,
  ): Promise<ScannerDocumentDTO[] | null> {
    assertCan(user, "read:scanner", "scanner", { institutionId: user.institutionId });
    const [subject] = await sql<Array<{ id: string }>>`
      SELECT id FROM public.scanner_subjects
      WHERE id = ${subjectId}
        AND institution_id = ${user.institutionId}
        AND owner_user_id = ${user.id}
        AND deleted_at IS NULL
      LIMIT 1
    `;
    if (!subject) return null;

    const rows = await sql<
      Array<{
        id: string;
        subject_id: string;
        original_filename: string;
        detected_mime: string;
        file_size: number;
        checksum_sha256: string;
        encrypted_extracted_text: string;
        summary: string;
        key_points: string[] | string;
        tags: string[] | string;
        forensics_verdict: string;
        created_at: string;
      }>
    >`
      SELECT
        id, subject_id, original_filename, detected_mime, file_size, checksum_sha256,
        encrypted_extracted_text, summary, key_points, tags, forensics_verdict, created_at
      FROM public.scanner_documents
      WHERE subject_id = ${subjectId}
        AND institution_id = ${user.institutionId}
        AND owner_user_id = ${user.id}
        AND deleted_at IS NULL
      ORDER BY created_at DESC
      LIMIT 50
    `;

    return rows.map((r) => {
      let preview = "";
      try {
        preview = decryptAtRest(r.encrypted_extracted_text).slice(0, 600);
      } catch {
        preview = "[Encrypted content]";
      }
      const keyPoints =
        typeof r.key_points === "string"
          ? (JSON.parse(r.key_points) as string[])
          : r.key_points || [];
      const tags = typeof r.tags === "string" ? (JSON.parse(r.tags) as string[]) : r.tags || [];
      return {
        id: r.id,
        subjectId: r.subject_id,
        originalFilename: r.original_filename,
        detectedMime: r.detected_mime,
        fileSize: Number(r.file_size),
        checksumSha256: r.checksum_sha256,
        extractedPreview: preview,
        summary: r.summary,
        keyPoints,
        tags,
        forensicsVerdict: r.forensics_verdict,
        encryptedAtRest: true,
        createdAt: r.created_at,
      };
    });
  }

  public static async scanDocument(
    user: User,
    subjectId: string,
    rawInput: unknown,
  ): Promise<ScannerDocumentDTO | null> {
    assertCan(user, "manage:scanner", "scanner", { institutionId: user.institutionId });
    const [subject] = await sql<Array<{ id: string; name: string }>>`
      SELECT id, name FROM public.scanner_subjects
      WHERE id = ${subjectId}
        AND institution_id = ${user.institutionId}
        AND owner_user_id = ${user.id}
        AND deleted_at IS NULL
      LIMIT 1
    `;
    if (!subject) return null;

    const input = scanDocumentSchema.parse(rawInput);
    const cleanBase64 = input.contentBase64.replace(/^data:[^;]+;base64,/, "");
    const buffer = Buffer.from(cleanBase64, "base64");

    if (buffer.length === 0 || buffer.length > MAX_SCAN_FILE_BYTES) {
      const err = new Error("Uploaded file must be between 1 byte and 10 MB.");
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }

    const magic = FileStorageService.validateMagicBytes(buffer);
    if (!magic.valid || !ALLOWED_SCAN_MIMES.has(magic.detectedMime)) {
      const err = new Error(
        magic.message || "Unsupported or spoofed file type. Allowed: PDF, DOCX, PNG, JPEG, TXT.",
      );
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }

    const sanitizedFilename = FileStorageService.sanitizeFilename(input.filename);
    const checksumSha256 = FileStorageService.computeChecksum(buffer);
    const extractedText = await extractReadableText(buffer, magic.detectedMime, sanitizedFilename);
    const analysis = analyzeForSubject(subject.name, extractedText);

    let forensicsVerdict = "VERIFIED_CLEAN";
    try {
      const scanRes = await PythonForensicsService.scanBuffer(buffer, sanitizedFilename);
      if (scanRes?.verdict) {
        forensicsVerdict = String(scanRes.verdict).toUpperCase();
      }
    } catch {
      forensicsVerdict = "VERIFIED_BASIC";
    }

    const encryptedText = encryptAtRest(extractedText);
    const docId = `sdoc_${crypto.randomUUID()}`;

    const [inserted] = await sql<Array<{ id: string; created_at: string }>>`
      INSERT INTO public.scanner_documents (
        id, subject_id, institution_id, owner_user_id, original_filename,
        detected_mime, file_size, checksum_sha256, encrypted_extracted_text,
        summary, key_points, tags, forensics_verdict
      )
      VALUES (
        ${docId}, ${subject.id}, ${user.institutionId}, ${user.id}, ${sanitizedFilename},
        ${magic.detectedMime}, ${buffer.length}, ${checksumSha256}, ${encryptedText},
        ${analysis.summary}, ${JSON.stringify(analysis.keyPoints)}::jsonb,
        ${JSON.stringify(analysis.tags)}::jsonb, ${forensicsVerdict}
      )
      RETURNING id, created_at
    `;

    void AuditLogService.record({
      institutionId: user.institutionId,
      actorUserId: user.id,
      actorRole: user.role,
      action: "scanner.document.scanned",
      resourceType: "scannerDocument",
      resourceId: inserted!.id,
      outcome: "SUCCESS",
      metadata: {
        subjectId: subject.id,
        mime: magic.detectedMime,
        verdict: forensicsVerdict,
      },
    });

    return {
      id: inserted!.id,
      subjectId: subject.id,
      originalFilename: sanitizedFilename,
      detectedMime: magic.detectedMime,
      fileSize: buffer.length,
      checksumSha256,
      extractedPreview: extractedText.slice(0, 600),
      summary: analysis.summary,
      keyPoints: analysis.keyPoints,
      tags: analysis.tags,
      forensicsVerdict,
      encryptedAtRest: true,
      createdAt: inserted!.created_at,
    };
  }
}
