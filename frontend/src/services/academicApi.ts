import { api, type ApiResponse } from "./api";
import { registerCacheClearer } from "./auth";
import type { SpreadsheetRow } from "./teacher";
import type { StudentDashboardData } from "@handover/shared";
import type {
  ActivityLog,
  Announcement,
  Assignment,
  GroupRequest,
  ProjectGroup,
  Section,
  Student,
  StudentMarks,
} from "@/types";

export interface TeacherDashboardStats {
  totalSections: number;
  totalStudents: number;
  activeAssignments: number;
  projectGroups: number;
  pendingApprovals: number;
  sectionStudentCounts?: Record<string, number>;
}

export interface StudentProjectGroupPayload {
  myGroup: ProjectGroup | null;
  sectionGroups: ProjectGroup[];
  pendingRequest: GroupRequest | null;
  availableClassmates: Array<{
    id: string;
    name: string;
    rollNumber: string;
    sectionId: string;
  }>;
}

const dataListeners = new Set<() => void>();

export function subscribeData(listener: () => void): () => void {
  dataListeners.add(listener);
  return () => {
    dataListeners.delete(listener);
  };
}

export function notifyDataChanged(): void {
  dataListeners.forEach((listener) => listener());
}

registerCacheClearer(() => {
  notifyDataChanged();
});

export const academicApi = {
  // Teacher Dashboard & Sections
  getTeacherDashboardStats(): Promise<ApiResponse<TeacherDashboardStats>> {
    return api.get("/api/teacher/dashboard");
  },

  getTeacherActivity(limit = 30): Promise<ApiResponse<ActivityLog[]>> {
    return api.get("/api/teacher/activity", { params: { limit: String(limit) } });
  },

  getSections(): Promise<ApiResponse<Section[]>> {
    return api.get("/api/teacher/sections");
  },

  createSection(payload: {
    sectionName: string;
    courseName: string;
    academicYear: string;
  }): Promise<ApiResponse<Section>> {
    return api.post("/api/teacher/sections", payload);
  },

  updateSection(
    sectionId: string,
    payload: {
      sectionName?: string;
      courseName?: string;
      academicYear?: string;
    },
  ): Promise<ApiResponse<Section>> {
    return api.put(`/api/teacher/sections/${encodeURIComponent(sectionId)}`, payload);
  },

  deleteSection(sectionId: string): Promise<ApiResponse<unknown>> {
    return api.delete(`/api/teacher/sections/${encodeURIComponent(sectionId)}`);
  },

  // Teacher Students & Spreadsheet
  getSectionStudents(sectionId: string): Promise<ApiResponse<SpreadsheetRow[]>> {
    return api.get(`/api/teacher/sections/${encodeURIComponent(sectionId)}/students`);
  },

  addStudent(payload: {
    name: string;
    email: string;
    rollNumber: string;
    sectionId: string;
    projectGroupId?: string;
  }): Promise<ApiResponse<Student>> {
    return api.post("/api/teacher/students", payload);
  },

  updateStudent(
    studentId: string,
    payload: { name?: string; email?: string; rollNumber?: string },
  ): Promise<ApiResponse<Student>> {
    return api.put(`/api/teacher/students/${encodeURIComponent(studentId)}`, payload);
  },

  deleteStudent(studentId: string): Promise<ApiResponse<unknown>> {
    return api.delete(`/api/teacher/students/${encodeURIComponent(studentId)}`);
  },

  importStudentsCSV(
    sectionId: string,
    csvContent: string,
  ): Promise<ApiResponse<{ addedCount: number; errors: string[] }>> {
    return api.post(`/api/teacher/students/import/${encodeURIComponent(sectionId)}`, {
      csvContent,
    });
  },

  exportSectionMarksCSV(sectionId: string): Promise<ApiResponse<string>> {
    return api.get(`/api/teacher/marks/export/${encodeURIComponent(sectionId)}`);
  },

  // Marks
  getSectionMarks(sectionId: string): Promise<ApiResponse<StudentMarks[]>> {
    return api.get(`/api/marks/section/${encodeURIComponent(sectionId)}`);
  },

  updateStudentMarks(
    studentId: string,
    marks: {
      internalMarks?: number;
      labRecordMarks?: number;
      practicalMarks?: number;
      projectMarks?: number;
      assignmentMarks?: number;
    },
  ): Promise<ApiResponse<StudentMarks>> {
    return api.put("/api/marks/update", { studentId, marks });
  },

  bulkUpdateMarks(
    updates: Array<{
      studentId: string;
      marks: {
        internalMarks?: number;
        labRecordMarks?: number;
        practicalMarks?: number;
        projectMarks?: number;
        assignmentMarks?: number;
      };
    }>,
  ): Promise<ApiResponse<StudentMarks[]>> {
    return api.post("/api/marks/bulk", { updates });
  },

  // Teacher Assignments
  getTeacherAssignments(sectionId?: string): Promise<ApiResponse<Assignment[]>> {
    return api.get("/api/teacher/assignments", {
      params: sectionId && sectionId !== "all" ? { sectionId } : undefined,
    });
  },

  createAssignment(payload: {
    title: string;
    subject: string;
    description: string;
    sectionId: string;
    deadline: string;
  }): Promise<ApiResponse<Assignment>> {
    return api.post("/api/teacher/assignments", payload);
  },

  updateAssignment(
    assignmentId: string,
    payload: {
      title?: string;
      subject?: string;
      description?: string;
      sectionId?: string;
      deadline?: string;
      status?: "Active" | "Closed";
    },
  ): Promise<ApiResponse<Assignment>> {
    return api.put(`/api/teacher/assignments/${encodeURIComponent(assignmentId)}`, payload);
  },

  deleteAssignment(assignmentId: string): Promise<ApiResponse<unknown>> {
    return api.delete(`/api/teacher/assignments/${encodeURIComponent(assignmentId)}`);
  },

  // Teacher Project Groups & Requests
  getTeacherProjectGroups(sectionId?: string): Promise<ApiResponse<ProjectGroup[]>> {
    return api.get("/api/teacher/projects/groups", {
      params: sectionId && sectionId !== "all" ? { sectionId } : undefined,
    });
  },

  getTeacherGroupRequests(sectionId?: string): Promise<ApiResponse<GroupRequest[]>> {
    return api.get("/api/teacher/projects/requests", {
      params: sectionId && sectionId !== "all" ? { sectionId } : undefined,
    });
  },

  reviewGroupProposal(
    requestId: string,
    status: "Approved" | "Rejected",
    feedback?: string,
  ): Promise<ApiResponse<GroupRequest>> {
    return api.patch(`/api/teacher/projects/requests/${encodeURIComponent(requestId)}`, {
      status,
      ...(feedback ? { feedback } : {}),
    });
  },

  createProjectGroup(payload: {
    groupName: string;
    projectTitle: string;
    sectionId: string;
    projectDescription?: string;
    guideName?: string;
    memberStudentIds?: string[];
  }): Promise<ApiResponse<ProjectGroup>> {
    return api.post("/api/teacher/projects/groups", payload);
  },

  updateProjectGroupStatus(
    groupId: string,
    status: "In Progress" | "Completed" | "Pending Review",
  ): Promise<ApiResponse<ProjectGroup>> {
    return api.patch(`/api/teacher/projects/groups/${encodeURIComponent(groupId)}/status`, {
      status,
    });
  },

  updateProjectGroup(
    groupId: string,
    payload: {
      groupName?: string;
      projectTitle?: string;
      projectDescription?: string;
      guideName?: string;
      projectMarks?: number;
      status?: "In Progress" | "Completed" | "Pending Review";
      memberStudentIds?: string[];
    },
  ): Promise<ApiResponse<ProjectGroup>> {
    return api.put(`/api/teacher/projects/groups/${encodeURIComponent(groupId)}`, payload);
  },

  deleteProjectGroup(groupId: string): Promise<ApiResponse<unknown>> {
    return api.delete(`/api/teacher/projects/groups/${encodeURIComponent(groupId)}`);
  },

  addProjectGroupMember(groupId: string, studentId: string): Promise<ApiResponse<ProjectGroup>> {
    return api.post(`/api/teacher/projects/groups/${encodeURIComponent(groupId)}/members`, {
      studentId,
    });
  },

  removeProjectGroupMember(groupId: string, studentId: string): Promise<ApiResponse<ProjectGroup>> {
    return api.delete(
      `/api/teacher/projects/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(studentId)}`,
    );
  },

  // Teacher Announcements
  getTeacherAnnouncements(sectionId?: string): Promise<ApiResponse<Announcement[]>> {
    return api.get("/api/teacher/announcements", {
      params: sectionId && sectionId !== "all" ? { sectionId } : undefined,
    });
  },

  createAnnouncement(payload: {
    title: string;
    content: string;
    sectionId: string;
    priority?: "low" | "normal" | "high" | "important";
  }): Promise<ApiResponse<Announcement>> {
    return api.post("/api/teacher/announcements", payload);
  },

  deleteAnnouncement(announcementId: string): Promise<ApiResponse<unknown>> {
    return api.delete(`/api/teacher/announcements/${encodeURIComponent(announcementId)}`);
  },

  // Student Portal
  getStudentDashboard(): Promise<ApiResponse<StudentDashboardData>> {
    return api.get("/api/student/dashboard");
  },

  getStudentAssignments(): Promise<ApiResponse<Assignment[]>> {
    return api.get("/api/student/assignments");
  },

  getStudentMarks(): Promise<ApiResponse<StudentMarks | null>> {
    return api.get("/api/student/marks");
  },

  getStudentProjectGroup(): Promise<ApiResponse<StudentProjectGroupPayload>> {
    return api.get("/api/student/project-group");
  },

  proposeGroup(payload: {
    proposedGroupName: string;
    proposedTitle: string;
    partnerStudentIds?: string[];
  }): Promise<ApiResponse<GroupRequest>> {
    return api.post("/api/student/propose-group", payload);
  },

  getStudentAnnouncements(): Promise<ApiResponse<Announcement[]>> {
    return api.get("/api/student/announcements");
  },
};
