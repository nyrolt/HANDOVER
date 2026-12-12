import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { StudentSpreadsheet } from "@/features/roster/StudentSpreadsheet";
import { academicApi } from "@/services/academicApi";

vi.mock("@/services/academicApi", () => ({
  academicApi: {
    getSections: vi.fn(),
    getSectionStudents: vi.fn(),
    updateStudentMarks: vi.fn(),
  },
  notifyDataChanged: vi.fn(),
  subscribeData: vi.fn(() => () => {}),
}));

describe("StudentSpreadsheet", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(academicApi.getSections).mockResolvedValue({
      success: true,
      data: [
        {
          id: "sec-a",
          institutionId: "inst-1",
          sectionName: "CSE-A",
          courseName: "CS",
          academicYear: "2026",
          teacherId: "tea-1",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
    });
    vi.mocked(academicApi.getSectionStudents).mockResolvedValue({
      success: true,
      data: [
        {
          studentId: "stu-1",
          rollNumber: "CS001",
          name: "Ananya Sharma",
          email: "ananya@college.edu",
          sectionId: "sec-a",
          sectionName: "CSE-A",
          internalMarks: 18,
          labRecordMarks: 19,
          practicalMarks: 17,
          projectMarks: 18,
          assignmentMarks: 0,
          total: 72,
          maxTotal: 80,
          grade: "O",
          projectGroupName: "Unassigned",
        },
        {
          studentId: "stu-2",
          rollNumber: "CS002",
          name: "Marcus Brody",
          email: "marcus@college.edu",
          sectionId: "sec-a",
          sectionName: "CSE-A",
          internalMarks: 14,
          labRecordMarks: 15,
          practicalMarks: 14,
          projectMarks: 15,
          assignmentMarks: 0,
          total: 58,
          maxTotal: 80,
          grade: "A",
          projectGroupName: "Unassigned",
        },
      ],
    });
    vi.mocked(academicApi.updateStudentMarks).mockResolvedValue({
      success: true,
      data: {
        id: "m1",
        institutionId: "inst-1",
        sectionId: "sec-a",
        studentId: "stu-1",
        internalMarks: 19,
        labRecordMarks: 19,
        practicalMarks: 17,
        projectMarks: 18,
        assignmentMarks: 0,
        total: 73,
        maxTotal: 80,
        updatedBy: "tea-1",
        updatedAt: "2026-01-01T00:00:00Z",
      },
    });
  });

  it("filters visible students when externalSearchQuery is updated from Header", async () => {
    const { rerender } = render(
      <StudentSpreadsheet initialSectionId="sec-a" externalSearchQuery="" />,
    );

    await waitFor(() => {
      expect(screen.getByText("Ananya Sharma")).toBeInTheDocument();
      expect(screen.getByText("Marcus Brody")).toBeInTheDocument();
    });

    rerender(<StudentSpreadsheet initialSectionId="sec-a" externalSearchQuery="Marcus" />);

    expect(screen.queryByText("Ananya Sharma")).not.toBeInTheDocument();
    expect(screen.getByText("Marcus Brody")).toBeInTheDocument();
  });

  it("deduplicates Enter + Blur commit so updateStudentMarks is only called once", async () => {
    render(<StudentSpreadsheet initialSectionId="sec-a" />);

    await waitFor(() => {
      expect(screen.getByText("Ananya Sharma")).toBeInTheDocument();
    });

    // Click Ananya's internalMarks cell (18) to enter edit mode
    const cellButton = screen.getAllByText("18")[0];
    expect(cellButton).toBeDefined();
    fireEvent.click(cellButton!);

    const input = screen.getByDisplayValue("18");
    fireEvent.change(input, { target: { value: "19" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.blur(input);

    await waitFor(() => {
      expect(academicApi.updateStudentMarks).toHaveBeenCalledTimes(1);
    });
    expect(academicApi.updateStudentMarks).toHaveBeenCalledWith("stu-1", { internalMarks: 19 });
  });
});
