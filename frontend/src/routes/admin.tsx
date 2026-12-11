import React, { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ShieldCheck, UserPlus, Users, ArrowLeft } from "lucide-react";
import { api } from "@/services/api";
import { useAuth } from "@/services/auth";

interface FacultyMember {
  id: string;
  institutionId: string;
  email: string;
  name: string;
  role: "teacher" | "admin";
  emailVerifiedAt: string | null;
  createdAt: string;
}

export const Route = createFileRoute("/admin")({
  component: AdminFacultyPage,
});

function AdminFacultyPage() {
  const { user, isLoading, refreshSession } = useAuth();
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);
  const [faculty, setFaculty] = useState<FacultyMember[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"teacher" | "admin">("teacher");
  const [submitting, setSubmitting] = useState(false);

  const loadFaculty = async () => {
    setLoadingList(true);
    setError(null);
    const res = await api.get<FacultyMember[]>("/api/admin/faculty");
    if (!res.success) {
      setError(res.error || "Failed to load faculty directory");
    } else {
      setFaculty(res.data || []);
    }
    setLoadingList(false);
  };

  useEffect(() => {
    if (user?.role === "admin") {
      void loadFaculty();
    }
  }, [user]);

  const handleProvision = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setSuccessMsg(null);
    const res = await api.post<FacultyMember>("/api/admin/faculty", {
      name,
      email,
      password,
      role,
    });
    setSubmitting(false);
    if (!res.success || !res.data) {
      setError(res.error || "Failed to register faculty account");
      return;
    }
    setSuccessMsg(`Registered ${res.data.role} account for ${res.data.email}`);
    setName("");
    setEmail("");
    setPassword("");
    setRole("teacher");
    await loadFaculty();
  };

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
    return <div className="p-8 text-sm text-muted-foreground">Checking admin session...</div>;
  }

  if (!user || user.role !== "admin") {
    return (
      <div className="exec-canvas min-h-screen flex flex-col">
        <header className="exec-header px-6 py-4">
          <div className="mx-auto max-w-4xl flex items-center justify-between">
            <span className="font-bold text-sm tracking-tight">Handover · Admin Portal</span>
            <Link to="/auth" className="text-xs text-white/80 hover:text-[rgb(246,220,58)]">
              Back to Sign In
            </Link>
          </div>
        </header>
        <div className="exec-accent-bar" />
        <div className="mx-auto max-w-md w-full py-16 px-4 space-y-6">
          <div className="text-center space-y-2">
            <ShieldCheck className="mx-auto h-10 w-10 exec-icon-plum" />
            <h1 className="text-xl font-bold text-black">Administrator Sign In</h1>
            <p className="text-sm text-black/70">
              Sign in with an institution administrator account to register and manage faculty.
            </p>
          </div>
          <form onSubmit={handleAdminLogin} className="exec-card rounded-lg p-6 space-y-4">
            <div>
              <label className="block text-xs font-bold mb-1">Admin Email</label>
              <input
                type="email"
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                placeholder="admin@institution.edu"
                className="exec-input w-full rounded-md px-3 py-2 text-sm"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">Password</label>
              <input
                type="password"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                placeholder="Password"
                className="exec-input w-full rounded-md px-3 py-2 text-sm"
                required
              />
            </div>
            {loginError && <p className="text-sm font-semibold text-black">{loginError}</p>}
            <button
              type="submit"
              disabled={loggingIn}
              className="exec-btn-primary w-full rounded-md px-4 py-2 text-sm disabled:opacity-50"
            >
              {loggingIn ? "Signing in..." : "Sign In to Admin Portal"}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl py-8 px-4 space-y-8">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold flex items-center gap-2">
            <ShieldCheck className="h-6 w-6" />
            Admin — Faculty Provisioning
          </h1>
          <p className="text-sm text-muted-foreground">
            Register and assign verified faculty or admin accounts for your institution.
          </p>
        </div>
        <Link
          to="/dashboard"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Dashboard
        </Link>
      </div>

      <form onSubmit={handleProvision} className="rounded-lg border bg-card p-6 space-y-4">
        <h2 className="text-base font-semibold flex items-center gap-2">
          <UserPlus className="h-4 w-4" />
          Register Faculty Account
        </h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-medium mb-1">Full Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Dr. Eleanor Vance"
              className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              required
              minLength={2}
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Institutional Email</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="faculty@college.edu"
              className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Temporary Password</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 8 characters"
              className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              required
              minLength={8}
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Assigned Role</label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as "teacher" | "admin")}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm"
            >
              <option value="teacher">Faculty / Teacher</option>
              <option value="admin">Institution Admin</option>
            </select>
          </div>
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {successMsg && <p className="text-sm text-emerald-600">{successMsg}</p>}
        <button
          type="submit"
          disabled={submitting}
          className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
        >
          {submitting ? "Registering..." : "Register Faculty Account"}
        </button>
      </form>

      <div className="rounded-lg border bg-card p-6 space-y-4">
        <h2 className="text-base font-semibold flex items-center gap-2">
          <Users className="h-4 w-4" />
          Institution Faculty Directory
        </h2>
        {loadingList ? (
          <p className="text-sm text-muted-foreground">Loading faculty...</p>
        ) : faculty.length === 0 ? (
          <p className="text-sm text-muted-foreground">No faculty accounts found.</p>
        ) : (
          <div className="divide-y">
            {faculty.map((member) => (
              <div key={member.id} className="py-3 flex items-center justify-between text-sm">
                <div>
                  <p className="font-medium">{member.name}</p>
                  <p className="text-xs text-muted-foreground">{member.email}</p>
                </div>
                <span className="rounded bg-secondary px-2 py-0.5 text-xs font-medium uppercase">
                  {member.role}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
