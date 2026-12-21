import { authController } from "../modules/auth/auth.controller";
import { teacherController } from "../modules/academic/teacher.controller";
import { studentController } from "../modules/academic/student.controller";
import { marksController } from "../modules/academic/marks.controller";
import { submissionController } from "../modules/submissions/submission.controller";
import { verificationController } from "../modules/submissions/verification.controller";
import { adminController } from "../modules/admin/admin.controller";
import { subjectScannerController } from "../modules/scanner/subjectScanner.controller";
import { workspaceController } from "../modules/workspace/workspace.controller";
import { authenticate, requireRole, NextFunction } from "../middleware/auth.middleware";
import { PersistentRateLimiter } from "../modules/security/persistentRateLimiter";
import { csrfProtection } from "../middleware/csrf.middleware";

const heavyOpsLimiter = new PersistentRateLimiter(20, 60);
const persistentSensitiveLimiter = new PersistentRateLimiter(25, 60);

const sensitiveOpsRateLimit = async (
  req: ControllerRequest,
  res: ControllerResponse,
  next: NextFunction,
) => {
  const key = `ops:${req.user?.id || req.ip || "anonymous"}:${req.method || "POST"}`;
  const result = await persistentSensitiveLimiter.check(key);
  if (!result.allowed) {
    res.status(429).json({
      success: false,
      error: `Too many requests. Please try again in ${result.resetSeconds} seconds.`,
    });
    return;
  }
  next();
};
const heavyOpsRateLimit = async (
  req: ControllerRequest,
  res: ControllerResponse,
  next: NextFunction,
) => {
  const key = `heavy:${req.user?.id || req.ip || "anonymous"}`;
  const result = await heavyOpsLimiter.check(key);
  if (!result.allowed) {
    res.status(429).json({
      success: false,
      error: `Too many requests. Please try again in ${result.resetSeconds} seconds.`,
    });
    return;
  }
  next();
};
import { ControllerRequest, ControllerResponse } from "../modules/auth/auth.controller";

/**
 * Route handler descriptor for server router
 */
export interface RouteDefinition {
  method: "GET" | "POST" | "PUT" | "DELETE" | "PATCH";
  path: string;
  middlewares?: Array<
    (req: ControllerRequest, res: ControllerResponse, next: NextFunction) => void | Promise<unknown>
  >;
  handler: (req: ControllerRequest, res: ControllerResponse) => Promise<unknown> | unknown;
}

export const apiRoutes: RouteDefinition[] = [
  // --- AUTHENTICATION ROUTES ---
  {
    method: "GET",
    path: "/api/auth/csrf",
    handler: (req, res) => authController.getCsrfToken(req, res),
  },
  {
    method: "POST",
    path: "/api/auth/register",
    middlewares: [csrfProtection],
    handler: (req, res) =>
      authController.register(req as ControllerRequest<Record<string, unknown>>, res),
  },
  {
    method: "POST",
    path: "/api/auth/login",
    middlewares: [csrfProtection],
    handler: (req, res) =>
      authController.login(req as ControllerRequest<{ email: string; password?: string }>, res),
  },
  {
    method: "POST",
    path: "/api/auth/logout",
    middlewares: [csrfProtection],
    handler: (req, res) => authController.logout(req, res),
  },
  {
    method: "GET",
    path: "/api/auth/me",
    middlewares: [authenticate],
    handler: (req, res) => authController.getMe(req, res),
  },

  // --- TEACHER ROUTES (Requires Faculty Role) ---
  {
    method: "GET",
    path: "/api/teacher/dashboard",
    middlewares: [authenticate, requireRole("teacher")],
    handler: (req, res) => teacherController.getDashboard(req, res),
  },
  {
    method: "GET",
    path: "/api/teacher/activity",
    middlewares: [authenticate, requireRole("teacher")],
    handler: (req, res) => teacherController.getActivity(req, res),
  },
  {
    method: "GET",
    path: "/api/teacher/sections",
    middlewares: [authenticate, requireRole("teacher")],
    handler: (req, res) => teacherController.getSections(req, res),
  },
  {
    method: "POST",
    path: "/api/teacher/sections",
    middlewares: [authenticate, requireRole("teacher"), csrfProtection],
    handler: (req, res) =>
      teacherController.createSection(
        req as ControllerRequest<{
          sectionName: string;
          courseName: string;
          academicYear: string;
        }>,
        res,
      ),
  },
  {
    method: "PUT",
    path: "/api/teacher/sections/:sectionId",
    middlewares: [authenticate, requireRole("teacher"), csrfProtection],
    handler: (req, res) =>
      teacherController.updateSection(
        req as ControllerRequest<{
          sectionName?: string | undefined;
          courseName?: string | undefined;
          academicYear?: string | undefined;
        }>,
        res,
      ),
  },
  {
    method: "DELETE",
    path: "/api/teacher/sections/:sectionId",
    middlewares: [authenticate, requireRole("teacher"), csrfProtection],
    handler: (req, res) => teacherController.deleteSection(req, res),
  },
  {
    method: "GET",
    path: "/api/teacher/sections/:sectionId/students",
    middlewares: [authenticate, requireRole("teacher")],
    handler: (req, res) => teacherController.getSectionStudents(req, res),
  },
  {
    method: "POST",
    path: "/api/teacher/students/import/:sectionId",
    middlewares: [authenticate, requireRole("teacher"), csrfProtection],
    handler: (req, res) =>
      teacherController.importCSV(req as ControllerRequest<{ csvContent: string }>, res),
  },
  {
    method: "GET",
    path: "/api/teacher/marks/export/:sectionId",
    middlewares: [authenticate, requireRole("teacher")],
    handler: (req, res) => teacherController.exportCSV(req, res),
  },
  {
    method: "POST",
    path: "/api/teacher/students",
    middlewares: [authenticate, requireRole("teacher"), csrfProtection],
    handler: (req, res) =>
      teacherController.addStudent(
        req as ControllerRequest<{
          name: string;
          email: string;
          rollNumber: string;
          sectionId: string;
        }>,
        res,
      ),
  },
  {
    method: "PUT",
    path: "/api/teacher/students/:studentId",
    middlewares: [authenticate, requireRole("teacher"), csrfProtection],
    handler: (req, res) =>
      teacherController.updateStudent(
        req as ControllerRequest<{
          name?: string | undefined;
          email?: string | undefined;
          rollNumber?: string | undefined;
        }>,
        res,
      ),
  },
  {
    method: "DELETE",
    path: "/api/teacher/students/:studentId",
    middlewares: [authenticate, requireRole("teacher"), csrfProtection],
    handler: (req, res) => teacherController.removeStudent(req, res),
  },
  {
    method: "GET",
    path: "/api/teacher/assignments",
    middlewares: [authenticate, requireRole("teacher")],
    handler: (req, res) => teacherController.getAssignments(req, res),
  },
  {
    method: "POST",
    path: "/api/teacher/assignments",
    middlewares: [authenticate, requireRole("teacher"), csrfProtection],
    handler: (req, res) =>
      teacherController.createAssignment(
        req as ControllerRequest<{
          title: string;
          subject: string;
          description: string;
          sectionId: string;
          deadline: string;
        }>,
        res,
      ),
  },
  {
    method: "PUT",
    path: "/api/teacher/assignments/:assignmentId",
    middlewares: [authenticate, requireRole("teacher"), csrfProtection],
    handler: (req, res) =>
      teacherController.updateAssignment(
        req as ControllerRequest<{
          title?: string | undefined;
          subject?: string | undefined;
          description?: string | undefined;
          sectionId?: string | undefined;
          deadline?: string | undefined;
          status?: "Active" | "Closed" | undefined;
        }>,
        res,
      ),
  },
  {
    method: "DELETE",
    path: "/api/teacher/assignments/:assignmentId",
    middlewares: [authenticate, requireRole("teacher"), csrfProtection],
    handler: (req, res) => teacherController.deleteAssignment(req, res),
  },
  {
    method: "GET",
    path: "/api/teacher/projects/groups",
    middlewares: [authenticate, requireRole("teacher")],
    handler: (req, res) => teacherController.getProjectGroups(req, res),
  },
  {
    method: "GET",
    path: "/api/teacher/projects/requests",
    middlewares: [authenticate, requireRole("teacher")],
    handler: (req, res) => teacherController.getGroupRequests(req, res),
  },
  {
    method: "PATCH",
    path: "/api/teacher/projects/requests/:requestId",
    middlewares: [authenticate, requireRole("teacher"), csrfProtection],
    handler: (req, res) =>
      teacherController.reviewGroupProposal(
        req as ControllerRequest<{ status: "Approved" | "Rejected"; feedback?: string }>,
        res,
      ),
  },
  {
    method: "POST",
    path: "/api/teacher/projects/groups",
    middlewares: [authenticate, requireRole("teacher"), csrfProtection],
    handler: (req, res) =>
      teacherController.createProjectGroup(
        req as ControllerRequest<{
          groupName: string;
          projectTitle: string;
          sectionId: string;
        }>,
        res,
      ),
  },
  {
    method: "PATCH",
    path: "/api/teacher/projects/groups/:groupId/status",
    middlewares: [authenticate, requireRole("teacher"), csrfProtection],
    handler: (req, res) =>
      teacherController.setProjectGroupStatus(
        req as ControllerRequest<{ status: "In Progress" | "Completed" | "Pending Review" }>,
        res,
      ),
  },
  {
    method: "PUT",
    path: "/api/teacher/projects/groups/:groupId",
    middlewares: [authenticate, requireRole("teacher"), csrfProtection],
    handler: (req, res) =>
      teacherController.updateProjectGroup(
        req as ControllerRequest<{
          groupName?: string | undefined;
          projectTitle?: string | undefined;
          projectDescription?: string | undefined;
          guideName?: string | undefined;
          projectMarks?: number | undefined;
          status?: "In Progress" | "Completed" | "Pending Review" | undefined;
          memberStudentIds?: string[] | undefined;
        }>,
        res,
      ),
  },
  {
    method: "DELETE",
    path: "/api/teacher/projects/groups/:groupId",
    middlewares: [authenticate, requireRole("teacher"), csrfProtection],
    handler: (req, res) => teacherController.deleteProjectGroup(req, res),
  },
  {
    method: "POST",
    path: "/api/teacher/projects/groups/:groupId/members",
    middlewares: [authenticate, requireRole("teacher"), csrfProtection],
    handler: (req, res) =>
      teacherController.addProjectGroupMember(req as ControllerRequest<{ studentId: string }>, res),
  },
  {
    method: "DELETE",
    path: "/api/teacher/projects/groups/:groupId/members/:studentId",
    middlewares: [authenticate, requireRole("teacher"), csrfProtection],
    handler: (req, res) => teacherController.removeProjectGroupMember(req, res),
  },
  {
    method: "GET",
    path: "/api/teacher/announcements",
    middlewares: [authenticate, requireRole("teacher")],
    handler: (req, res) => teacherController.getAnnouncements(req, res),
  },
  {
    method: "POST",
    path: "/api/teacher/announcements",
    middlewares: [authenticate, requireRole("teacher"), csrfProtection],
    handler: (req, res) =>
      teacherController.createAnnouncement(
        req as ControllerRequest<{ title: string; content: string; sectionId: string }>,
        res,
      ),
  },
  {
    method: "DELETE",
    path: "/api/teacher/announcements/:announcementId",
    middlewares: [authenticate, requireRole("teacher"), csrfProtection],
    handler: (req, res) => teacherController.deleteAnnouncement(req, res),
  },

  // --- MARKS SPREADSHEET ROUTES ---
  {
    method: "GET",
    path: "/api/marks/section/:sectionId",
    middlewares: [authenticate, requireRole("teacher")],
    handler: (req, res) => marksController.getSectionMarks(req, res),
  },
  {
    method: "PUT",
    path: "/api/marks/update",
    middlewares: [authenticate, requireRole("teacher"), csrfProtection],
    handler: (req, res) =>
      marksController.updateMarks(
        req as ControllerRequest<{ studentId: string; marks: Record<string, unknown> }>,
        res,
      ),
  },
  {
    method: "POST",
    path: "/api/marks/bulk",
    middlewares: [authenticate, requireRole("teacher"), csrfProtection],
    handler: (req, res) =>
      marksController.bulkUpdateMarks(
        req as ControllerRequest<{
          updates: Array<{ studentId: string; marks: Record<string, unknown> }>;
        }>,
        res,
      ),
  },

  // --- STUDENT ROUTES (Restricted) ---
  {
    method: "GET",
    path: "/api/student/dashboard",
    middlewares: [authenticate, requireRole("student")],
    handler: (req, res) => studentController.getDashboard(req, res),
  },
  {
    method: "GET",
    path: "/api/student/assignments",
    middlewares: [authenticate, requireRole("student")],
    handler: (req, res) => studentController.getAssignments(req, res),
  },
  {
    method: "GET",
    path: "/api/student/marks",
    middlewares: [authenticate, requireRole("student")],
    handler: (req, res) => studentController.getMarks(req, res),
  },
  {
    method: "GET",
    path: "/api/student/project-group",
    middlewares: [authenticate, requireRole("student")],
    handler: (req, res) => studentController.getProjectGroup(req, res),
  },
  {
    method: "POST",
    path: "/api/student/propose-group",
    middlewares: [authenticate, requireRole("student"), csrfProtection],
    handler: (req, res) =>
      studentController.proposeProjectGroup(
        req as ControllerRequest<{
          proposedGroupName: string;
          proposedTitle: string;
          partnerStudentIds?: string[];
        }>,
        res,
      ),
  },
  {
    method: "GET",
    path: "/api/student/announcements",
    middlewares: [authenticate, requireRole("student")],
    handler: (req, res) => studentController.getAnnouncements(req, res),
  },

  // --- ASSIGNMENT SUBMISSION & CONVERSION ROUTES ---
  {
    method: "POST",
    path: "/api/submissions",
    middlewares: [authenticate, requireRole("student"), csrfProtection, sensitiveOpsRateLimit],
    handler: (req, res) => submissionController.submitAssignment(req, res),
  },
  {
    method: "GET",
    path: "/api/submissions",
    middlewares: [authenticate],
    handler: (req, res) => submissionController.getSubmissions(req, res),
  },
  {
    method: "GET",
    path: "/api/submissions/:id",
    middlewares: [authenticate],
    handler: (req, res) => submissionController.getSubmissionDetails(req, res),
  },
  {
    method: "GET",
    path: "/api/submissions/files/:id/download",
    middlewares: [authenticate],
    handler: (req, res) => submissionController.downloadFile(req, res),
  },
  {
    method: "POST",
    path: "/api/submissions/convert",
    middlewares: [authenticate, heavyOpsRateLimit, csrfProtection],
    handler: (req, res) => submissionController.convertFileStandalone(req, res),
  },
  {
    method: "POST",
    path: "/api/submissions/preflight-scan",
    middlewares: [authenticate, heavyOpsRateLimit, csrfProtection],
    handler: (req, res) => submissionController.preflightScan(req, res),
  },
  {
    method: "POST",
    path: "/api/v1/submissions/preflight-scan",
    middlewares: [authenticate, heavyOpsRateLimit, csrfProtection],
    handler: (req, res) => submissionController.preflightScan(req, res),
  },
  {
    method: "POST",
    path: "/api/submissions/:id/review",
    middlewares: [authenticate, requireRole("teacher"), csrfProtection],
    handler: (req, res) => submissionController.reviewSubmission(req, res),
  },
  {
    method: "POST",
    path: "/api/submissions/:id/forensics",
    middlewares: [authenticate, requireRole("teacher", "admin"), heavyOpsRateLimit, csrfProtection],
    handler: (req, res) => submissionController.inspectForensics(req, res),
  },

  // --- VERIFICATION QUEUE & BATCH ROUTES ---
  {
    method: "POST",
    path: "/api/verification/bulk",
    middlewares: [authenticate, requireRole("teacher"), heavyOpsRateLimit, csrfProtection],
    handler: (req, res) => verificationController.triggerBulkVerification(req, res),
  },
  {
    method: "GET",
    path: "/api/verification/queue",
    middlewares: [authenticate, requireRole("teacher", "admin")],
    handler: (req, res) => verificationController.getQueueProgress(req, res),
  },

  // --- MARKS RECONCILIATION ROUTES ---
  {
    method: "POST",
    path: "/api/marks/reconciliation/run",
    middlewares: [authenticate, requireRole("teacher"), csrfProtection],
    handler: (req, res) => verificationController.runReconciliation(req, res),
  },
  {
    method: "GET",
    path: "/api/marks/reconciliation/alerts",
    middlewares: [authenticate, requireRole("teacher")],
    handler: (req, res) => verificationController.getReconciliationAlerts(req, res),
  },
  {
    method: "POST",
    path: "/api/marks/reconciliation/alerts/:id/resolve",
    middlewares: [authenticate, requireRole("teacher"), csrfProtection],
    handler: (req, res) => verificationController.resolveReconciliationAlert(req, res),
  },

  // --- NOTIFICATIONS ROUTES ---
  {
    method: "GET",
    path: "/api/notifications",
    middlewares: [authenticate],
    handler: (req, res) => verificationController.getNotifications(req, res),
  },
  {
    method: "PATCH",
    path: "/api/notifications/:id/read",
    middlewares: [authenticate, csrfProtection],
    handler: (req, res) => verificationController.markNotificationRead(req, res),
  },
  {
    method: "POST",
    path: "/api/notifications/read-all",
    middlewares: [authenticate, csrfProtection],
    handler: (req, res) => verificationController.markAllNotificationsRead(req, res),
  },

  // --- AUTH SESSION HYGIENE & ACCOUNT RECOVERY ---
  {
    method: "POST",
    path: "/api/auth/logout-all",
    middlewares: [authenticate, csrfProtection],
    handler: (req, res) => authController.logoutAll(req, res),
  },
  {
    method: "GET",
    path: "/api/auth/sessions",
    middlewares: [authenticate],
    handler: (req, res) => authController.listSessions(req, res),
  },
  {
    method: "DELETE",
    path: "/api/auth/sessions/:sessionId",
    middlewares: [authenticate, csrfProtection],
    handler: (req, res) => authController.revokeSessionById(req, res),
  },
  {
    method: "POST",
    path: "/api/auth/forgot-password",
    middlewares: [csrfProtection],
    handler: (req, res) =>
      authController.forgotPassword(req as ControllerRequest<{ email?: string }>, res),
  },
  {
    method: "POST",
    path: "/api/auth/reset-password",
    middlewares: [csrfProtection],
    handler: (req, res) =>
      authController.resetPassword(
        req as ControllerRequest<{ accessToken?: string; newPassword?: string }>,
        res,
      ),
  },
  {
    method: "POST",
    path: "/api/auth/resend-verification",
    middlewares: [csrfProtection],
    handler: (req, res) =>
      authController.resendVerification(req as ControllerRequest<{ email?: string }>, res),
  },

  // --- ADMIN FACULTY MANAGEMENT & AUDIT ROUTES ---
  {
    method: "GET",
    path: "/api/admin/faculty",
    middlewares: [authenticate, requireRole("admin")],
    handler: (req, res) => adminController.listFaculty(req, res),
  },
  {
    method: "POST",
    path: "/api/admin/faculty",
    middlewares: [authenticate, requireRole("admin"), csrfProtection, sensitiveOpsRateLimit],
    handler: (req, res) => adminController.provisionFaculty(req, res),
  },
  {
    method: "GET",
    path: "/api/admin/audit-logs",
    middlewares: [authenticate, requireRole("admin")],
    handler: (req, res) => adminController.listAuditLogs(req, res),
  },

  // --- TEACHER REGISTERED-STUDENT SYNC ROUTES ---
  {
    method: "GET",
    path: "/api/teacher/registered-students",
    middlewares: [authenticate, requireRole("teacher")],
    handler: (req, res) => teacherController.getRegisteredStudents(req, res),
  },
  {
    method: "POST",
    path: "/api/teacher/sections/:sectionId/enroll-user",
    middlewares: [authenticate, requireRole("teacher"), csrfProtection, sensitiveOpsRateLimit],
    handler: (req, res) =>
      teacherController.enrollRegisteredStudent(
        req as ControllerRequest<{ userId: string; rollNumber?: string }>,
        res,
      ),
  },

  // --- SUBJECT-ISOLATED AI DOCUMENT SCANNER ROUTES ---
  {
    method: "GET",
    path: "/api/scanner/subjects",
    middlewares: [authenticate],
    handler: (req, res) => subjectScannerController.listSubjects(req, res),
  },
  {
    method: "POST",
    path: "/api/scanner/subjects",
    middlewares: [authenticate, csrfProtection, sensitiveOpsRateLimit],
    handler: (req, res) => subjectScannerController.createSubject(req, res),
  },
  {
    method: "GET",
    path: "/api/scanner/subjects/:subjectId/documents",
    middlewares: [authenticate],
    handler: (req, res) => subjectScannerController.listDocuments(req, res),
  },
  {
    method: "POST",
    path: "/api/scanner/subjects/:subjectId/scan",
    middlewares: [authenticate, csrfProtection, sensitiveOpsRateLimit],
    handler: (req, res) => subjectScannerController.scanDocument(req, res),
  },

  // --- ACADEMIC WORKSPACE ROUTES (Study Notes Vault, Projects & Lab Repo, Team Finder) ---
  {
    method: "GET",
    path: "/api/workspace/resources",
    middlewares: [authenticate],
    handler: (req, res) => workspaceController.listResources(req, res),
  },
  {
    method: "POST",
    path: "/api/workspace/resources",
    middlewares: [authenticate, csrfProtection, sensitiveOpsRateLimit],
    handler: (req, res) => workspaceController.createResource(req, res),
  },
  {
    method: "PATCH",
    path: "/api/workspace/resources/:id",
    middlewares: [authenticate, csrfProtection],
    handler: (req, res) => workspaceController.updateResource(req, res),
  },
  {
    method: "DELETE",
    path: "/api/workspace/resources/:id",
    middlewares: [authenticate, csrfProtection],
    handler: (req, res) => workspaceController.deleteResource(req, res),
  },
  {
    method: "GET",
    path: "/api/workspace/resources/:id/download",
    middlewares: [authenticate],
    handler: (req, res) => workspaceController.downloadResourceAttachment(req, res),
  },
  {
    method: "GET",
    path: "/api/workspace/projects",
    middlewares: [authenticate],
    handler: (req, res) => workspaceController.listProjects(req, res),
  },
  {
    method: "POST",
    path: "/api/workspace/projects",
    middlewares: [authenticate, csrfProtection, sensitiveOpsRateLimit],
    handler: (req, res) => workspaceController.createProject(req, res),
  },
  {
    method: "PATCH",
    path: "/api/workspace/projects/:id",
    middlewares: [authenticate, csrfProtection],
    handler: (req, res) => workspaceController.updateProject(req, res),
  },
  {
    method: "DELETE",
    path: "/api/workspace/projects/:id",
    middlewares: [authenticate, csrfProtection],
    handler: (req, res) => workspaceController.deleteProject(req, res),
  },
  {
    method: "GET",
    path: "/api/workspace/projects/:id/download",
    middlewares: [authenticate],
    handler: (req, res) => workspaceController.downloadProjectAttachment(req, res),
  },
  {
    method: "GET",
    path: "/api/workspace/lab-documents",
    middlewares: [authenticate],
    handler: (req, res) => workspaceController.listLabDocuments(req, res),
  },
  {
    method: "POST",
    path: "/api/workspace/lab-documents",
    middlewares: [authenticate, csrfProtection, sensitiveOpsRateLimit],
    handler: (req, res) => workspaceController.createLabDocument(req, res),
  },
  {
    method: "DELETE",
    path: "/api/workspace/lab-documents/:id",
    middlewares: [authenticate, csrfProtection],
    handler: (req, res) => workspaceController.deleteLabDocument(req, res),
  },
  {
    method: "GET",
    path: "/api/workspace/lab-documents/:id/download",
    middlewares: [authenticate],
    handler: (req, res) => workspaceController.downloadLabDocument(req, res),
  },
  {
    method: "GET",
    path: "/api/workspace/teams",
    middlewares: [authenticate],
    handler: (req, res) => workspaceController.listTeamPosts(req, res),
  },
  {
    method: "POST",
    path: "/api/workspace/teams",
    middlewares: [authenticate, csrfProtection, sensitiveOpsRateLimit],
    handler: (req, res) => workspaceController.createTeamPost(req, res),
  },
  {
    method: "PATCH",
    path: "/api/workspace/teams/:id",
    middlewares: [authenticate, csrfProtection],
    handler: (req, res) => workspaceController.updateTeamPost(req, res),
  },
  {
    method: "DELETE",
    path: "/api/workspace/teams/:id",
    middlewares: [authenticate, csrfProtection],
    handler: (req, res) => workspaceController.deleteTeamPost(req, res),
  },
  {
    method: "POST",
    path: "/api/workspace/teams/:id/apply",
    middlewares: [authenticate, csrfProtection, sensitiveOpsRateLimit],
    handler: (req, res) => workspaceController.applyToTeam(req, res),
  },
  {
    method: "GET",
    path: "/api/workspace/teams/applications/me",
    middlewares: [authenticate],
    handler: (req, res) => workspaceController.listMyApplications(req, res),
  },
  {
    method: "POST",
    path: "/api/workspace/teams/applications/:id/withdraw",
    middlewares: [authenticate, csrfProtection],
    handler: (req, res) => workspaceController.withdrawApplication(req, res),
  },
  {
    method: "GET",
    path: "/api/workspace/teams/:id/applications",
    middlewares: [authenticate],
    handler: (req, res) => workspaceController.listTeamApplications(req, res),
  },
  {
    method: "PATCH",
    path: "/api/workspace/teams/applications/:id",
    middlewares: [authenticate, csrfProtection],
    handler: (req, res) => workspaceController.reviewApplication(req, res),
  },
  {
    method: "DELETE",
    path: "/api/workspace/teams/:id/members/:memberId",
    middlewares: [authenticate, csrfProtection],
    handler: (req, res) => workspaceController.removeTeamMember(req, res),
  },
];
