import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { AssignmentManager } from "@/features/submissions/AssignmentManager";
import { TeacherAnnouncements } from "@/features/announcements/TeacherAnnouncements";
import { academicApi } from "@/services/academicApi";
import { submissionsApi } from "@/services/submissionsApi";

vi.mock("@/services/academicApi", () => ({
  academicApi: {
    getSections: vi.fn(),
    getSectionStudents: vi.fn(),
    getTeacherDashboardStats: vi.fn().mockResolvedValue({
      success: true,
      data: {
        totalSections: 1,
        totalStudents: 0,
        activeAssignments: 1,
        projectGroups: 0,
        pendingApprovals: 0,
        sectionStudentCounts: { "sec-1": 0 },
      },
    }),
    getTeacherAssignments: vi.fn(),
    deleteAssignment: vi.fn(),
    getTeacherAnnouncements: vi.fn(),
    deleteAnnouncement: vi.fn(),
  },
  notifyDataChanged: vi.fn(),
  subscribeData: vi.fn(() => () => {}),
}));

vi.mock("@/services/submissionsApi", () => ({
  submissionsApi: {
    getSubmissions: vi.fn(),
  },
}));

describe("Error banner visibility when lists are non-empty", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("displays AssignmentManager error banner even when assignments exist", async () => {
    vi.mocked(academicApi.getSections).mockResolvedValue({
      success: true,
      data: [
        {
          id: "sec-1",
          institutionId: "inst-1",
          sectionName: "CSE-A",
          courseName: "CS",
          academicYear: "2026",
          teacherId: "tea-1",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
    });
    vi.mocked(academicApi.getSectionStudents).mockResolvedValue({ success: true, data: [] });
    vi.mocked(submissionsApi.getSubmissions).mockResolvedValue({ success: true, data: [] });
    vi.mocked(academicApi.getTeacherAssignments).mockResolvedValue({
      success: true,
      data: [
        {
          id: "asg-1",
          institutionId: "inst-1",
          sectionId: "sec-1",
          title: "Distributed Lab 1",
          subject: "Distributed Systems",
          description: "Build Raft",
          deadline: "2026-12-31",
          status: "Active",
          createdBy: "tea-1",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
    });
    vi.mocked(academicApi.deleteAssignment).mockResolvedValue({
      success: false,
      error: "Cannot delete active assignment right now.",
    });

    render(<AssignmentManager />);

    await waitFor(() => {
      expect(screen.getByText("Distributed Lab 1")).toBeInTheDocument();
    });

    const deleteBtn = screen.getByRole("button", { name: /delete/i });
    fireEvent.click(deleteBtn);

    const confirmBtn = await screen.findByRole("button", { name: /Delete Assignment/i });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Cannot delete active assignment right now.",
      );
    });
  });

  it("displays TeacherAnnouncements error banner even when announcements exist", async () => {
    vi.mocked(academicApi.getSections).mockResolvedValue({
      success: true,
      data: [
        {
          id: "sec-1",
          institutionId: "inst-1",
          sectionName: "CSE-A",
          courseName: "CS",
          academicYear: "2026",
          teacherId: "tea-1",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
    });
    vi.mocked(academicApi.getTeacherAnnouncements).mockResolvedValue({
      success: true,
      data: [
        {
          id: "ann-1",
          institutionId: "inst-1",
          sectionId: "sec-1",
          title: "Midterm Schedule",
          message: "Room 204 at 10 AM",
          teacherName: "Dr. Vance",
          priority: "important",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
    });
    vi.mocked(academicApi.deleteAnnouncement).mockResolvedValue({
      success: false,
      error: "Delete announcement permission denied.",
    });

    render(<TeacherAnnouncements />);

    await waitFor(() => {
      expect(screen.getByText("Midterm Schedule")).toBeInTheDocument();
    });

    const deleteBtn = screen.getByTitle("Delete notice");
    fireEvent.click(deleteBtn);

    const confirmBtn = await screen.findByRole("button", { name: /Delete Announcement/i });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Delete announcement permission denied.");
    });
  });
});
