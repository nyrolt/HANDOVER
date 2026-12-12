import { computeGrade, escapeCsvCell, type Section, type SpreadsheetRow } from "@handover/shared";

export { computeGrade, escapeCsvCell, type SpreadsheetRow };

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
