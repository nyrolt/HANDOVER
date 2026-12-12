import { db } from "./db";
import { computeGrade, escapeCsvCell, type SpreadsheetRow, type User } from "@handover/shared";

export const MAX_CSV_IMPORT_ROWS = 500;

export { computeGrade, escapeCsvCell, type SpreadsheetRow };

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

export async function getSectionSpreadsheetRows(
  sectionId: string,
  actor: User,
): Promise<SpreadsheetRow[]> {
  const { section, students, marksList, groups } = await db.getSectionSpreadsheetBundle(
    sectionId,
    actor,
  );

  // O(N) Map indexes instead of O(N^2) nested .find()/.some() scans
  const marksByStudentId = new Map(marksList.map((m) => [m.studentId, m]));
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const groupByMemberId = new Map<string, (typeof groups)[number]>();
  for (const g of groups) {
    for (const member of g.members) {
      if (!groupByMemberId.has(member.studentId)) {
        groupByMemberId.set(member.studentId, g);
      }
    }
  }

  return students.map((student) => {
    const mark = marksByStudentId.get(student.id);
    const group =
      (student.projectGroupId ? groupById.get(student.projectGroupId) : undefined) ??
      groupByMemberId.get(student.id);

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

  const dataLines = lines.slice(1);
  if (dataLines.length > MAX_CSV_IMPORT_ROWS) {
    return {
      addedCount: 0,
      errors: [`CSV import exceeds the maximum limit of ${MAX_CSV_IMPORT_ROWS} rows per upload.`],
    };
  }

  const errors: string[] = [];
  const validRows: Array<{ rollNumber: string; name: string; email: string }> = [];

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

    validRows.push({ rollNumber: rollNo, name, email });
  }

  if (validRows.length === 0) {
    return { addedCount: 0, errors };
  }

  const { addedCount } = await db.bulkAddStudents(sectionId, validRows, actor);
  return { addedCount, errors };
}
