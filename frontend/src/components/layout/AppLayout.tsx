import React, { useState, useEffect, useCallback, Suspense, lazy } from "react";
import { Sidebar, type TeacherTab, type StudentTab, type AdminTab } from "./Sidebar";
import { Header } from "./Header";
import { useAuth } from "@/services/auth";
import { academicApi, subscribeData } from "@/services/academicApi";
import { AddStudentModal } from "@/components/common/AddStudentModal";

// Lazy-loaded role & feature views for optimal route/tab code splitting
const AdminPortal = lazy(() =>
  import("@/features/admin/AdminPortal").then((m) => ({ default: m.AdminPortal })),
);

// Teacher Views
const TeacherOverview = lazy(() =>
  import("@/features/dashboard/TeacherOverview").then((m) => ({ default: m.TeacherOverview })),
);
const StudentSpreadsheet = lazy(() =>
  import("@/features/roster/StudentSpreadsheet").then((m) => ({ default: m.StudentSpreadsheet })),
);
const SectionManager = lazy(() =>
  import("@/features/roster/SectionManager").then((m) => ({ default: m.SectionManager })),
);
const MarksManager = lazy(() =>
  import("@/features/marks/MarksManager").then((m) => ({ default: m.MarksManager })),
);
const GroupProjectsManager = lazy(() =>
  import("@/features/projects/GroupProjectsManager").then((m) => ({
    default: m.GroupProjectsManager,
  })),
);
const AssignmentManager = lazy(() =>
  import("@/features/submissions/AssignmentManager").then((m) => ({
    default: m.AssignmentManager,
  })),
);
const TeacherReports = lazy(() =>
  import("@/features/marks/TeacherReports").then((m) => ({ default: m.TeacherReports })),
);
const TeacherAnnouncements = lazy(() =>
  import("@/features/announcements/TeacherAnnouncements").then((m) => ({
    default: m.TeacherAnnouncements,
  })),
);

// Student Views
const StudentOverview = lazy(() =>
  import("@/features/dashboard/StudentOverview").then((m) => ({ default: m.StudentOverview })),
);
const StudentAssignments = lazy(() =>
  import("@/features/submissions/StudentAssignments").then((m) => ({
    default: m.StudentAssignments,
  })),
);
const StudentGroupProject = lazy(() =>
  import("@/features/projects/StudentGroupProject").then((m) => ({
    default: m.StudentGroupProject,
  })),
);
const StudentMarks = lazy(() =>
  import("@/features/marks/StudentMarks").then((m) => ({ default: m.StudentMarks })),
);
const StudentAnnouncements = lazy(() =>
  import("@/features/announcements/StudentAnnouncements").then((m) => ({
    default: m.StudentAnnouncements,
  })),
);
const StudentProfile = lazy(() =>
  import("@/features/profile/StudentProfile").then((m) => ({ default: m.StudentProfile })),
);
const StudyNotesVault = lazy(() =>
  import("@/features/workspace/StudyNotesVault").then((m) => ({ default: m.StudyNotesVault })),
);
const ProjectsLabRepository = lazy(() =>
  import("@/features/workspace/ProjectsLabRepository").then((m) => ({
    default: m.ProjectsLabRepository,
  })),
);
const TeamFinder = lazy(() =>
  import("@/features/workspace/TeamFinder").then((m) => ({ default: m.TeamFinder })),
);

const VALID_STUDENT_TABS = new Set<StudentTab>([
  "overview",
  "assignments",
  "group",
  "marks",
  "announcements",
  "profile",
  "notes-vault",
  "projects-lab",
  "team-finder",
]);

function readInitialStudentTab(): StudentTab {
  if (typeof window === "undefined") return "overview";
  const tab = new URLSearchParams(window.location.search).get("tab") as StudentTab | null;
  return tab && VALID_STUDENT_TABS.has(tab) ? tab : "overview";
}

function WorkspaceFallback() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-600"
    >
      Loading workspace module...
    </div>
  );
}

export function AppLayout() {
  const { user, isTeacher, isStudent, isAdmin, studentProfile } = useAuth();

  // Tab State
  const [teacherTab, setTeacherTab] = useState<TeacherTab>("overview");
  const [studentTab, setStudentTab] = useState<StudentTab>(readInitialStudentTab);
  const [adminTab, setAdminTab] = useState<AdminTab>("faculty");

  const handleStudentTabChange = (tab: StudentTab) => {
    setStudentTab(tab);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (tab === "overview") url.searchParams.delete("tab");
      else url.searchParams.set("tab", tab);
      window.history.replaceState({}, "", url.toString());
    }
  };
  const [targetSpreadsheetSectionId, setTargetSpreadsheetSectionId] = useState<string | undefined>(
    undefined,
  );

  // Global modals
  const [addStudentOpen, setAddStudentOpen] = useState(false);
  const [addStudentSectionId, setAddStudentSectionId] = useState<string | undefined>(undefined);

  // Search state
  const [searchQuery, setSearchQuery] = useState("");

  // Mobile menu drawer & desktop collapse rail state
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handlePopState = () => {
      setStudentTab(readInitialStudentTab());
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  const [pendingApprovalsCount, setPendingApprovalsCount] = useState(0);
  const [activeAssignmentsCount, setActiveAssignmentsCount] = useState(0);

  const refreshSidebarCounts = useCallback(async () => {
    if (!user) {
      setPendingApprovalsCount(0);
      setActiveAssignmentsCount(0);
      return;
    }

    if (isTeacher) {
      const res = await academicApi.getTeacherGroupRequests();
      if (res.success && res.data) {
        setPendingApprovalsCount(res.data.filter((r) => r.status === "Pending").length);
      }
      setActiveAssignmentsCount(0);
    } else if (isStudent && studentProfile) {
      const res = await academicApi.getStudentAssignments();
      if (res.success && res.data) {
        setActiveAssignmentsCount(res.data.filter((a) => a.status === "Active").length);
      }
      setPendingApprovalsCount(0);
    } else {
      setPendingApprovalsCount(0);
      setActiveAssignmentsCount(0);
    }
  }, [user, isTeacher, isStudent, studentProfile]);

  useEffect(() => {
    void refreshSidebarCounts();
    return subscribeData(() => {
      void refreshSidebarCounts();
    });
  }, [refreshSidebarCounts]);

  if (!user) return null;

  // Title mapping
  const getTeacherTitle = (tab: TeacherTab) => {
    switch (tab) {
      case "overview":
        return "Teacher Workspace Overview";
      case "students":
        return "Students Spreadsheet & Marksheet";
      case "sections":
        return "Class & Section Management";
      case "assignments":
        return "Coursework & Assignments";
      case "groups":
        return "Project Groups & Student Proposals";
      case "marks":
        return "Marks & Academic Results Gradebook";
      case "reports":
        return "Academic Performance Reports";
      case "announcements":
        return "Class Announcements";
    }
  };

  const getStudentTitle = (tab: StudentTab) => {
    switch (tab) {
      case "overview":
        return "Student Academic Dashboard";
      case "assignments":
        return "My Course Assignments";
      case "group":
        return "My Project Group";
      case "marks":
        return "My Academic Marksheet";
      case "announcements":
        return "Teacher Notices & Bulletins";
      case "profile":
        return "Student Profile";
      case "notes-vault":
        return "Study Notes & Resources Vault";
      case "projects-lab":
        return "Projects & Lab Repository";
      case "team-finder":
        return "Team Finder";
    }
  };

  const getAdminTitle = (tab: AdminTab) => {
    switch (tab) {
      case "faculty":
        return "Institution Faculty Provisioning";
      case "audit-logs":
        return "Security Audit Logs";
    }
  };

  const pageTitle = isAdmin
    ? getAdminTitle(adminTab)
    : isTeacher
      ? getTeacherTitle(teacherTab)
      : getStudentTitle(studentTab);

  const handleTeacherNavigate = (tab: string, sectionId?: string) => {
    setTeacherTab(tab as TeacherTab);
    if (sectionId) {
      setTargetSpreadsheetSectionId(sectionId);
    }
  };

  return (
    <div className="min-h-screen bg-[#EFF3F6] text-[#1A2B4C] flex flex-col font-sans">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:px-4 focus:py-2 focus:bg-[#1E88E5] focus:text-white focus:rounded-lg focus:text-xs focus:font-semibold"
      >
        Skip to main content
      </a>
      {/* Top Header */}
      <Header
        currentTitle={pageTitle}
        onSearch={isTeacher && teacherTab === "students" ? (q) => setSearchQuery(q) : undefined}
        searchQuery={searchQuery}
        onToggleMobileMenu={() => setMobileMenuOpen((prev) => !prev)}
        isMobileMenuOpen={mobileMenuOpen}
      />

      {/* Main Body */}
      <div className="flex-1 flex items-stretch min-h-[calc(100vh-3.5rem)]">
        {/* Sidebar */}
        <Sidebar
          role={user.role}
          activeTab={isAdmin ? adminTab : isTeacher ? teacherTab : studentTab}
          onTabChange={(tab) => {
            if (isAdmin) setAdminTab(tab as AdminTab);
            else if (isTeacher) setTeacherTab(tab as TeacherTab);
            else handleStudentTabChange(tab as StudentTab);
            setMobileMenuOpen(false);
          }}
          pendingApprovalsCount={pendingApprovalsCount}
          activeAssignmentsCount={activeAssignmentsCount}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((prev) => !prev)}
        />

        {/* Dynamic Content Pane */}
        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 min-w-0 max-w-7xl mx-auto w-full space-y-6 focus:outline-none"
        >
          <Suspense fallback={<WorkspaceFallback />}>
            {isAdmin ? (
              <AdminPortal activeTab={adminTab} />
            ) : isTeacher ? (
              <>
                {teacherTab === "overview" && (
                  <TeacherOverview
                    onNavigate={handleTeacherNavigate}
                    onOpenAddStudent={() => {
                      setAddStudentSectionId(undefined);
                      setAddStudentOpen(true);
                    }}
                    onOpenCreateSection={() => setTeacherTab("sections")}
                    onOpenCreateAssignment={() => setTeacherTab("assignments")}
                  />
                )}

                {teacherTab === "students" && (
                  <StudentSpreadsheet
                    initialSectionId={targetSpreadsheetSectionId}
                    externalSearchQuery={searchQuery}
                    onOpenAddStudent={() => {
                      setAddStudentSectionId(targetSpreadsheetSectionId);
                      setAddStudentOpen(true);
                    }}
                  />
                )}

                {teacherTab === "sections" && (
                  <SectionManager
                    onOpenSpreadsheetForSection={(secId) => {
                      setTargetSpreadsheetSectionId(secId);
                      setTeacherTab("students");
                    }}
                    onOpenAddStudent={(secId) => {
                      setAddStudentSectionId(secId);
                      setAddStudentOpen(true);
                    }}
                  />
                )}

                {teacherTab === "assignments" && <AssignmentManager />}

                {teacherTab === "groups" && <GroupProjectsManager />}

                {teacherTab === "marks" && <MarksManager />}

                {teacherTab === "reports" && <TeacherReports />}

                {teacherTab === "announcements" && <TeacherAnnouncements />}
              </>
            ) : (
              <>
                {studentProfile ? (
                  <>
                    {studentTab === "overview" && (
                      <StudentOverview
                        student={studentProfile}
                        onNavigate={(tab) => handleStudentTabChange(tab as StudentTab)}
                      />
                    )}

                    {studentTab === "assignments" && (
                      <StudentAssignments student={studentProfile} />
                    )}

                    {studentTab === "group" && <StudentGroupProject student={studentProfile} />}

                    {studentTab === "marks" && <StudentMarks student={studentProfile} />}

                    {studentTab === "announcements" && (
                      <StudentAnnouncements student={studentProfile} />
                    )}

                    {studentTab === "profile" && <StudentProfile student={studentProfile} />}
                  </>
                ) : studentTab === "notes-vault" ||
                  studentTab === "projects-lab" ||
                  studentTab === "team-finder" ? null : (
                  <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-slate-600 space-y-2">
                    <p className="text-sm font-semibold text-slate-900">
                      Student Roster Link Pending
                    </p>
                    <p className="text-xs text-slate-500 max-w-md mx-auto">
                      Your account ({user.email}) is verified, but you are not yet linked to an
                      active class enrollment. Ask your faculty instructor to add your institutional
                      email to your section, then refresh.
                    </p>
                  </div>
                )}
                {studentTab === "notes-vault" && <StudyNotesVault currentUserId={user.id} />}
                {studentTab === "projects-lab" && <ProjectsLabRepository currentUserId={user.id} />}
                {studentTab === "team-finder" && <TeamFinder currentUserId={user.id} />}
              </>
            )}
          </Suspense>
        </main>
      </div>

      {/* Global Add Student Modal */}
      <AddStudentModal
        open={addStudentOpen}
        onClose={() => setAddStudentOpen(false)}
        defaultSectionId={addStudentSectionId}
      />
    </div>
  );
}
