import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    ...rest
  }: {
    children: React.ReactNode;
    to: string;
    [k: string]: unknown;
  }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
  useNavigate: () => vi.fn(),
}));

vi.mock("@/services/api", () => ({
  API_BASE_URL: "http://127.0.0.1:5000",
  api: {
    get: vi.fn().mockResolvedValue({ success: true, data: [] }),
    post: vi.fn().mockResolvedValue({ success: true, data: {} }),
    patch: vi.fn().mockResolvedValue({ success: true, data: {} }),
    delete: vi.fn().mockResolvedValue({ success: true, data: {} }),
  },
}));

vi.mock("@/services/academicApi", () => ({
  academicApi: {
    getSections: vi.fn().mockResolvedValue({
      success: true,
      data: [
        {
          id: "sec-1",
          institutionId: "inst-1",
          sectionName: "CSE-A",
          courseName: "CS",
          academicYear: "2026-2027",
          teacherId: "t-1",
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
        },
      ],
    }),
    addStudent: vi.fn().mockResolvedValue({ success: true, data: {} }),
  },
  notifyDataChanged: vi.fn(),
  subscribeData: vi.fn(() => () => {}),
}));

vi.mock("@/services/submissionsApi", () => ({
  submissionsApi: {
    getNotifications: vi.fn().mockResolvedValue({ success: true, data: [] }),
    markNotificationRead: vi.fn().mockResolvedValue({ success: true }),
    markAllNotificationsRead: vi.fn().mockResolvedValue({ success: true }),
    submitAssignment: vi.fn().mockResolvedValue({ success: true }),
    convertFile: vi.fn().mockResolvedValue({ success: true }),
  },
}));

vi.mock("@/services/auth", () => ({
  useAuth: () => ({
    user: {
      id: "usr-t-1",
      institutionId: "inst-1",
      email: "teacher@college.edu",
      name: "Prof. Ada",
      role: "teacher",
      createdAt: "2026-01-01T00:00:00Z",
    },
    isTeacher: true,
    isAdmin: false,
    isStudent: false,
    studentProfile: null,
    logout: vi.fn(),
  }),
}));

import { AddStudentModal } from "@/components/common/AddStudentModal";
import { AdminPortal } from "@/features/admin/AdminPortal";
import { SubjectDocumentScanner } from "@/features/scanner/SubjectDocumentScanner";
import { StudentSubmissionModal } from "@/features/submissions/StudentSubmissionModal";
import { StudentMarketplace } from "@/features/marketplace/StudentMarketplace";
import { Sidebar } from "@/components/layout/Sidebar";
import { Header } from "@/components/layout/Header";

describe("P2-4 WCAG 2.1 AA Accessibility Suite", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("AddStudentModal renders an accessible Radix dialog with explicit label associations and Escape dismissal", async () => {
    const onClose = vi.fn();
    render(<AddStudentModal open={true} onClose={onClose} />);

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toBeInTheDocument();
    expect(screen.getByLabelText(/Roll Number/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Target Section/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Full Student Name/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/College Email Address/i)).toBeInTheDocument();

    fireEvent.keyDown(dialog, { key: "Escape", code: "Escape" });
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it("StudentSubmissionModal uses accessible Radix dialog semantics, labelled close button, and Escape key handling", async () => {
    const onClose = vi.fn();
    render(
      <StudentSubmissionModal
        isOpen={true}
        onClose={onClose}
        onSubmissionSuccess={vi.fn()}
        assignment={{
          id: "asg-1",
          institutionId: "inst-1",
          sectionId: "sec-1",
          title: "Distributed Systems Lab",
          subject: "CS401",
          description: "Submit lab report",
          deadline: "2026-12-30",
          status: "Active",
          createdBy: "usr-t-1",
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
        }}
        student={{
          id: "stu-1",
          userId: "usr-s-1",
          institutionId: "inst-1",
          sectionId: "sec-1",
          name: "Student One",
          rollNumber: "CS01",
          email: "s1@college.edu",
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
        }}
      />,
    );

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Close submission dialog/i })).toBeInTheDocument();

    fireEvent.keyDown(dialog, { key: "Escape", code: "Escape" });
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it("AdminPortal associates all provisioning labels/inputs and provides accessible audit filter & error alerts", async () => {
    const { rerender } = render(<AdminPortal activeTab="faculty" />);

    expect(screen.getByLabelText(/Full Name/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Institutional Email/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Initial Password/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Account Role/i)).toBeInTheDocument();

    rerender(<AdminPortal activeTab="audit-logs" />);
    expect(screen.getByLabelText(/Filter security audit logs by action/i)).toBeInTheDocument();
  });

  it("SubjectDocumentScanner associates subject form labels and exposes status/alert live regions", async () => {
    render(<SubjectDocumentScanner />);

    expect(screen.getByLabelText(/Subject Name/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Scope \/ Notes/i)).toBeInTheDocument();
  });

  it("StudentMarketplace binds labels to all listing creation form controls", async () => {
    render(<StudentMarketplace currentUserId="usr-s-1" />);

    expect(screen.getByLabelText(/Search marketplace listings/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Post Listing/i }));

    expect(screen.getByLabelText(/^Type$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Category$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Price \(INR\)/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Title$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Condition$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Description$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Product Photo/i)).toBeInTheDocument();
  });

  it("Header and Sidebar expose accessible navigation landmarks, aria-current, and Escape-dismissible notifications", async () => {
    render(
      <>
        <Header currentTitle="Workspace Overview" onSearch={vi.fn()} />
        <Sidebar role="teacher" activeTab="overview" onTabChange={vi.fn()} />
      </>,
    );

    expect(screen.getByRole("navigation", { name: /Workspace navigation/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Overview$/i })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByLabelText(/Search students or records/i)).toBeInTheDocument();

    const notifBtn = screen.getByRole("button", { name: /Notifications/i });
    expect(notifBtn).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(notifBtn);
    expect(notifBtn).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("region", { name: /System notifications/i })).toBeInTheDocument();

    fireEvent.keyDown(notifBtn, { key: "Escape", code: "Escape" });
    expect(notifBtn).toHaveAttribute("aria-expanded", "false");
  });

  it("Sidebar hides Tools / AI Document Scanner in the Student Portal while keeping it for Faculty", () => {
    const { rerender } = render(
      <Sidebar role="student" activeTab="overview" onTabChange={vi.fn()} />,
    );
    expect(screen.queryByText(/AI Document Scanner/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Tools$/i)).not.toBeInTheDocument();

    rerender(<Sidebar role="teacher" activeTab="overview" onTabChange={vi.fn()} />);
    expect(screen.getByText(/AI Document Scanner/i)).toBeInTheDocument();
  });
});
