import React, { useState, useEffect, useCallback } from "react";
import { Shield, MonitorSmartphone, LogOut, RefreshCw, Trash2, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { LoadingState, StatusBanner } from "@/components/common/StateFeedback";
import { toast } from "@/components/common/ToastProvider";
import {
  listActiveSessions,
  revokeSessionById,
  logoutAllDevices,
  type ActiveSessionInfo,
} from "@/services/auth";

interface AccountSessionsPanelProps {
  onSignedOutAll?: () => void;
}

function formatSessionDate(value: string): string {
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

export function AccountSessionsPanel({ onSignedOutAll }: AccountSessionsPanelProps) {
  const [sessions, setSessions] = useState<ActiveSessionInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [confirmLogoutAll, setConfirmLogoutAll] = useState(false);
  const [signingOutAll, setSigningOutAll] = useState(false);

  const loadSessions = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    const res = await listActiveSessions();
    if (!res.success || !res.data) {
      setErrorMsg(res.error || "Unable to load active account sessions.");
      setSessions([]);
    } else {
      setSessions(res.data);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const handleRevokeSession = async (sessionId: string, isCurrent: boolean) => {
    setRevokingId(sessionId);
    setErrorMsg(null);
    const res = await revokeSessionById(sessionId);
    setRevokingId(null);
    if (!res.success) {
      setErrorMsg(res.error || "Failed to revoke session.");
      toast.error("Revocation failed", res.error || "Unable to revoke session.");
      return;
    }
    toast.success(isCurrent ? "Current session signed out" : "Session revoked server-side");
    if (isCurrent) {
      onSignedOutAll?.();
    } else {
      await loadSessions();
    }
  };

  const handleConfirmLogoutAll = async () => {
    setSigningOutAll(true);
    setErrorMsg(null);
    try {
      const res = await logoutAllDevices();
      if (!res.success) {
        setErrorMsg(res.error || "Failed to revoke all sessions.");
        toast.error("Sign out all failed", res.error || "Unable to revoke sessions.");
        return;
      }
      toast.success(
        "Signed out of all devices",
        `Revoked ${res.revokedCount ?? 0} server-side session(s).`,
      );
      setConfirmLogoutAll(false);
      onSignedOutAll?.();
    } finally {
      setSigningOutAll(false);
    }
  };

  return (
    <section
      aria-labelledby="active-sessions-heading"
      className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#E1F0FF] border border-[#4FC3F7]/40 text-[#1E88E5] flex items-center justify-center shrink-0">
            <Shield className="w-4 h-4" aria-hidden="true" />
          </div>
          <div>
            <h3 id="active-sessions-heading" className="text-sm font-semibold text-[#1A2B4C]">
              Active Account Sessions
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Server-verified sessions stored in PostgreSQL. Session tokens are never exposed.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadSessions()}
            disabled={loading}
            className="h-8 text-xs border-slate-200 text-slate-700 gap-1.5"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            Refresh
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setConfirmLogoutAll(true)}
            disabled={loading || sessions.length === 0}
            className="h-8 text-xs border-rose-200 text-rose-700 hover:bg-rose-50 hover:text-rose-800 gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            Sign Out All Devices
          </Button>
        </div>
      </div>

      {errorMsg && <StatusBanner variant="error" message={errorMsg} />}

      {loading ? (
        <LoadingState message="Loading active sessions..." />
      ) : sessions.length === 0 ? (
        <p className="text-xs text-slate-500 py-4 text-center">No active server sessions found.</p>
      ) : (
        <ul className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
          {sessions.map((sess) => (
            <li
              key={sess.id}
              className="p-3.5 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <MonitorSmartphone
                  className="w-4 h-4 text-slate-500 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="min-w-0 text-xs">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono font-medium text-slate-900">
                      {sess.id.slice(0, 18)}…
                    </span>
                    {sess.isCurrent && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                        <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                        Current session
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5 space-x-2">
                    <span>Started: {formatSessionDate(sess.createdAt)}</span>
                    <span>·</span>
                    <span>Expires: {formatSessionDate(sess.expiresAt)}</span>
                  </div>
                </div>
              </div>

              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={revokingId === sess.id}
                onClick={() => void handleRevokeSession(sess.id, sess.isCurrent)}
                className="h-7 px-2.5 text-xs border-slate-200 text-slate-700 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 self-start sm:self-auto gap-1"
              >
                <Trash2 className="w-3 h-3" aria-hidden="true" />
                {revokingId === sess.id ? "Revoking..." : sess.isCurrent ? "Sign Out" : "Revoke"}
              </Button>
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={confirmLogoutAll}
        title="Sign out of all devices?"
        description="This immediately revokes every active session for your account on the server and signs you out of this browser as well."
        confirmLabel="Sign Out All Devices"
        busy={signingOutAll}
        onConfirm={handleConfirmLogoutAll}
        onCancel={() => setConfirmLogoutAll(false)}
      />
    </section>
  );
}
