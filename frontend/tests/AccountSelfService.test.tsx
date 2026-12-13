import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const authApiMocks = vi.hoisted(() => ({
  listActiveSessions: vi.fn(),
  revokeSessionById: vi.fn(),
  logoutAllDevices: vi.fn(),
}));

vi.mock("@/services/auth", () => ({
  listActiveSessions: authApiMocks.listActiveSessions,
  revokeSessionById: authApiMocks.revokeSessionById,
  logoutAllDevices: authApiMocks.logoutAllDevices,
}));

import { AccountSessionsPanel } from "@/components/common/AccountSessionsPanel";
import { ToastProvider, toast } from "@/components/common/ToastProvider";

describe("P3-2 Account Self-Service & P3-1 Toast System", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("displays active server sessions, revokes individual sessions, and confirms Sign Out All Devices via Radix AlertDialog", async () => {
    authApiMocks.listActiveSessions.mockResolvedValue({
      success: true,
      data: [
        {
          id: "sess_current_1234567890",
          createdAt: "2026-12-13T08:00:00Z",
          expiresAt: "2026-12-20T08:00:00Z",
          isCurrent: true,
        },
        {
          id: "sess_other_9876543210",
          createdAt: "2026-12-12T10:00:00Z",
          expiresAt: "2026-12-19T10:00:00Z",
          isCurrent: false,
        },
      ],
    });
    authApiMocks.revokeSessionById.mockResolvedValue({
      success: true,
      revokedCurrent: false,
    });
    authApiMocks.logoutAllDevices.mockResolvedValue({
      success: true,
      revokedCount: 2,
    });

    const onSignedOutAll = vi.fn();
    render(
      <ToastProvider>
        <AccountSessionsPanel onSignedOutAll={onSignedOutAll} />
      </ToastProvider>,
    );

    expect(await screen.findByText(/Current session/i)).toBeInTheDocument();
    expect(screen.getByText(/sess_other_9876543/i)).toBeInTheDocument();

    // Revoke secondary session
    fireEvent.click(screen.getByRole("button", { name: /^Revoke$/i }));
    await waitFor(() => {
      expect(authApiMocks.revokeSessionById).toHaveBeenCalledWith("sess_other_9876543210");
    });

    // Open Sign Out All Devices Radix AlertDialog and confirm
    fireEvent.click(screen.getByRole("button", { name: /Sign Out All Devices/i }));
    const confirmBtn = await screen.findByRole("button", { name: /Sign Out All Devices/i });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(authApiMocks.logoutAllDevices).toHaveBeenCalledTimes(1);
      expect(onSignedOutAll).toHaveBeenCalledTimes(1);
    });
  });

  it("renders accessible status and alert toasts and dismisses them on click", async () => {
    function Trigger() {
      return (
        <div>
          <button type="button" onClick={() => toast.error("Save failed", "Network offline")}>
            Trigger Error Toast
          </button>
        </div>
      );
    }

    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Trigger Error Toast/i }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Save failed");
    expect(alert).toHaveTextContent("Network offline");

    fireEvent.click(screen.getByRole("button", { name: /Dismiss notification/i }));
    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });
});
