import { db } from "./db";
import type { Section, User } from "../models/types";

export interface SpreadsheetRow {
  studentId: string;
  rollNumber: string;
  name: string;
  email: string;
  sectionId: string;
  sectionName: string;
  projectGroupName: string;
  internalMarks: number;
  labRecordMarks: number;
  practicalMarks: number;
  projectMarks: number;
  assignmentMarks: number;
  total: number;
  maxTotal: number;
  grade: string;
}

/**
 * Sanitizes a CSV cell against Excel/Sheets formula injection and escapes double quotes.
 */
export function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = String(value ?? "");
  const neutralized = /^[\t\r=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

/**
 * Quote-aware RFC-4180 CSV row parser (handles commas inside quoted fields & escaped "").
 */
function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

export function computeGrade(total: number, maxTotal = 80): string {
  const pct = (total / maxTotal) * 100;
  if (pct >= 90) return "O (Outstanding)";
  if (pct >= 80) return "A+ (Excellent)";
  if (pct >= 70) return "A (Very Good)";
  if (pct >= 60) return "B+ (Good)";
  if (pct >= 50) return "B (Above Average)";
  if (pct >= 40) return "C (Pass)";
  return "F (Fail)";
}

export async function getSectionSpreadsheetRows(
  sectionId: string,
  actor: User,
): Promise<SpreadsheetRow[]> {
  const section = await db.assertSectionAccess(sectionId, actor);
  const [students, marksList, groups] = await Promise.all([
    db.getStudents(sectionId, actor),
    db.getMarks(sectionId, actor),
    db.getProjectGroups(actor, sectionId),
  ]);

  return students.map((student) => {
    const mark = marksList.find((m) => m.studentId === student.id);
    const group = groups.find(
      (g) => g.id === student.projectGroupId || g.members.some((m) => m.studentId === student.id),
    );

    const internal = mark?.internalMarks ?? 0;
    const lab = mark?.labRecordMarks ?? 0;
    const practical = mark?.practicalMarks ?? 0;
    const project = mark?.projectMarks ?? 0;
    const assignment = mark?.assignmentMarks ?? 0;
    const total = internal + lab + practical + project;
    const maxTotal = mark?.maxTotal ?? 80;

    return {
      studentId: student.id,
      rollNumber: student.rollNumber,
      name: student.name,
      email: student.email,
      sectionId: student.sectionId,
      sectionName: section.sectionName || "General",
      projectGroupName: group?.groupName || "Unassigned",
      internalMarks: internal,
      labRecordMarks: lab,
      practicalMarks: practical,
      projectMarks: project,
      assignmentMarks: assignment,
      total,
      maxTotal,
      grade: computeGrade(total, maxTotal),
    };
  });
}

export async function generateSectionMarksCSV(sectionId: string, actor: User): Promise<string> {
  const rows = await getSectionSpreadsheetRows(sectionId, actor);
  const headers = [
    "Roll No",
    "Student Name",
    "Email",
    "Section",
    "Project Group",
    "Internal (/20)",
    "Lab (/20)",
    "Practical (/20)",
    "Project (/20)",
    "Total (/80)",
    "Grade",
  ];

  const csvRows = [headers.join(",")];
  rows.forEach((r) => {
    const line = [
      escapeCsvCell(r.rollNumber),
      escapeCsvCell(r.name),
      escapeCsvCell(r.email),
      escapeCsvCell(r.sectionName),
      escapeCsvCell(r.projectGroupName),
      r.internalMarks,
      r.labRecordMarks,
      r.practicalMarks,
      r.projectMarks,
      r.total,
      escapeCsvCell(r.grade),
    ];
    csvRows.push(line.join(","));
  });

  return csvRows.join("\n");
}

interface BrowserDocument {
  createElement(tagName: string): {
    setAttribute(name: string, value: string): void;
    click(): void;
  };
  body: {
    appendChild(child: unknown): unknown;
    removeChild(child: unknown): unknown;
  };
}

export function exportToCSV(section: Section | undefined, rows: SpreadsheetRow[]): void {
  const headers = [
    "Roll No",
    "Student Name",
    "Email",
    "Section",
    "Project Group",
    "Internal (/20)",
    "Lab (/20)",
    "Practical (/20)",
    "Project (/20)",
    "Total (/80)",
    "Grade",
  ];

  const csvRows = [headers.join(",")];

  rows.forEach((r) => {
    const line = [
      escapeCsvCell(r.rollNumber),
      escapeCsvCell(r.name),
      escapeCsvCell(r.email),
      escapeCsvCell(r.sectionName),
      escapeCsvCell(r.projectGroupName),
      r.internalMarks,
      r.labRecordMarks,
      r.practicalMarks,
      r.projectMarks,
      r.total,
      escapeCsvCell(r.grade),
    ];
    csvRows.push(line.join(","));
  });

  const globalObj = globalThis as unknown as { document?: BrowserDocument };
  if (typeof globalObj.document !== "undefined") {
    const doc = globalObj.document;
    const blob = new Blob([csvRows.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = doc.createElement("a");
    link.setAttribute("href", url);
    const filename = section?.sectionName
      ? `${section.sectionName.replace(/\s+/g, "_")}_Marksheet.csv`
      : "Section_Marksheet.csv";
    link.setAttribute("download", filename);
    doc.body.appendChild(link);
    link.click();
    doc.body.removeChild(link);
    URL.revokeObjectURL(url);
  }
}

export async function parseAndImportCSV(
  csvText: string,
  sectionId: string,
  actor: User,
): Promise<{ addedCount: number; errors: string[] }> {
  await db.assertSectionAccess(sectionId, actor);

  const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length <= 1 || !lines[0]) {
    return { addedCount: 0, errors: ["CSV file is empty or missing data rows."] };
  }

  const existingStudents = await db.getStudents(sectionId, actor);
  const existingRolls = new Set(existingStudents.map((s) => s.rollNumber.toLowerCase()));
  const existingEmails = new Set(existingStudents.map((s) => s.email.toLowerCase()));

  const dataLines = lines.slice(1);
  let addedCount = 0;
  const errors: string[] = [];

  const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  for (let idx = 0; idx < dataLines.length; idx++) {
    const line = dataLines[idx]!;
    const parts = parseCsvLine(line);
    if (parts.length < 2) continue;

    const rollNo = (parts[0] || "").trim();
    const name = (parts[1] || "").trim();
    if (!rollNo || !name || name.length < 2) {
      errors.push(`Row ${idx + 2}: Missing roll number or valid student name.`);
      continue;
    }

    const email = (parts[2] || "").trim().toLowerCase();
    if (!email || !EMAIL_REGEX.test(email)) {
      errors.push(`Row ${idx + 2}: Valid student email is required.`);
      continue;
    }

    if (existingRolls.has(rollNo.toLowerCase()) || existingEmails.has(email)) {
      continue;
    }

    try {
      await db.addStudent(
        {
          rollNumber: rollNo,
          name,
          email,
          sectionId,
        },
        actor,
      );
      existingRolls.add(rollNo.toLowerCase());
      existingEmails.add(email);
      addedCount++;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Import error";
      errors.push(`Row ${idx + 2}: ${msg}`);
    }
  }

  return { addedCount, errors };
}
