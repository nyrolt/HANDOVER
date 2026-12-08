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
  const { user, isLoading } = useAuth();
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

  if (isLoading) {
    return <div className="p-8 text-sm text-muted-foreground">Checking admin session...</div>;
  }

  if (!user || user.role !== "admin") {
    return (
      <div className="mx-auto max-w-md py-16 px-4 space-y-4 text-center">
        <ShieldCheck className="mx-auto h-10 w-10 text-muted-foreground" />
        <h1 className="text-xl font-semibold">Institution Admin Access Required</h1>
        <p className="text-sm text-muted-foreground">
          Only authenticated institution administrators can register or assign faculty accounts.
        </p>
        <Link
          to="/auth"
          className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
        >
          Sign in as Admin
        </Link>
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
