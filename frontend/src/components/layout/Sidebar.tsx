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

  const navGroups = role === "teacher" ? teacherNavGroups : studentNavGroups;

  const handleSelectTab = (tabId: string) => {
    onTabChange(tabId);
    if (onCloseMobile) {
      onCloseMobile();
    }
  };

  const sidebarContent = (
    <div className="w-64 border-r border-[#171717]/8 bg-white text-[#171717] flex flex-col shrink-0 h-full select-none">
      {/* Workspace Context Header */}
      <div className="p-4 border-b border-[#171717]/8">
        <div className="flex items-center justify-between p-2 rounded-lg bg-[#fafafa] border border-[#171717]/8">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-md bg-white border border-[#171717]/10 text-[#525252] flex items-center justify-center shrink-0">
              {role === "teacher" ? (
                <GraduationCap className="w-4 h-4" strokeWidth={1.5} />
              ) : (
                <Users className="w-4 h-4" strokeWidth={1.5} />
              )}
            </div>
            <div className="min-w-0">
              <div className="text-sm font-medium text-[#171717] truncate">
                {role === "teacher" ? "Faculty workspace" : "Student portal"}
              </div>
              <div className="text-xs text-[#737373] truncate">
                {role === "teacher" ? "Dept. of CS" : "Verified student"}
              </div>
            </div>
          </div>

          {onCloseMobile && (
            <button
              onClick={onCloseMobile}
              className="md:hidden p-1.5 text-[#737373] hover:text-[#171717] rounded-md hover:bg-[#f4f4f5] transition-colors"
              aria-label="Close navigation"
            >
              <X className="w-4 h-4" strokeWidth={1.5} />
            </button>
          )}
        </div>
      </div>

      {/* Navigation Sections: 4px grid, 36px rows, 24px above / 8px below labels */}
      <nav className="flex-1 px-4 py-2 overflow-y-auto">
        {navGroups.map((g, groupIdx) => (
          <div key={g.group} className={groupIdx === 0 ? "mt-2" : "mt-6"}>
            <div className="px-2 mb-2 text-xs font-normal text-[#737373]">{g.group}</div>
            <div className="space-y-1">
              {g.items.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => handleSelectTab(item.id)}
                    className={`w-full h-9 flex items-center justify-between px-2.5 rounded-lg text-sm transition-colors relative ${
                      isActive
                        ? "bg-[#f4f4f5] text-[#171717] font-medium before:absolute before:left-0 before:top-2 before:bottom-2 before:w-0.5 before:rounded-r before:bg-[#6f3f75]"
                        : "bg-transparent text-[#525252] hover:text-[#171717] hover:bg-[#fafafa] font-normal"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          isActive ? "text-[#171717]" : "text-[#737373]"
                        }`}
                        strokeWidth={1.5}
                      />
                      <span className="truncate">{item.label}</span>
                    </div>

                    {item.badge && (
                      <span className="text-xs font-mono text-[#737373] tabular-nums">
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}

        {/* Tools */}
        <div className="mt-6">
          <div className="px-2 mb-2 text-xs font-normal text-[#737373]">Tools</div>
          <Link
            to="/scanner"
            className="w-full h-9 flex items-center gap-2.5 px-2.5 rounded-lg text-sm font-normal text-[#525252] hover:text-[#171717] hover:bg-[#fafafa] transition-colors"
          >
            <ScanText className="w-4 h-4 text-[#737373] shrink-0" strokeWidth={1.5} />
            <span>Subject scanner</span>
          </Link>
        </div>
      </nav>

      {/* Quiet Institutional Context Footer */}
      <div className="p-4 border-t border-[#171717]/8">
        <div className="flex items-center justify-between px-1 text-xs text-[#737373]">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#737373]" strokeWidth={1.5} />
            <span>Scoped workspace</span>
          </div>
          <span className="font-mono tabular-nums">v2.1</span>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Persistent Sidebar */}
      <aside className="hidden md:block shrink-0 h-full">{sidebarContent}</aside>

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
