import React, { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ShieldCheck, Loader2 } from "lucide-react";
import { AppLayout } from "@/components/layout/AppLayout";
import { api } from "@/services/api";
import { useAuth } from "@/services/auth";

export const Route = createFileRoute("/admin")({
  head: () => ({
    meta: [
      { title: "Handover — Institution Admin Console" },
      {
        name: "description",
        content:
          "Institution administrator console for faculty provisioning and security audit logs.",
      },
    ],
  }),
  component: AdminPortalRoute,
});

function AdminPortalRoute() {
  const { user, isLoading, refreshSession } = useAuth();
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoggingIn(true);
    setLoginError(null);
    const res = await api.post("/api/auth/login", {
      email: loginEmail,
      password: loginPassword,
      role: "admin",
    });
    setLoggingIn(false);
    if (!res.success) {
      setLoginError(res.error || "Invalid administrator credentials");
      return;
    }
    await refreshSession();
  };

  if (isLoading) {
    return (
      <main className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-4 font-sans">
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-2.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 px-4 py-3 rounded-xl shadow-2xs"
        >
          <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
          <span>Checking admin session...</span>
        </div>
      </main>
    );
  }

  if (!user || user.role !== "admin") {
    return (
      <main className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-4 font-sans">
        <div className="mx-auto max-w-md w-full py-10 space-y-6">
          <div className="text-center space-y-2">
            <ShieldCheck className="mx-auto h-10 w-10 text-slate-900" />
            <h1 className="text-xl font-semibold text-slate-900">Administrator Sign In</h1>
            <p className="text-sm text-slate-500">
              Sign in with an institution administrator account to manage faculty accounts and
              review security audit logs.
            </p>
            {user && user.role !== "admin" && (
              <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                Currently signed in as {user.role} ({user.email}). Administrator privileges are
                required for this console.
              </p>
            )}
          </div>
          <form
            onSubmit={handleAdminLogin}
            className="rounded-xl border border-slate-200 bg-white p-6 space-y-4 shadow-xs"
          >
            <div>
              <label htmlFor="admin-email" className="block text-xs font-medium mb-1">
                Admin Email
              </label>
              <input
                id="admin-email"
                type="email"
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                placeholder="admin@institution.edu"
                className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                required
              />
            </div>
            <div>
              <label htmlFor="admin-password" className="block text-xs font-medium mb-1">
                Password
              </label>
              <input
                id="admin-password"
                type="password"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                placeholder="Password"
                className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                required
              />
            </div>
            {loginError && (
              <p role="alert" className="text-sm text-destructive">
                {loginError}
              </p>
            )}
            <button
              type="submit"
              disabled={loggingIn}
              className="w-full rounded-md bg-[#8FD9FB] hover:bg-[#70CCF7] px-4 py-2 text-sm font-semibold text-[#0B192C] border border-[#6BC8F5]/70 disabled:opacity-50"
            >
              {loggingIn ? "Signing in..." : "Sign In to Admin Console"}
            </button>
          </form>
          <div className="text-center space-x-4">
            <Link to="/auth" className="text-xs text-slate-500 hover:underline">
              Faculty / Student Sign In
            </Link>
            {user && (
              <Link to="/dashboard" className="text-xs text-indigo-600 hover:underline">
                Return to Dashboard
              </Link>
            )}
          </div>
        </div>
      </main>
    );
  }

  // Authenticated administrator: render unified AppLayout (AdminPortal with Faculty + Audit Logs)
  return <AppLayout />;
}
