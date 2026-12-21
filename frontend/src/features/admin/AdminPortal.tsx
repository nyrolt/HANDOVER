import React, { useState, useEffect, useCallback } from "react";
import {
  ShieldCheck,
  UserPlus,
  Users,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Clock,
  ChevronLeft,
  ChevronRight,
  Search,
  X,
} from "lucide-react";
import { api } from "@/services/api";
import { Button } from "@/components/ui/button";
import type { AdminTab } from "@/components/layout/Sidebar";

interface FacultyMember {
  id: string;
  institutionId: string;
  email: string;
  name: string;
  role: "teacher" | "admin";
  emailVerifiedAt: string | null;
  createdAt: string;
}

interface AuditLogRecord {
  id: string;
  institutionId: string | null;
  actorUserId: string | null;
  actorRole: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  outcome: "SUCCESS" | "DENIED" | "FAILURE";
  ipAddress: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

interface AdminPortalProps {
  activeTab: AdminTab;
}

const AUDIT_PAGE_SIZE = 50;

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatMetadataSummary(meta: Record<string, unknown> | undefined): string {
  if (!meta) return "—";
  const entries = Object.entries(meta);
  if (entries.length === 0) return "—";
  return entries
    .slice(0, 4)
    .map(([k, v]) => {
      const rendered =
        v === null || v === undefined
          ? "null"
          : typeof v === "object"
            ? JSON.stringify(v)
            : String(v);
      return `${k}: ${rendered}`;
    })
    .join(" · ");
}

export function AdminPortal({ activeTab }: AdminPortalProps) {
  // Faculty management state
  const [faculty, setFaculty] = useState<FacultyMember[]>([]);
  const [loadingFaculty, setLoadingFaculty] = useState(false);
  const [facultyError, setFacultyError] = useState<string | null>(null);
  const [facultySuccess, setFacultySuccess] = useState<string | null>(null);

  // Provision form state
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"teacher" | "admin">("teacher");
  const [submitting, setSubmitting] = useState(false);

  // Audit logs state
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [actionInput, setActionInput] = useState("");
  const [appliedActionFilter, setAppliedActionFilter] = useState("");
  const [offset, setOffset] = useState(0);

  const loadFaculty = useCallback(async () => {
    setLoadingFaculty(true);
    setFacultyError(null);
    const res = await api.get<FacultyMember[]>("/api/admin/faculty");
    if (!res.success) {
      setFacultyError(res.error || "Failed to load faculty accounts.");
      setFaculty([]);
    } else {
      setFaculty(res.data || []);
    }
    setLoadingFaculty(false);
  }, []);

  const loadAuditLogs = useCallback(async () => {
    setLoadingLogs(true);
    setLogsError(null);
    const params: Record<string, string> = {
      limit: String(AUDIT_PAGE_SIZE),
      offset: String(offset),
    };
    if (appliedActionFilter.trim()) {
      params.action = appliedActionFilter.trim();
    }
    const res = await api.get<AuditLogRecord[]>("/api/admin/audit-logs", { params });
    if (!res.success) {
      setLogsError(res.error || "Failed to load security audit logs.");
      setAuditLogs([]);
    } else {
      setAuditLogs(res.data || []);
    }
    setLoadingLogs(false);
  }, [offset, appliedActionFilter]);

  useEffect(() => {
    if (activeTab === "faculty") {
      void loadFaculty();
    }
  }, [activeTab, loadFaculty]);

  useEffect(() => {
    if (activeTab === "audit-logs") {
      void loadAuditLogs();
    }
  }, [activeTab, loadAuditLogs]);

  const validateProvisionForm = (): string | null => {
    if (name.trim().length < 2) {
      return "Full name must be at least 2 characters.";
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return "Please enter a valid institutional email address.";
    }
    if (password.length < 8) {
      return "Password must be at least 8 characters long.";
    }
    if (!/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password)) {
      return "Password must include at least one uppercase letter, one lowercase letter, and one number.";
    }
    return null;
  };

  const handleProvision = async (e: React.FormEvent) => {
    e.preventDefault();
    setFacultyError(null);
    setFacultySuccess(null);

    const validationIssue = validateProvisionForm();
    if (validationIssue) {
      setFacultyError(validationIssue);
      return;
    }

    setSubmitting(true);
    const res = await api.post<FacultyMember>("/api/admin/faculty", {
      name: name.trim(),
      email: email.trim(),
      password,
      role,
    });
    setSubmitting(false);

    if (!res.success || !res.data) {
      setFacultyError(res.error || "Failed to provision account.");
      return;
    }

    setFacultySuccess(
      `Provisioned ${res.data.role === "admin" ? "administrator" : "faculty"} account for ${res.data.email}.`,
    );
    setName("");
    setEmail("");
    setPassword("");
    setRole("teacher");
    await loadFaculty();
  };

  const handleApplyActionFilter = (e: React.FormEvent) => {
    e.preventDefault();
    setOffset(0);
    setAppliedActionFilter(actionInput.trim());
  };

  const handleClearActionFilter = () => {
    setActionInput("");
    setAppliedActionFilter("");
    setOffset(0);
  };

  if (activeTab === "audit-logs") {
    const hasNextPage = auditLogs.length === AUDIT_PAGE_SIZE;
    const hasPrevPage = offset > 0;

    return (
      <div className="space-y-6">
        {/* Header Card */}
        <div className="bg-white border border-slate-200/90 border-l-[3px] border-l-[#4FC3F7] rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#E1F0FF] text-[#1E88E5] border border-[#4FC3F7]/40 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4.5 h-4.5" />
            </div>
            <div>
              <h2 className="font-serif text-2xl font-normal text-slate-900 tracking-tight">
                Security Audit Logs
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Immutable institution-scoped trail of authentication, RBAC, provisioning, and data
                security events.
              </p>
            </div>
          </div>

          <Button
            size="sm"
            variant="outline"
            onClick={() => void loadAuditLogs()}
            disabled={loadingLogs}
            className="border-slate-200 text-slate-700 hover:bg-slate-50 text-xs gap-1.5 h-8 rounded-md self-start sm:self-auto"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingLogs ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>

        {/* Filter & Pagination Toolbar */}
        <div className="bg-white border border-slate-200/90 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
          <form onSubmit={handleApplyActionFilter} className="flex items-center gap-2 flex-1">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-3.5 h-3.5 text-slate-600 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                aria-label="Filter security audit logs by action"
                value={actionInput}
                onChange={(e) => setActionInput(e.target.value)}
                placeholder="Filter by exact action (e.g. admin.faculty.provisioned)"
                className="w-full h-8 pl-8 pr-8 text-xs bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:outline-none focus:border-slate-400 text-slate-900 placeholder:text-slate-400"
              />
              {actionInput && (
                <button
                  type="button"
                  onClick={handleClearActionFilter}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-600 hover:text-slate-700"
                  aria-label="Clear filter"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <Button
              type="submit"
              size="sm"
              className="bg-[#1E88E5] hover:bg-[#2196F3] text-white text-xs h-8 px-3 rounded-lg font-semibold"
            >
              Filter
            </Button>
          </form>

          <div className="flex items-center gap-2 text-xs text-slate-500 font-mono">
            <span>
              {auditLogs.length > 0 ? `${offset + 1}–${offset + auditLogs.length}` : "0 entries"}
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={!hasPrevPage || loadingLogs}
              onClick={() => setOffset((prev) => Math.max(0, prev - AUDIT_PAGE_SIZE))}
              className="h-7 px-2 text-xs border-slate-200"
            >
              <ChevronLeft className="w-3.5 h-3.5 mr-0.5" />
              Previous
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!hasNextPage || loadingLogs}
              onClick={() => setOffset((prev) => prev + AUDIT_PAGE_SIZE)}
              className="h-7 px-2 text-xs border-slate-200"
            >
              Next
              <ChevronRight className="w-3.5 h-3.5 ml-0.5" />
            </Button>
          </div>
        </div>

        {logsError && (
          <div
            role="alert"
            className="bg-rose-50 border border-rose-200 rounded-xl p-3.5 text-xs text-rose-700 flex items-center gap-2"
          >
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" aria-hidden="true" />
            <span>{logsError}</span>
          </div>
        )}

        {/* Audit Logs Table */}
        <div className="bg-white border border-slate-200/90 rounded-xl overflow-hidden shadow-xs">
          {loadingLogs && auditLogs.length === 0 ? (
            <div
              role="status"
              aria-live="polite"
              className="p-10 text-center text-xs text-slate-500"
            >
              Loading security audit logs...
            </div>
          ) : auditLogs.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500 space-y-1">
              <p className="font-semibold text-slate-700">No security audit events found.</p>
              {appliedActionFilter && (
                <p>No records matched action &ldquo;{appliedActionFilter}&rdquo;.</p>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-mono uppercase text-slate-500">
                    <th className="py-2.5 px-3.5 font-semibold">Timestamp</th>
                    <th className="py-2.5 px-3.5 font-semibold">Action</th>
                    <th className="py-2.5 px-3.5 font-semibold">Outcome</th>
                    <th className="py-2.5 px-3.5 font-semibold">Actor</th>
                    <th className="py-2.5 px-3.5 font-semibold">Resource</th>
                    <th className="py-2.5 px-3.5 font-semibold">IP Address</th>
                    <th className="py-2.5 px-3.5 font-semibold">Metadata</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-2.5 px-3.5 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                        {formatDateTime(log.createdAt)}
                      </td>
                      <td className="py-2.5 px-3.5 font-mono font-medium text-slate-900 whitespace-nowrap">
                        {log.action}
                      </td>
                      <td className="py-2.5 px-3.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-mono font-semibold border ${
                            log.outcome === "SUCCESS"
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : log.outcome === "DENIED"
                                ? "bg-amber-50 text-amber-800 border-amber-200"
                                : "bg-rose-50 text-rose-700 border-rose-200"
                          }`}
                        >
                          {log.outcome}
                        </span>
                      </td>
                      <td className="py-2.5 px-3.5 text-slate-700 whitespace-nowrap">
                        <span className="font-semibold uppercase text-[10px] text-slate-500 mr-1.5">
                          {log.actorRole || "system"}
                        </span>
                        <span className="font-mono text-[11px] text-slate-700">
                          {log.actorUserId || "—"}
                        </span>
                      </td>
                      <td className="py-2.5 px-3.5 text-slate-700 whitespace-nowrap">
                        <span className="font-medium">{log.resourceType}</span>
                        {log.resourceId ? (
                          <span className="font-mono text-[11px] text-slate-500 ml-1">
                            ({log.resourceId})
                          </span>
                        ) : null}
                      </td>
                      <td className="py-2.5 px-3.5 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {log.ipAddress || "—"}
                      </td>
                      <td className="py-2.5 px-3.5 font-mono text-[11px] text-slate-500 max-w-xs truncate">
                        {formatMetadataSummary(log.metadata)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Faculty Provisioning tab
  return (
    <div className="space-y-6">
      {/* Header Card */}
      <div className="bg-white border border-slate-200/90 border-l-[3px] border-l-[#4FC3F7] rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#E1F0FF] text-[#1E88E5] border border-[#4FC3F7]/40 flex items-center justify-center shrink-0">
            <Users className="w-4.5 h-4.5" />
          </div>
          <div>
            <h2 className="font-serif text-2xl font-normal text-slate-900 tracking-tight">
              Faculty & Administrator Provisioning
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Provision verified faculty and administrator accounts scoped strictly to your
              institution.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="font-mono text-xs px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-700 font-medium">
            {faculty.length} Accounts
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void loadFaculty()}
            disabled={loadingFaculty}
            className="border-slate-200 text-slate-700 hover:bg-slate-50 text-xs gap-1.5 h-8 rounded-md"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingFaculty ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Provision Faculty / Admin Form */}
      <div className="bg-white border border-slate-200/90 rounded-2xl p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex items-center gap-2">
          <UserPlus className="w-4 h-4 text-slate-700" />
          <h3 className="text-sm font-semibold text-slate-900">Provision Faculty / Admin</h3>
        </div>

        {facultyError && (
          <div
            role="alert"
            className="bg-rose-50 border border-rose-200 rounded-lg p-3 text-xs text-rose-700 flex items-center gap-2"
          >
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" aria-hidden="true" />
            <span>{facultyError}</span>
          </div>
        )}

        {facultySuccess && (
          <div
            role="status"
            aria-live="polite"
            className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-xs text-emerald-800 flex items-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span>{facultySuccess}</span>
          </div>
        )}

        <form onSubmit={handleProvision} className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1">
            <label
              htmlFor="admin-provision-name"
              className="block text-[11px] font-medium text-slate-700"
            >
              Full Name
            </label>
            <input
              id="admin-provision-name"
              type="text"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Dr. Ada Lovelace"
              className="w-full h-9 px-3 text-xs bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:outline-none focus:border-slate-400 text-slate-900"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="admin-provision-email"
              className="block text-[11px] font-medium text-slate-700"
            >
              Institutional Email
            </label>
            <input
              id="admin-provision-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="faculty@institution.edu"
              className="w-full h-9 px-3 text-xs bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:outline-none focus:border-slate-400 text-slate-900"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="admin-provision-password"
              className="block text-[11px] font-medium text-slate-700"
            >
              Initial Password
            </label>
            <input
              id="admin-provision-password"
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Min 8 chars, upper, lower, and number"
              aria-describedby="admin-password-policy"
              className="w-full h-9 px-3 text-xs bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:outline-none focus:border-slate-400 text-slate-900"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="admin-provision-role"
              className="block text-[11px] font-medium text-slate-700"
            >
              Account Role
            </label>
            <select
              id="admin-provision-role"
              value={role}
              onChange={(e) => setRole(e.target.value as "teacher" | "admin")}
              className="w-full h-9 px-3 text-xs bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:outline-none focus:border-slate-400 text-slate-900"
            >
              <option value="teacher">Faculty (Teacher)</option>
              <option value="admin">Institution Admin</option>
            </select>
          </div>

          <div className="md:col-span-2 flex items-center justify-between pt-1">
            <p id="admin-password-policy" className="text-[11px] text-slate-500">
              Password policy: 8+ characters with at least 1 uppercase letter, 1 lowercase letter,
              and 1 digit.
            </p>
            <Button
              type="submit"
              disabled={submitting}
              size="sm"
              className="bg-[#1E88E5] hover:bg-[#2196F3] text-white text-xs h-9 px-4 rounded-lg font-semibold gap-1.5"
            >
              <UserPlus className="w-3.5 h-3.5" />
              {submitting ? "Provisioning..." : "Provision Account"}
            </Button>
          </div>
        </form>
      </div>

      {/* Directory Table */}
      <div className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden shadow-xs">
        <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between">
          <h3 className="text-xs font-semibold text-slate-900 uppercase tracking-wider font-mono">
            Institution Faculty & Admin Directory
          </h3>
        </div>

        {loadingFaculty && faculty.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">Loading faculty accounts...</div>
        ) : faculty.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            No faculty or administrator accounts found for this institution.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-mono uppercase text-slate-500">
                  <th className="py-2.5 px-4 font-semibold">Name</th>
                  <th className="py-2.5 px-4 font-semibold">Email</th>
                  <th className="py-2.5 px-4 font-semibold">Role</th>
                  <th className="py-2.5 px-4 font-semibold">Verification</th>
                  <th className="py-2.5 px-4 font-semibold">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {faculty.map((member) => (
                  <tr key={member.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4 font-medium text-slate-900">{member.name}</td>
                    <td className="py-3 px-4 font-mono text-[11px] text-slate-600">
                      {member.email}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-mono font-semibold uppercase border ${
                          member.role === "admin"
                            ? "bg-[#D9F2FF] text-[#1E88E5] border-[#4FC3F7] font-semibold"
                            : "bg-[#E1F0FF] text-[#1E88E5] border-[#4FC3F7]/40"
                        }`}
                      >
                        {member.role}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      {member.emailVerifiedAt ? (
                        <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                          Verified
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] text-amber-700 font-medium">
                          <Clock className="w-3.5 h-3.5 text-amber-600" />
                          Pending
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-slate-500">
                      {formatDateTime(member.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
