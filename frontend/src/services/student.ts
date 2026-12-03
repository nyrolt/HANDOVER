import type {
  Student,
  StudentMarks,
  Section,
  ProjectGroup,
  GroupRequest,
  Assignment,
  Announcement,
} from "@/types";

export interface StudentDashboardData {
  student: Student;
  section: Section | null;
  marks: StudentMarks | null;
  grade: string;
  percentage: number;
  approvedGroup: ProjectGroup | null;
  pendingRequest: GroupRequest | null;
  assignments: Assignment[];
  announcements: Announcement[];
}
