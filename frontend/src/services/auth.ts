import { useState, useEffect, useCallback } from "react";
import type { User, Student } from "@/types";
import { api, clearCsrfToken, onUnauthorizedResponse, setCsrfToken } from "./api";

export interface AuthSession {
  user: User;
  studentProfile?: Student | null;
}

export interface AuthResult {
  success: boolean;
  user?: User;
  studentProfile?: Student | null;
  requiresEmailVerification?: boolean;
  status?: number;
  error?: string;
}

interface AuthSnapshot {
  user: User | null;
  studentProfile: Student | null;
  isLoading: boolean;
  initialized: boolean;
  sessionExpiredMessage: string | null;
}

const LEGACY_KEYS = [
  "college_mgmt_session_v1",
  "college_mgmt_db_v3",
  "college_mgmt_db_v2",
  "college_mgmt_db_v1",
];

function scrubLegacyBrowserStorage(): void {
  if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
    return;
  }
  try {
    for (const key of LEGACY_KEYS) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage access errors in restricted frames
  }
}

scrubLegacyBrowserStorage();

let authState: AuthSnapshot = {
  user: null,
  studentProfile: null,
  isLoading: true,
  initialized: false,
  sessionExpiredMessage: null,
};

let bootstrapPromise: Promise<void> | null = null;
const authListeners = new Set<() => void>();
const cacheClearers = new Set<() => void>();

function notifyAuthListeners(): void {
  authListeners.forEach((listener) => listener());
}

export function registerCacheClearer(clearer: () => void): () => void {
  cacheClearers.add(clearer);
  return () => {
    cacheClearers.delete(clearer);
  };
}

function clearAllClientData(): void {
  clearCsrfToken();
  authState = {
    ...authState,
    user: null,
    studentProfile: null,
  };
  cacheClearers.forEach((fn) => fn());
}

onUnauthorizedResponse((_status, path) => {
  if (path === "/api/auth/login" || path === "/api/auth/register") {
    return;
  }
  const hadUser = authState.user !== null;
  clearAllClientData();
  authState = {
    ...authState,
    isLoading: false,
    initialized: true,
    sessionExpiredMessage: hadUser
      ? "Your session has expired. Please sign in again."
      : authState.sessionExpiredMessage,
  };
  notifyAuthListeners();
});

export async function bootstrapSession(force = false): Promise<void> {
  if (authState.initialized && !force) {
    return;
  }
  if (bootstrapPromise && !force) {
    return bootstrapPromise;
  }

  authState = {
    ...authState,
    isLoading: true,
  };
  notifyAuthListeners();

  bootstrapPromise = (async () => {
    try {
      const res = await api.get<{
        user: User;
        studentProfile?: Student | null;
        csrfToken?: string;
      }>("/api/auth/me", {
        skipAuthExpiryNotify: true,
      });

      if (res.success && res.data?.user) {
        if (res.data.csrfToken) {
          setCsrfToken(res.data.csrfToken);
        } else {
          await api.get("/api/auth/csrf", { skipAuthExpiryNotify: true }).catch(() => {});
        }
        authState = {
          user: res.data.user,
          studentProfile: res.data.studentProfile ?? null,
          isLoading: false,
          initialized: true,
          sessionExpiredMessage: null,
        };
      } else {
        clearAllClientData();
        authState = {
          user: null,
          studentProfile: null,
          isLoading: false,
          initialized: true,
          sessionExpiredMessage: null,
        };
      }
    } finally {
      bootstrapPromise = null;
      notifyAuthListeners();
    }
  })();

  return bootstrapPromise;
}

export function getSession(): AuthSession | null {
  if (!authState.user) return null;
  return {
    user: authState.user,
    studentProfile: authState.studentProfile,
  };
}

export function getCurrentUser(): User | null {
  return authState.user;
}

export function getCurrentStudentProfile(): Student | null {
  return authState.studentProfile;
}

export function clearSessionExpiredMessage(): void {
  if (authState.sessionExpiredMessage !== null) {
    authState = {
      ...authState,
      sessionExpiredMessage: null,
    };
    notifyAuthListeners();
  }
}

export async function login(
  email: string,
  password: string,
  expectedRole?: "teacher" | "student",
): Promise<AuthResult> {
  const res = await api.post<{
    user: User;
    studentProfile?: Student | null;
    csrfToken?: string;
  }>(
    "/api/auth/login",
    {
      email: email.trim().toLowerCase(),
      password,
      ...(expectedRole ? { role: expectedRole } : {}),
    },
    { skipAuthExpiryNotify: true },
  );

  if (!res.success || !res.data?.user) {
    return {
      success: false,
      status: res.status,
      error: res.error || "Invalid email or password.",
    };
  }

  if (res.data.csrfToken) {
    setCsrfToken(res.data.csrfToken);
  }

  authState = {
    user: res.data.user,
    studentProfile: res.data.studentProfile ?? null,
    isLoading: false,
    initialized: true,
    sessionExpiredMessage: null,
  };
  notifyAuthListeners();

  return {
    success: true,
    status: res.status ?? 200,
    user: res.data.user,
    studentProfile: res.data.studentProfile ?? null,
  };
}

export async function registerStudent(data: {
  name: string;
  email: string;
  password: string;
  rollNumber?: string | undefined;
  sectionId?: string | undefined;
}): Promise<AuthResult> {
  const res = await api.post<{
    requiresEmailVerification?: boolean;
    user: User;
  }>(
    "/api/auth/register",
    {
      name: data.name.trim(),
      email: data.email.trim().toLowerCase(),
      password: data.password,
      ...(data.rollNumber?.trim() ? { rollNumber: data.rollNumber.trim() } : {}),
      ...(data.sectionId?.trim() ? { sectionId: data.sectionId.trim() } : {}),
    },
    { skipAuthExpiryNotify: true },
  );

  if (!res.success) {
    return {
      success: false,
      status: res.status,
      error: res.error || "Unable to register account.",
    };
  }

  return {
    success: true,
    status: res.status ?? 201,
    requiresEmailVerification: res.data?.requiresEmailVerification ?? true,
    ...(res.data?.user ? { user: res.data.user } : {}),
  };
}

export interface ActiveSessionInfo {
  id: string;
  createdAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

export async function requestPasswordReset(
  email: string,
): Promise<{ success: boolean; message?: string; error?: string; status?: number }> {
  const res = await api.post<{ message: string }>(
    "/api/auth/forgot-password",
    { email: email.trim().toLowerCase() },
    { skipAuthExpiryNotify: true },
  );
  if (!res.success) {
    return {
      success: false,
      status: res.status,
      error: res.error || "Unable to send password reset link.",
    };
  }
  return {
    success: true,
    status: res.status ?? 200,
    message:
      res.data?.message ||
      "If an account exists for that email address, a password reset link has been sent.",
  };
}

export async function confirmPasswordReset(
  accessToken: string,
  newPassword: string,
): Promise<{ success: boolean; message?: string; error?: string; status?: number }> {
  const res = await api.post<{ message: string; revokedSessions?: number }>(
    "/api/auth/reset-password",
    { accessToken, newPassword },
    { skipAuthExpiryNotify: true },
  );
  if (!res.success) {
    return {
      success: false,
      status: res.status,
      error: res.error || "Password reset failed. Please request a new reset link.",
    };
  }
  return {
    success: true,
    status: res.status ?? 200,
    message: res.data?.message || "Your password has been updated. Please sign in.",
  };
}

export async function resendVerificationEmail(
  email: string,
): Promise<{ success: boolean; message?: string; error?: string; status?: number }> {
  const res = await api.post<{ message: string }>(
    "/api/auth/resend-verification",
    { email: email.trim().toLowerCase() },
    { skipAuthExpiryNotify: true },
  );
  if (!res.success) {
    return {
      success: false,
      status: res.status,
      error: res.error || "Unable to resend verification email.",
    };
  }
  return {
    success: true,
    status: res.status ?? 200,
    message:
      res.data?.message ||
      "If an unverified account exists for that email address, a fresh verification email has been sent.",
  };
}

export async function listActiveSessions(): Promise<{
  success: boolean;
  data?: ActiveSessionInfo[];
  error?: string;
}> {
  const res = await api.get<ActiveSessionInfo[]>("/api/auth/sessions");
  if (!res.success) {
    return { success: false, error: res.error || "Failed to load active sessions." };
  }
  return { success: true, data: res.data || [] };
}

export async function revokeSessionById(
  sessionId: string,
): Promise<{ success: boolean; revokedCurrent?: boolean; error?: string }> {
  const res = await api.delete<{ sessionId: string; revokedCurrent: boolean }>(
    `/api/auth/sessions/${encodeURIComponent(sessionId)}`,
  );
  if (!res.success) {
    return { success: false, error: res.error || "Failed to revoke session." };
  }
  if (res.data?.revokedCurrent) {
    clearAllClientData();
    authState = {
      user: null,
      studentProfile: null,
      isLoading: false,
      initialized: true,
      sessionExpiredMessage: null,
    };
    notifyAuthListeners();
  }
  return { success: true, revokedCurrent: Boolean(res.data?.revokedCurrent) };
}

export async function logoutAllDevices(): Promise<{
  success: boolean;
  revokedCount?: number;
  error?: string;
}> {
  const res = await api.post<{ revokedCount: number }>(
    "/api/auth/logout-all",
    {},
    { skipAuthExpiryNotify: true },
  );
  if (!res.success) {
    return { success: false, error: res.error || "Failed to sign out all devices." };
  }
  clearAllClientData();
  authState = {
    user: null,
    studentProfile: null,
    isLoading: false,
    initialized: true,
    sessionExpiredMessage: null,
  };
  notifyAuthListeners();
  return { success: true, revokedCount: res.data?.revokedCount ?? 0 };
}

export async function logout(): Promise<void> {
  try {
    await api.post("/api/auth/logout", {}, { skipAuthExpiryNotify: true });
  } finally {
    clearAllClientData();
    authState = {
      user: null,
      studentProfile: null,
      isLoading: false,
      initialized: true,
      sessionExpiredMessage: null,
    };
    notifyAuthListeners();
  }
}

export function useAuth() {
  const [snapshot, setSnapshot] = useState<AuthSnapshot>(authState);

  useEffect(() => {
    const sync = () => {
      setSnapshot({ ...authState });
    };
    authListeners.add(sync);

    if (!authState.initialized && !bootstrapPromise) {
      void bootstrapSession();
    } else {
      sync();
    }

    return () => {
      authListeners.delete(sync);
    };
  }, []);

  const refreshSession = useCallback(async () => {
    await bootstrapSession(true);
  }, []);

  return {
    user: snapshot.user,
    isAuthenticated: snapshot.user !== null,
    isTeacher: snapshot.user?.role === "teacher",
    isStudent: snapshot.user?.role === "student",
    isAdmin: snapshot.user?.role === "admin",
    studentProfile: snapshot.studentProfile,
    isLoading: snapshot.isLoading,
    sessionExpiredMessage: snapshot.sessionExpiredMessage,
    clearSessionExpiredMessage,
    login,
    registerStudent,
    logout,
    refreshSession,
  };
}
