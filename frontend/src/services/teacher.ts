import type { Section } from "@/types";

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

  const blob = new Blob([csvRows.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.setAttribute("href", url);
  const filename = section?.sectionName
    ? `${section.sectionName.replace(/\s+/g, "_")}_Marksheet.csv`
    : "Section_Marksheet.csv";
  link.setAttribute("download", filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
