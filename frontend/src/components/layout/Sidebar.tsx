import React from "react";
import { Link } from "@tanstack/react-router";
import {
  LayoutDashboard,
  Users,
  FolderGit2,
  BookOpen,
  Layers,
  Award,
  BarChart3,
  Bell,
  UserCheck,
  GraduationCap,
  ShieldCheck,
  ShoppingBag,
  ScanText,
  X,
} from "lucide-react";
import type { UserRole } from "@/types";

export type TeacherTab =
  | "overview"
  | "students"
  | "sections"
  | "assignments"
  | "groups"
  | "marks"
  | "reports"
  | "announcements";

export type StudentTab =
  "overview" | "assignments" | "group" | "marks" | "announcements" | "marketplace" | "profile";

export type AdminTab = "faculty" | "audit-logs";

interface SidebarProps {
  role: UserRole;
  activeTab: string;
  onTabChange: (tab: string) => void;
  pendingApprovalsCount?: number;
  activeAssignmentsCount?: number;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
}

interface NavItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string | undefined;
  badgeVariant?: "default" | "amber";
}

export function Sidebar({
  role,
  activeTab,
  onTabChange,
  pendingApprovalsCount = 0,
  activeAssignmentsCount = 0,
  mobileOpen = false,
  onCloseMobile,
}: SidebarProps) {
  const teacherNavGroups = [
    {
      group: "Core workspace",
      items: [
        { id: "overview", label: "Overview", icon: LayoutDashboard },
        { id: "students", label: "Students sheet", icon: Users },
        { id: "sections", label: "Sections", icon: FolderGit2 },
        { id: "marks", label: "Marks & gradebook", icon: Award },
      ],
    },
    {
      group: "Coursework & teams",
      items: [
        { id: "assignments", label: "Assignments", icon: BookOpen },
        {
          id: "groups",
          label: "Group projects",
          icon: Layers,
          badge: pendingApprovalsCount > 0 ? `${pendingApprovalsCount}` : undefined,
          badgeVariant: "amber" as const,
        },
        { id: "reports", label: "Reports", icon: BarChart3 },
        { id: "announcements", label: "Announcements", icon: Bell },
      ],
    },
  ];

  const studentNavGroups = [
    {
      group: "Academic hub",
      items: [
        { id: "overview", label: "Overview", icon: LayoutDashboard },
        { id: "marks", label: "My marks", icon: Award },
        {
          id: "assignments",
          label: "Assignments",
          icon: BookOpen,
          badge: activeAssignmentsCount > 0 ? `${activeAssignmentsCount}` : undefined,
          badgeVariant: "default" as const,
        },
      ],
    },
    {
      group: "Collaboration",
      items: [
        { id: "group", label: "My project group", icon: Layers },
        { id: "announcements", label: "Announcements", icon: Bell },
        { id: "marketplace", label: "Marketplace", icon: ShoppingBag },
        { id: "profile", label: "Profile", icon: UserCheck },
      ],
    },
  ];

  const adminNavGroups: Array<{ group: string; items: NavItem[] }> = [
    {
      group: "Administration",
      items: [
        { id: "faculty", label: "Faculty Accounts", icon: Users },
        { id: "audit-logs", label: "Security Audit Logs", icon: ShieldCheck },
      ],
    },
  ];

  const navGroups =
    role === "admin" ? adminNavGroups : role === "teacher" ? teacherNavGroups : studentNavGroups;

  const handleSelectTab = (tabId: string) => {
    onTabChange(tabId);
    if (onCloseMobile) {
      onCloseMobile();
    }
  };

  const sidebarContent = (
    <div className="w-64 border-r border-[#025483] bg-[#0369A1] text-white flex flex-col shrink-0 h-full select-none">
      {/* Workspace Context Header */}
      <div className="p-3.5 border-b border-white/15">
        <div className="flex items-center justify-between p-2.5 rounded-lg bg-white/12 border border-white/20">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-md bg-[#8FD9FB] border border-white/40 text-[#0B192C] flex items-center justify-center shrink-0 shadow-2xs">
              {role === "admin" ? (
                <ShieldCheck className="w-4 h-4 text-[#0B192C]" />
              ) : role === "teacher" ? (
                <GraduationCap className="w-4 h-4 text-[#0B192C]" />
              ) : (
                <Users className="w-4 h-4 text-[#0B192C]" />
              )}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white truncate">
                {role === "admin"
                  ? "Admin Console"
                  : role === "teacher"
                    ? "Faculty Workspace"
                    : "Student Portal"}
              </div>
              <div className="flex items-center gap-1.5 mt-0.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[#8FD9FB]" />
                <span className="text-[11px] text-[#E0F4FE] truncate">
                  {role === "admin"
                    ? "Institution Admin"
                    : role === "teacher"
                      ? "Dept. of CS"
                      : "Verified Student"}
                </span>
              </div>
            </div>
          </div>

          {/* Close button for mobile drawer */}
          {onCloseMobile && (
            <button
              onClick={onCloseMobile}
              className="md:hidden p-1 text-white/80 hover:text-white rounded-md hover:bg-white/15"
              aria-label="Close navigation"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Navigation Sections */}
      <nav
        aria-label="Workspace navigation"
        className="flex-1 px-3 py-4 space-y-6 overflow-y-auto scrollbar-thin scrollbar-thumb-white/25"
      >
        {navGroups.map((g) => (
          <div key={g.group} className="space-y-1">
            <div className="px-3 pb-1.5 pt-1 text-[11px] font-semibold text-[#BAE6FD] tracking-normal">
              {g.group}
            </div>
            {g.items.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  type="button"
                  key={item.id}
                  aria-current={isActive ? "page" : undefined}
                  onClick={() => handleSelectTab(item.id)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-md text-xs transition-colors group relative cursor-pointer ${
                    isActive
                      ? "bg-white text-[#0B192C] font-semibold shadow-sm before:absolute before:left-0 before:top-1.5 before:bottom-1.5 before:w-1 before:rounded-r before:bg-[#8FD9FB]"
                      : "text-white/90 hover:text-white hover:bg-white/15 font-medium"
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Icon
                      className={`w-4 h-4 shrink-0 transition-colors ${
                        isActive ? "text-[#0369A1]" : "text-[#BAE6FD] group-hover:text-white"
                      }`}
                    />
                    <span>{item.label}</span>
                  </div>

                  {item.badge && (
                    <span
                      className={`text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded text-center leading-none ${
                        item.badgeVariant === "amber"
                          ? "bg-amber-200 text-[#0B192C] border border-amber-300"
                          : isActive
                            ? "bg-[#8FD9FB] text-[#0B192C] border border-[#6BC8F5]"
                            : "bg-white/20 text-white border border-white/25"
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}

        {/* AI Document Scanner Direct Workspace Link (hidden from Student Portal) */}
        {role !== "student" && (
          <div className="space-y-1 pt-2 border-t border-white/15">
            <div className="px-3 pb-1.5 pt-1 text-[11px] font-semibold text-[#BAE6FD] tracking-normal">
              Tools
            </div>
            <Link
              to="/scanner"
              onClick={() => {
                if (onCloseMobile) onCloseMobile();
              }}
              className="w-full flex items-center justify-between px-3 py-2.5 rounded-md text-xs text-white/90 hover:text-white hover:bg-white/15 font-medium transition-colors group"
            >
              <div className="flex items-center gap-2.5">
                <ScanText className="w-4 h-4 shrink-0 text-[#BAE6FD] group-hover:text-white transition-colors" />
                <span>AI Document Scanner</span>
              </div>
            </Link>
          </div>
        )}
      </nav>

      {/* Grounded Institutional Context Footer */}
      <div className="p-3 border-t border-white/15 bg-[#025483] shrink-0">
        <div className="flex items-center justify-between px-2 py-1 text-[11px] text-white">
          <div className="flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#8FD9FB]" />
            <span>Multi-tenant scoped</span>
          </div>
          <span className="text-[10px] font-mono text-[#BAE6FD]">RBAC v2.1</span>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Persistent Sidebar — full viewport height below sticky h-14 Header */}
      <aside className="hidden md:flex shrink-0 sticky top-14 h-[calc(100vh-3.5rem)] self-start">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div
            className="fixed inset-0 bg-slate-900/25 transition-opacity"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-50 h-full w-64 shadow-lg animate-in slide-in-from-left duration-200">
            {sidebarContent}
          </div>
        </div>
      )}
    </>
  );
}
