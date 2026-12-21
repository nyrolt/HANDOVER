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
  ScanText,
  Library,
  FolderKanban,
  UsersRound,
  PanelLeftClose,
  PanelLeftOpen,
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
  | "overview"
  | "assignments"
  | "group"
  | "marks"
  | "announcements"
  | "profile"
  | "notes-vault"
  | "projects-lab"
  | "team-finder";

export type AdminTab = "faculty" | "audit-logs";

interface SidebarProps {
  role: UserRole;
  activeTab: string;
  onTabChange: (tab: string) => void;
  pendingApprovalsCount?: number;
  activeAssignmentsCount?: number;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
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
  collapsed = false,
  onToggleCollapse,
}: SidebarProps) {
  const teacherNavGroups: Array<{ group: string; items: NavItem[] }> = [
    {
      group: "Core workspace",
      items: [
        { id: "overview", label: "Overview", icon: LayoutDashboard },
        { id: "students", label: "Students", icon: Users },
        { id: "sections", label: "Sections", icon: FolderGit2 },
        { id: "assignments", label: "Assignments", icon: BookOpen },
        {
          id: "groups",
          label: "Project groups",
          icon: Layers,
          badge: pendingApprovalsCount > 0 ? `${pendingApprovalsCount}` : undefined,
          badgeVariant: "amber",
        },
      ],
    },
    {
      group: "Evaluation & communication",
      items: [
        { id: "marks", label: "Marks & grades", icon: Award },
        { id: "reports", label: "Reports", icon: BarChart3 },
        { id: "announcements", label: "Announcements", icon: Bell },
      ],
    },
  ];

  const studentNavGroups: Array<{ group: string; items: NavItem[] }> = [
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
          badgeVariant: "default",
        },
      ],
    },
    {
      group: "Collaboration",
      items: [
        { id: "group", label: "My project group", icon: Layers },
        { id: "announcements", label: "Announcements", icon: Bell },
        { id: "profile", label: "Profile", icon: UserCheck },
      ],
    },
    {
      group: "Academic workspace",
      items: [
        { id: "notes-vault", label: "Study Notes Vault", icon: Library },
        { id: "projects-lab", label: "Projects & Lab Repository", icon: FolderKanban },
        { id: "team-finder", label: "Team Finder", icon: UsersRound },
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

  const renderSidebarContent = (isCompact: boolean) => (
    <div
      className={`${
        isCompact ? "w-[72px]" : "w-64"
      } border-r border-slate-200/90 bg-white text-[#1A2B4C] flex flex-col shrink-0 h-full select-none transition-[width] duration-200`}
    >
      {/* Workspace Context Header */}
      <div className="p-3 border-b border-slate-100">
        <div
          className={`flex items-center ${
            isCompact ? "justify-center p-2" : "justify-between p-2.5"
          } rounded-xl bg-[#F0F6FC] border border-[#4FC3F7]/35`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#E1F0FF] border border-[#4FC3F7]/40 text-[#1E88E5] flex items-center justify-center shrink-0">
              {role === "admin" ? (
                <ShieldCheck className="w-4 h-4 text-[#1E88E5]" />
              ) : role === "teacher" ? (
                <GraduationCap className="w-4 h-4 text-[#1E88E5]" />
              ) : (
                <Users className="w-4 h-4 text-[#1E88E5]" />
              )}
            </div>
            {!isCompact && (
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#1A2B4C] truncate">
                  {role === "admin"
                    ? "Admin Console"
                    : role === "teacher"
                      ? "Faculty Workspace"
                      : "Student Portal"}
                </div>
                <div className="flex items-center gap-1.5 mt-0.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#29B6F6]" />
                  <span className="text-[11px] text-slate-500 truncate">
                    {role === "admin"
                      ? "Institution Admin"
                      : role === "teacher"
                        ? "Dept. of CS"
                        : "Verified Student"}
                  </span>
                </div>
              </div>
            )}
          </div>

          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              className="md:hidden p-1 text-slate-500 hover:text-[#1A2B4C] rounded-md hover:bg-[#E1F0FF] cursor-pointer"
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
        className="flex-1 px-2.5 py-4 space-y-5 overflow-y-auto"
      >
        {navGroups.map((g, idx) => (
          <div
            key={g.group}
            className={`space-y-1 ${idx > 0 ? "pt-3 border-t border-slate-100" : ""}`}
          >
            {!isCompact && (
              <div className="px-3 pb-1 text-[11px] font-semibold text-slate-500 tracking-wide">
                {g.group}
              </div>
            )}
            {g.items.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  type="button"
                  key={item.id}
                  aria-current={isActive ? "page" : undefined}
                  aria-label={isCompact ? item.label : undefined}
                  title={isCompact ? item.label : undefined}
                  onClick={() => handleSelectTab(item.id)}
                  className={`w-full flex items-center ${
                    isCompact ? "justify-center px-2" : "justify-between px-3"
                  } py-2.5 rounded-lg text-xs transition-colors group relative cursor-pointer ${
                    isActive
                      ? "bg-[#D9F2FF] text-[#1E88E5] font-semibold"
                      : "text-[#1A2B4C] hover:bg-[#F0F6FC] hover:text-[#1E88E5] font-medium"
                  }`}
                >
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-[#29B6F6]"
                    />
                  )}
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-4 h-4 shrink-0 transition-colors ${
                        isActive ? "text-[#1E88E5]" : "text-slate-500 group-hover:text-[#1E88E5]"
                      }`}
                    />
                    {!isCompact && <span className="truncate">{item.label}</span>}
                  </div>

                  {!isCompact && item.badge && (
                    <span
                      className={`text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded text-center leading-none ${
                        item.badgeVariant === "amber"
                          ? "bg-amber-50 text-amber-700 border border-amber-200"
                          : isActive
                            ? "bg-white text-[#1E88E5] border border-[#4FC3F7]/50"
                            : "bg-[#E1F0FF] text-[#1E88E5]"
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
          <div className="space-y-1 pt-3 border-t border-slate-100">
            {!isCompact && (
              <div className="px-3 pb-1 text-[11px] font-semibold text-slate-500 tracking-wide">
                Tools
              </div>
            )}
            <Link
              to="/scanner"
              title={isCompact ? "AI Document Scanner" : undefined}
              aria-label={isCompact ? "AI Document Scanner" : undefined}
              onClick={() => {
                if (onCloseMobile) onCloseMobile();
              }}
              className={`w-full flex items-center ${
                isCompact ? "justify-center px-2" : "justify-between px-3"
              } py-2.5 rounded-lg text-xs text-[#1A2B4C] hover:bg-[#F0F6FC] hover:text-[#1E88E5] font-medium transition-colors group`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <ScanText className="w-4 h-4 shrink-0 text-slate-500 group-hover:text-[#1E88E5] transition-colors" />
                {!isCompact && <span className="truncate">AI Document Scanner</span>}
              </div>
            </Link>
          </div>
        )}
      </nav>

      {/* Collapse Toggle + Grounded Institutional Context Footer */}
      <div className="p-2.5 border-t border-slate-100 bg-[#F0F6FC]/70 shrink-0 space-y-2">
        {onToggleCollapse && (
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={isCompact ? "Expand sidebar" : "Collapse sidebar"}
            title={isCompact ? "Expand sidebar" : "Collapse sidebar"}
            className={`hidden md:flex w-full items-center ${
              isCompact ? "justify-center" : "justify-between px-2.5"
            } py-1.5 rounded-lg text-[11px] font-medium text-slate-600 hover:bg-[#E1F0FF] hover:text-[#1E88E5] transition-colors cursor-pointer`}
          >
            {!isCompact && <span>Collapse rail</span>}
            {isCompact ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>
        )}
        {!isCompact && (
          <div className="flex items-center justify-between px-2 py-1 text-[11px] text-[#1A2B4C] font-medium">
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#1E88E5]" />
              <span>Multi-tenant scoped</span>
            </div>
            <span className="text-[10px] font-mono text-slate-500">RBAC v2.1</span>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Persistent Sidebar — full viewport height below sticky h-14 Header */}
      <aside className="hidden md:flex shrink-0 sticky top-14 h-[calc(100vh-3.5rem)] self-start">
        {renderSidebarContent(collapsed)}
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div
            className="fixed inset-0 bg-[#1A2B4C]/30 backdrop-blur-[1px] transition-opacity"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-50 h-full w-64 shadow-xl animate-in slide-in-from-left duration-200">
            {renderSidebarContent(false)}
          </div>
        </div>
      )}
    </>
  );
}
