import React, { useState, useEffect, useCallback } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { LogOut, Search, ChevronRight, Menu, X, Bell } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { AccountSessionsPanel } from "@/components/common/AccountSessionsPanel";
import { useAuth } from "@/services/auth";
import { HandoverLogo } from "@/components/common/HandoverLogo";
import { submissionsApi } from "@/services/submissionsApi";
import type { Notification } from "@/types";

interface HeaderProps {
  currentTitle: string;
  onSearch?: ((query: string) => void) | undefined;
  searchQuery?: string | undefined;
  searchPlaceholder?: string | undefined;
  onToggleMobileMenu?: (() => void) | undefined;
  isMobileMenuOpen?: boolean | undefined;
}

export function Header({
  currentTitle,
  onSearch,
  searchQuery = "",
  searchPlaceholder = "Quick search...",
  onToggleMobileMenu,
  isMobileMenuOpen = false,
}: HeaderProps) {
  const { user, isTeacher, isAdmin, studentProfile, logout } = useAuth();
  const navigate = useNavigate();

  const isNotifRead = (n: Notification): boolean => {
    const raw = n as unknown as Record<string, unknown>;
    return Boolean(n.isRead ?? raw["is_read"]);
  };

  const formatNotifTime = (n: Notification): string => {
    const raw = n as unknown as Record<string, unknown>;
    const value = n.createdAt ?? raw["created_at"];
    if (!value) return "";
    const parsed = new Date(String(value));
    if (Number.isNaN(parsed.getTime())) return "";
    return parsed.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  // Notifications State (System E)
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [showNotifications, setShowNotifications] = useState(false);
  const [sessionsDialogOpen, setSessionsDialogOpen] = useState(false);

  const loadNotifications = useCallback(async () => {
    if (!user) return;
    try {
      const res = await submissionsApi.getNotifications();
      if (res.success && res.data) {
        setNotifications(res.data);
      }
    } catch {
      // Offline fallback
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      setNotifications([]);
      setShowNotifications(false);
      return;
    }
    void loadNotifications();
    const interval = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void loadNotifications();
    }, 60000);
    return () => clearInterval(interval);
  }, [user, loadNotifications]);

  const unreadCount = notifications.filter((n) => !isNotifRead(n)).length;

  const handleMarkRead = async (id: string) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
    await submissionsApi.markNotificationRead(id);
  };

  const handleMarkAllRead = async () => {
    await submissionsApi.markAllNotificationsRead();
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
  };

  const handleSignOut = async () => {
    setNotifications([]);
    setShowNotifications(false);
    await logout();
    navigate({ to: "/" });
  };

  return (
    <header className="h-14 border-t-2 border-t-[#29B6F6] border-b border-slate-200/90 bg-white sticky top-0 z-30 px-4 md:px-6 flex items-center justify-between font-sans shadow-[0_1px_2px_rgba(26,43,76,0.03)]">
      {/* Left: Mobile Toggle + Brand & Page Title Breadcrumb */}
      <div className="flex items-center gap-3 sm:gap-4 min-w-0">
        {onToggleMobileMenu && (
          <button
            type="button"
            onClick={onToggleMobileMenu}
            className="md:hidden p-1.5 -ml-1 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-md transition-colors"
            aria-label={isMobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
          >
            {isMobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        )}

        <Link
          to="/"
          className="flex items-center gap-2 text-[#1A2B4C] text-sm hover:opacity-90 transition-opacity shrink-0"
          title="Return to Handover Homepage"
        >
          <HandoverLogo size="sm" />
          <span className="hidden sm:inline font-semibold text-[#1A2B4C] tracking-tight">
            Handover
          </span>
        </Link>

        <ChevronRight className="w-3.5 h-3.5 text-slate-300 shrink-0 hidden sm:block" />

        <div className="min-w-0 flex items-center">
          <h1 className="text-xs sm:text-sm font-semibold text-[#1A2B4C] truncate tracking-tight">
            {currentTitle}
          </h1>
        </div>
      </div>

      {/* Middle: Global Search (if enabled for page) */}
      {onSearch && (
        <div className="hidden md:flex items-center max-w-sm flex-1 mx-6">
          <div className="relative w-full">
            <Search
              className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search students or records"
              value={searchQuery}
              onChange={(e) => onSearch(e.target.value)}
              placeholder={searchPlaceholder}
              className="w-full h-8 pl-8 pr-3 text-xs bg-[#F0F6FC] border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:border-[#4FC3F7] focus:ring-2 focus:ring-[#29B6F6]/25 transition-colors text-[#1A2B4C] placeholder:text-slate-400"
            />
          </div>
        </div>
      )}

      {/* Right: User Status & Sign Out */}
      <div className="flex items-center gap-2.5 shrink-0">
        {user ? (
          <div className="flex items-center gap-2">
            {/* Notification Bell Dropdown */}
            <div
              className="relative"
              onKeyDown={(e) => {
                if (e.key === "Escape" && showNotifications) {
                  setShowNotifications(false);
                }
              }}
            >
              <button
                type="button"
                onClick={() => setShowNotifications(!showNotifications)}
                className="relative p-2 rounded-lg text-slate-500 hover:text-[#1E88E5] hover:bg-[#F0F6FC] transition-colors cursor-pointer"
                title="System Notifications"
                aria-label={
                  unreadCount > 0 ? `Notifications (${unreadCount} unread)` : "System Notifications"
                }
                aria-expanded={showNotifications}
                aria-haspopup="true"
              >
                <Bell className="w-4 h-4" aria-hidden="true" />
                {unreadCount > 0 && (
                  <span
                    aria-hidden="true"
                    className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#29B6F6] ring-2 ring-white"
                  />
                )}
              </button>

              {/* Notification Popover Panel */}
              {showNotifications && (
                <div
                  role="region"
                  aria-label="System notifications"
                  className="absolute right-0 mt-2 w-80 sm:w-96 bg-white border border-slate-200/90 rounded-2xl shadow-xl z-50 overflow-hidden divide-y divide-slate-100"
                >
                  <div className="p-3.5 px-4 bg-[#F0F6FC] flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#1A2B4C]">Notifications</span>
                    {unreadCount > 0 && (
                      <button
                        onClick={handleMarkAllRead}
                        className="text-[11px] font-semibold text-[#1E88E5] hover:text-[#2196F3] cursor-pointer"
                      >
                        Mark all as read
                      </button>
                    )}
                  </div>

                  <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                    {notifications.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-400">
                        No notifications yet.
                      </div>
                    ) : (
                      notifications.map((n) => {
                        const unread = !isNotifRead(n);
                        return (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => {
                              if (unread) void handleMarkRead(n.id);
                            }}
                            className={`w-full text-left p-3.5 text-xs space-y-1 transition-colors hover:bg-[#F0F6FC] ${
                              unread ? "bg-[#D9F2FF]/45" : ""
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-[#1A2B4C]">{n.title}</span>
                              <span className="font-mono text-[10px] text-slate-400">
                                {formatNotifTime(n)}
                              </span>
                            </div>
                            <p className="text-slate-600 text-[11.5px] leading-relaxed">
                              {n.message}
                            </p>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* User Profile & Active Sessions Trigger */}
            <Dialog open={sessionsDialogOpen} onOpenChange={setSessionsDialogOpen}>
              <DialogTrigger asChild>
                <button
                  type="button"
                  aria-label="Open account and active sessions"
                  title="View active sessions & account security"
                  className="flex items-center gap-2 px-2 py-1 rounded-lg bg-[#F0F6FC] hover:bg-[#E1F0FF] border border-slate-200/80 hover:border-[#4FC3F7] transition-colors cursor-pointer"
                >
                  <div className="w-6 h-6 rounded-md bg-[#E1F0FF] border border-[#4FC3F7]/40 text-[#1E88E5] flex items-center justify-center text-xs font-bold shrink-0">
                    {user.name.charAt(0).toUpperCase()}
                  </div>

                  <div className="text-left text-xs leading-tight min-w-0 hidden xs:block sm:block">
                    <div className="font-semibold text-[#1A2B4C] truncate max-w-[120px] sm:max-w-[160px]">
                      {user.name}
                    </div>
                    <div className="text-[10px] text-slate-500 flex items-center gap-1 font-mono">
                      {isAdmin
                        ? "Administrator"
                        : isTeacher
                          ? "Faculty"
                          : `Student${studentProfile?.rollNumber ? ` • ${studentProfile.rollNumber}` : ""}`}
                    </div>
                  </div>
                </button>
              </DialogTrigger>
              <DialogContent className="bg-white border border-slate-200 rounded-2xl shadow-xl max-w-xl w-full p-6">
                <DialogHeader>
                  <DialogTitle className="text-base font-semibold text-[#1A2B4C]">
                    Account Security &amp; Active Sessions
                  </DialogTitle>
                  <DialogDescription className="text-xs text-slate-500">
                    Signed in as {user.name} ({user.email})
                  </DialogDescription>
                </DialogHeader>
                <AccountSessionsPanel
                  onSignedOutAll={() => {
                    setSessionsDialogOpen(false);
                    navigate({ to: "/auth" });
                  }}
                />
              </DialogContent>
            </Dialog>

            {/* Sign Out Button */}
            <Button
              variant="ghost"
              size="sm"
              onClick={handleSignOut}
              title="Sign out of Handover"
              className="h-8 text-xs text-slate-600 hover:text-rose-600 hover:bg-rose-50 rounded-md px-2.5 font-medium transition-colors"
            >
              <LogOut className="w-3.5 h-3.5 sm:mr-1" />
              <span className="hidden sm:inline">Sign out</span>
            </Button>
          </div>
        ) : (
          <Link to="/auth" search={{ tab: "signin" }}>
            <Button
              size="sm"
              className="bg-[#1E88E5] hover:bg-[#2196F3] text-white text-xs h-8 rounded-lg font-semibold px-3.5"
            >
              Sign In
            </Button>
          </Link>
        )}
      </div>
    </header>
  );
}
