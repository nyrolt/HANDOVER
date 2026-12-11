import React, { useState, useEffect, useCallback } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { LogOut, Search, ChevronRight, Menu, X, Bell, ScanText } from "lucide-react";
import { Button } from "@/components/ui/button";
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
  searchPlaceholder = "Search",
  onToggleMobileMenu,
  isMobileMenuOpen = false,
}: HeaderProps) {
  const { user, isTeacher, isStudent, studentProfile, logout } = useAuth();
  const navigate = useNavigate();

  // Notifications State (System E)
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [showNotifications, setShowNotifications] = useState(false);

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
    loadNotifications();
    const interval = setInterval(loadNotifications, 15000);
    return () => clearInterval(interval);
  }, [user, loadNotifications]);

  const unreadCount = notifications.filter((n) => !n.isRead).length;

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
    <header className="sticky top-0 z-30 h-14 bg-white text-[#171717] border-b border-[#171717]/8 px-4 md:px-6 flex items-center justify-between font-sans">
      {/* Left: Mobile Toggle + Brand & Page Title */}
      <div className="flex items-center gap-3 min-w-0">
        {onToggleMobileMenu && (
          <button
            type="button"
            onClick={onToggleMobileMenu}
            className="md:hidden p-2 -ml-2 text-[#525252] hover:text-[#171717] hover:bg-[#f4f4f5] rounded-lg transition-colors"
            aria-label={isMobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
          >
            {isMobileMenuOpen ? (
              <X className="w-4 h-4" strokeWidth={1.5} />
            ) : (
              <Menu className="w-4 h-4" strokeWidth={1.5} />
            )}
          </button>
        )}

        <Link
          to="/"
          className="flex items-center gap-2 text-[#171717] text-sm font-medium hover:opacity-80 transition-opacity shrink-0"
          title="Handover home"
        >
          <HandoverLogo size="sm" />
          <span className="hidden sm:inline font-medium text-[#171717]">Handover</span>
        </Link>

        <ChevronRight
          className="w-4 h-4 text-[#737373] shrink-0 hidden sm:block"
          strokeWidth={1.5}
        />

        <h1 className="text-sm font-medium text-[#171717] truncate">{currentTitle}</h1>
      </div>

      {/* Middle: Search */}
      {onSearch && (
        <div className="hidden md:flex items-center max-w-sm flex-1 mx-6">
          <div className="relative w-full">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-[#737373]" strokeWidth={1.5} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearch(e.target.value)}
              placeholder={searchPlaceholder}
              className="w-full h-9 pl-9 pr-3 text-sm bg-[#fafafa] border border-[#171717]/12 rounded-lg focus:bg-white focus:outline-none focus:border-[#6f3f75] transition-colors text-[#171717] placeholder:text-[#737373]"
            />
          </div>
        </div>
      )}

      {/* Right: Scanner, Notifications, User & Sign Out */}
      <div className="flex items-center gap-2 shrink-0">
        {user ? (
          <div className="flex items-center gap-2">
            <Link
              to="/scanner"
              className="hidden sm:inline-flex items-center gap-2 px-3 h-9 rounded-lg text-sm font-normal text-[#525252] hover:text-[#171717] hover:bg-[#f4f4f5] transition-colors"
            >
              <ScanText className="w-4 h-4 text-[#737373]" strokeWidth={1.5} />
              <span>Scanner</span>
            </Link>

            {/* Notification Bell Dropdown */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowNotifications(!showNotifications)}
                className="relative p-2 rounded-lg text-[#525252] hover:text-[#171717] hover:bg-[#f4f4f5] transition-colors"
                title="Notifications"
              >
                <Bell className="w-4 h-4" strokeWidth={1.5} />
                {unreadCount > 0 && (
                  <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#6f3f75]" />
                )}
              </button>

              {showNotifications && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white text-[#171717] border border-[#171717]/10 rounded-xl shadow-lg z-50 overflow-hidden divide-y divide-[#171717]/8">
                  <div className="px-4 py-3 bg-[#fafafa] flex items-center justify-between">
                    <span className="text-sm font-medium text-[#171717]">Notifications</span>
                    {unreadCount > 0 && (
                      <button
                        onClick={handleMarkAllRead}
                        className="text-xs font-medium text-[#6f3f75] hover:underline"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>

                  <div className="max-h-72 overflow-y-auto divide-y divide-[#171717]/8">
                    {notifications.length === 0 ? (
                      <div className="p-6 text-center text-sm text-[#737373]">No notifications</div>
                    ) : (
                      notifications.map((n) => (
                        <div
                          key={n.id}
                          className={`p-4 text-sm space-y-1 transition-colors hover:bg-[#fafafa] ${
                            !n.isRead ? "bg-[#6f3f75]/[0.04]" : ""
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-[#171717]">{n.title}</span>
                            <span className="font-mono text-xs text-[#737373] tabular-nums">
                              {new Date(n.createdAt).toLocaleTimeString([], {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </span>
                          </div>
                          <p className="text-[#525252] text-xs leading-5">{n.message}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* User Profile */}
            <div className="flex items-center gap-2 px-2.5 h-9 rounded-lg border border-[#171717]/8 bg-[#fafafa]">
              <div className="w-6 h-6 rounded-md bg-[#171717] text-white flex items-center justify-center text-xs font-medium shrink-0">
                {user.name.charAt(0).toUpperCase()}
              </div>
              <div className="text-left leading-tight min-w-0 hidden sm:block">
                <div className="text-xs font-medium text-[#171717] truncate max-w-[140px]">
                  {user.name}
                </div>
                <div className="text-[11px] text-[#737373] font-mono tabular-nums">
                  {isTeacher
                    ? "Faculty"
                    : `Student${studentProfile?.rollNumber ? ` · ${studentProfile.rollNumber}` : ""}`}
                </div>
              </div>
            </div>

            <Button
              variant="ghost"
              size="sm"
              onClick={handleSignOut}
              title="Sign out"
              className="h-9 text-sm text-[#525252] hover:text-[#171717] hover:bg-[#f4f4f5] rounded-lg px-3 font-normal transition-colors"
            >
              <LogOut className="w-4 h-4 sm:mr-1.5 text-[#737373]" strokeWidth={1.5} />
              <span className="hidden sm:inline">Sign out</span>
            </Button>
          </div>
        ) : (
          <Link to="/auth" search={{ tab: "signin" }}>
            <Button
              size="sm"
              className="bg-[#171717] hover:bg-[#2b2b2b] text-white text-sm h-9 rounded-lg font-medium px-4"
            >
              Sign in
            </Button>
          </Link>
        )}
      </div>
    </header>
  );
}
