import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { AdminPortal } from "@/features/admin/AdminPortal";
import { api } from "@/services/api";

vi.mock("@/services/api", () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

describe("AdminPortal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("loads and renders institutional faculty directory on the faculty tab", async () => {
    vi.mocked(api.get).mockResolvedValueOnce({
      success: true,
      data: [
        {
          id: "usr-tea-1",
          institutionId: "inst-college-1",
          email: "e.vance@university.edu",
          name: "Dr. Eleanor Vance",
          role: "teacher",
          emailVerifiedAt: "2026-01-01T00:00:00Z",
          createdAt: "2026-01-01T00:00:00Z",
        },
      ],
    });

    render(<AdminPortal activeTab="faculty" />);

    await waitFor(() => {
      expect(screen.getByText("Dr. Eleanor Vance")).toBeInTheDocument();
    });
    expect(screen.getByText("e.vance@university.edu")).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith("/api/admin/faculty");
  });

  it("loads and renders security audit logs on the audit-logs tab", async () => {
    vi.mocked(api.get).mockResolvedValueOnce({
      success: true,
      data: [
        {
          id: "audit-1",
          institutionId: "inst-college-1",
          actorUserId: "usr-adm-1",
          actorRole: "admin",
          action: "admin.faculty.provisioned",
          resourceType: "user",
          resourceId: "usr-tea-2",
          outcome: "SUCCESS",
          ipAddress: "127.0.0.1",
          metadata: { email: "new.prof@university.edu" },
          createdAt: "2026-01-02T10:00:00Z",
        },
      ],
    });

    render(<AdminPortal activeTab="audit-logs" />);

    await waitFor(() => {
      expect(screen.getByText("admin.faculty.provisioned")).toBeInTheDocument();
    });
    expect(screen.getByText("SUCCESS")).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledWith("/api/admin/audit-logs", {
      params: { limit: "50", offset: "0" },
    });
  });
});
