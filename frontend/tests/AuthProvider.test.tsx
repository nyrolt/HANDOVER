import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, act } from "@testing-library/react";

const authMocks = vi.hoisted(() => ({
  unauthorizedHandler: null as ((status: number, path: string) => void) | null,
}));

vi.mock("@/services/api", () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
  },
  clearCsrfToken: vi.fn(),
  setCsrfToken: vi.fn(),
  onUnauthorizedResponse: vi.fn((cb: (status: number, path: string) => void) => {
    authMocks.unauthorizedHandler = cb;
    return () => {
      authMocks.unauthorizedHandler = null;
    };
  }),
}));

import { api, clearCsrfToken } from "@/services/api";
import { bootstrapSession, useAuth } from "@/services/auth";

function AuthHarness() {
  const { user, isLoading, isAdmin, sessionExpiredMessage, logout } = useAuth();
  if (isLoading) return <div>Loading session</div>;
  return (
    <div>
      <div data-testid="auth-user">{user ? `${user.name} (${user.role})` : "Anonymous"}</div>
      <div data-testid="auth-admin">{isAdmin ? "yes" : "no"}</div>
      {sessionExpiredMessage && <div role="alert">{sessionExpiredMessage}</div>}
      <button type="button" onClick={() => void logout()}>
        Sign Out
      </button>
    </div>
  );
}

describe("Auth session hook & lifecycle (AuthProvider / useAuth)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("restores authenticated session via /api/auth/me, handles 401 expiry, and resets state on logout", async () => {
    vi.mocked(api.get).mockImplementation(async (path: string) => {
      if (path === "/api/auth/me") {
        return {
          success: true,
          data: {
            user: {
              id: "usr-adm-1",
              institutionId: "inst-college-1",
              email: "admin@college.edu",
              name: "Campus Admin",
              role: "admin",
              createdAt: "2026-01-01T00:00:00Z",
            },
          },
        };
      }
      if (path === "/api/auth/csrf") {
        return { success: true, data: { csrfToken: "csrf-123" } };
      }
      return { success: false };
    });
    vi.mocked(api.post).mockResolvedValue({ success: true });

    render(<AuthHarness />);
    await act(async () => {
      await bootstrapSession(true);
    });

    await waitFor(() => {
      expect(screen.getByTestId("auth-user")).toHaveTextContent("Campus Admin (admin)");
      expect(screen.getByTestId("auth-admin")).toHaveTextContent("yes");
    });

    // Simulate 401 expiry on an authenticated API call
    act(() => {
      authMocks.unauthorizedHandler?.(401, "/api/admin/faculty");
    });

    await waitFor(() => {
      expect(screen.getByTestId("auth-user")).toHaveTextContent("Anonymous");
      expect(screen.getByRole("alert")).toHaveTextContent(/session has expired/i);
    });
    expect(clearCsrfToken).toHaveBeenCalled();

    // Restore and test explicit logout
    await act(async () => {
      await bootstrapSession(true);
    });
    await waitFor(() => {
      expect(screen.getByTestId("auth-user")).toHaveTextContent("Campus Admin (admin)");
    });

    fireEvent.click(screen.getByText("Sign Out"));
    await waitFor(() => {
      expect(screen.getByTestId("auth-user")).toHaveTextContent("Anonymous");
    });
    expect(api.post).toHaveBeenCalledWith("/api/auth/logout", {}, { skipAuthExpiryNotify: true });
  });
});
