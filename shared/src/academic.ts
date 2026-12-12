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

export function computeGrade(total: number, maxTotal = 80): string {
  const pct = maxTotal > 0 ? (total / maxTotal) * 100 : 0;
  if (pct >= 90) return "O (Outstanding)";
  if (pct >= 80) return "A+ (Excellent)";
  if (pct >= 70) return "A (Very Good)";
  if (pct >= 60) return "B+ (Good)";
  if (pct >= 50) return "B (Above Average)";
  if (pct >= 40) return "C (Pass)";
  return "F (Fail)";
}
