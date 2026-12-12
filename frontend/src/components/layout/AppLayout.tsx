import React, { useState, useEffect, useCallback } from "react";
import { Sidebar, type TeacherTab, type StudentTab, type AdminTab } from "./Sidebar";
import { Header } from "./Header";
import { useAuth } from "@/services/auth";
import { academicApi, subscribeData } from "@/services/academicApi";
import { AddStudentModal } from "@/components/common/AddStudentModal";

// Admin Views
import { AdminPortal } from "@/features/admin/AdminPortal";

// Teacher Views
import { TeacherOverview } from "@/features/dashboard/TeacherOverview";
import { StudentSpreadsheet } from "@/features/roster/StudentSpreadsheet";
import { SectionManager } from "@/features/roster/SectionManager";
import { MarksManager } from "@/features/marks/MarksManager";
import { GroupProjectsManager } from "@/features/projects/GroupProjectsManager";
import { AssignmentManager } from "@/features/submissions/AssignmentManager";
import { TeacherReports } from "@/features/marks/TeacherReports";
import { TeacherAnnouncements } from "@/features/announcements/TeacherAnnouncements";

// Student Views
import { StudentOverview } from "@/features/dashboard/StudentOverview";
import { StudentAssignments } from "@/features/submissions/StudentAssignments";
import { StudentGroupProject } from "@/features/projects/StudentGroupProject";
import { StudentMarks } from "@/features/marks/StudentMarks";
import { StudentAnnouncements } from "@/features/announcements/StudentAnnouncements";
import { StudentProfile } from "@/features/profile/StudentProfile";
import { StudentMarketplace } from "@/features/marketplace/StudentMarketplace";

export function AppLayout() {
  const { user, isTeacher, isStudent, isAdmin, studentProfile } = useAuth();

  // Tab State
  const [teacherTab, setTeacherTab] = useState<TeacherTab>("overview");
  const [studentTab, setStudentTab] = useState<StudentTab>("overview");
  const [adminTab, setAdminTab] = useState<AdminTab>("faculty");
  const [targetSpreadsheetSectionId, setTargetSpreadsheetSectionId] = useState<string | undefined>(
    undefined,
  );

  // Global modals
  const [addStudentOpen, setAddStudentOpen] = useState(false);
  const [addStudentSectionId, setAddStudentSectionId] = useState<string | undefined>(undefined);

  // Search state
  const [searchQuery, setSearchQuery] = useState("");

  // Mobile menu drawer state
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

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
      case "marketplace":
        return "Campus Student Marketplace";
      case "profile":
        return "Student Profile";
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
    <div className="min-h-screen bg-[#F8FAFC] text-slate-800 flex flex-col font-sans">
      {/* Top Header */}
      <Header
        currentTitle={pageTitle}
        onSearch={isTeacher && teacherTab === "students" ? (q) => setSearchQuery(q) : undefined}
        searchQuery={searchQuery}
        onToggleMobileMenu={() => setMobileMenuOpen((prev) => !prev)}
        isMobileMenuOpen={mobileMenuOpen}
      />

      {/* Main Body */}
      <div className="flex-1 flex overflow-hidden">
        {/* Sidebar */}
        <Sidebar
          role={user.role}
          activeTab={isAdmin ? adminTab : isTeacher ? teacherTab : studentTab}
          onTabChange={(tab) => {
            if (isAdmin) setAdminTab(tab as AdminTab);
            else if (isTeacher) setTeacherTab(tab as TeacherTab);
            else setStudentTab(tab as StudentTab);
            setMobileMenuOpen(false);
          }}
          pendingApprovalsCount={pendingApprovalsCount}
          activeAssignmentsCount={activeAssignmentsCount}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
        />

        {/* Dynamic Content Pane */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 min-w-0 max-w-7xl mx-auto w-full space-y-6">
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
                      onNavigate={(tab) => setStudentTab(tab as StudentTab)}
                    />
                  )}

                  {studentTab === "assignments" && <StudentAssignments student={studentProfile} />}

                  {studentTab === "group" && <StudentGroupProject student={studentProfile} />}

                  {studentTab === "marks" && <StudentMarks student={studentProfile} />}

                  {studentTab === "announcements" && (
                    <StudentAnnouncements student={studentProfile} />
                  )}

                  {studentTab === "profile" && <StudentProfile student={studentProfile} />}
                </>
              ) : studentTab === "marketplace" ? null : (
                <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-slate-600 space-y-2">
                  <p className="text-sm font-semibold text-slate-900">
                    Student Roster Link Pending
                  </p>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    Your account ({user.email}) is verified, but you are not yet linked to an active
                    class enrollment. Ask your faculty instructor to add your institutional email to
                    your section, then refresh.
                  </p>
                </div>
              )}
              {studentTab === "marketplace" && <StudentMarketplace currentUserId={user.id} />}
            </>
          )}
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
