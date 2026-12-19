import { z } from "zod";

// Disable Zod v4 JIT codegen (`new Function`) so strict CSP without 'unsafe-eval' produces zero violations
z.config({ jitless: true });

export const RegisterSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(100),
  email: z.string().trim().toLowerCase().email("Please enter a valid email address").max(255),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password too long"),
  rollNumber: z.string().trim().min(1).max(30).optional(),
  sectionId: z.string().trim().min(1).max(100).optional(),
  role: z.string().trim().optional(),
});

export const LoginSchema = z.object({
  email: z.string().trim().toLowerCase().email("Please enter a valid email address").max(255),
  password: z.string().min(1, "Password is required").max(128),
  role: z.enum(["student", "teacher", "admin"]).optional(),
});

export const ForgotPasswordSchema = z
  .object({
    email: z.string().trim().toLowerCase().email("Please enter a valid email address").max(255),
  })
  .strict();

export const ResendVerificationSchema = z
  .object({
    email: z.string().trim().toLowerCase().email("Please enter a valid email address").max(255),
  })
  .strict();

export const ResetPasswordSchema = z
  .object({
    accessToken: z
      .string()
      .trim()
      .min(20, "Invalid or missing password reset token")
      .max(4096, "Invalid password reset token"),
    newPassword: z
      .string()
      .min(8, "Password must be at least 8 characters")
      .max(128, "Password too long")
      .regex(/[A-Z]/, "Password must include at least one uppercase letter")
      .regex(/[a-z]/, "Password must include at least one lowercase letter")
      .regex(/[0-9]/, "Password must include at least one number"),
  })
  .strict();

export const CreateSectionSchema = z
  .object({
    sectionName: z.string().trim().min(1, "Section name is required").max(100),
    courseName: z.string().trim().min(1, "Course name is required").max(100),
    academicYear: z.string().trim().min(4, "Academic year required").max(20),
  })
  .strict();

export const UpdateSectionSchema = z
  .object({
    sectionName: z.string().trim().min(1, "Section name is required").max(100).optional(),
    courseName: z.string().trim().min(1, "Course name is required").max(100).optional(),
    academicYear: z.string().trim().min(4, "Academic year required").max(20).optional(),
  })
  .strict()
  .refine(
    (val) =>
      val.sectionName !== undefined ||
      val.courseName !== undefined ||
      val.academicYear !== undefined,
    { message: "At least one section field is required" },
  );

export const CreateStudentSchema = z
  .object({
    name: z.string().trim().min(2, "Name must be at least 2 characters").max(100),
    email: z.string().trim().toLowerCase().email("Invalid email address").max(255),
    rollNumber: z.string().trim().min(1, "Roll number required").max(30),
    sectionId: z.string().trim().min(1, "Section ID required").max(100),
    projectGroupId: z.string().trim().min(1).max(100).optional(),
  })
  .strict();

export const UpdateStudentSchema = z
  .object({
    name: z.string().trim().min(2, "Name must be at least 2 characters").max(100).optional(),
    email: z.string().trim().toLowerCase().email("Invalid email address").max(255).optional(),
    rollNumber: z.string().trim().min(1, "Roll number required").max(30).optional(),
  })
  .strict()
  .refine(
    (val) => val.name !== undefined || val.email !== undefined || val.rollNumber !== undefined,
    {
      message: "At least one editable student field is required",
    },
  );

export const UpdateStudentMarksSchema = z
  .object({
    internalMarks: z
      .number()
      .min(0, "Internal marks cannot be negative")
      .max(20, "Internal marks cannot exceed 20")
      .optional(),
    labRecordMarks: z
      .number()
      .min(0, "Lab record marks cannot be negative")
      .max(20, "Lab record marks cannot exceed 20")
      .optional(),
    practicalMarks: z
      .number()
      .min(0, "Practical marks cannot be negative")
      .max(20, "Practical marks cannot exceed 20")
      .optional(),
    projectMarks: z
      .number()
      .min(0, "Project marks cannot be negative")
      .max(20, "Project marks cannot exceed 20")
      .optional(),
    assignmentMarks: z
      .number()
      .min(0, "Assignment marks cannot be negative")
      .max(20, "Assignment marks cannot exceed 20")
      .optional(),
  })
  .strict();

export const CreateAssignmentSchema = z
  .object({
    title: z.string().trim().min(3, "Title must be at least 3 characters").max(150),
    subject: z.string().trim().min(2, "Subject is required").max(100),
    description: z.string().trim().min(1, "Description is required").max(2000),
    sectionId: z.string().trim().min(1, "Section ID required").max(100),
    deadline: z.string().trim().min(4, "Deadline is required").max(50),
  })
  .strict();

export const UpdateAssignmentSchema = z
  .object({
    title: z.string().trim().min(3, "Title must be at least 3 characters").max(150).optional(),
    subject: z.string().trim().min(2, "Subject is required").max(100).optional(),
    description: z.string().trim().min(1, "Description is required").max(2000).optional(),
    sectionId: z.string().trim().min(1, "Section ID required").max(100).optional(),
    deadline: z.string().trim().min(4, "Deadline is required").max(50).optional(),
    status: z.enum(["Active", "Closed"]).optional(),
  })
  .strict()
  .refine(
    (val) =>
      val.title !== undefined ||
      val.subject !== undefined ||
      val.description !== undefined ||
      val.sectionId !== undefined ||
      val.deadline !== undefined ||
      val.status !== undefined,
    { message: "At least one assignment field is required" },
  );

export const CreateProjectGroupSchema = z
  .object({
    groupName: z.string().trim().min(2, "Group name must be at least 2 characters").max(100),
    projectTitle: z.string().trim().min(3, "Project title must be at least 3 characters").max(200),
    sectionId: z.string().trim().min(1, "Section ID required").max(100),
    projectDescription: z.string().trim().max(2000).optional(),
    guideName: z.string().trim().min(2).max(100).optional(),
    memberStudentIds: z.array(z.string().trim().min(1)).max(10).optional(),
  })
  .strict();

export const UpdateProjectGroupSchema = z
  .object({
    groupName: z
      .string()
      .trim()
      .min(2, "Group name must be at least 2 characters")
      .max(100)
      .optional(),
    projectTitle: z
      .string()
      .trim()
      .min(3, "Project title must be at least 3 characters")
      .max(200)
      .optional(),
    projectDescription: z.string().trim().max(2000).optional(),
    guideName: z
      .string()
      .trim()
      .min(2, "Guide name must be at least 2 characters")
      .max(100)
      .optional(),
    projectMarks: z
      .number()
      .min(0, "Project marks cannot be negative")
      .max(20, "Project marks cannot exceed 20")
      .optional(),
    status: z.enum(["In Progress", "Completed", "Pending Review"]).optional(),
    memberStudentIds: z.array(z.string().trim().min(1)).max(10).optional(),
  })
  .strict()
  .refine(
    (val) =>
      val.groupName !== undefined ||
      val.projectTitle !== undefined ||
      val.projectDescription !== undefined ||
      val.guideName !== undefined ||
      val.projectMarks !== undefined ||
      val.status !== undefined ||
      val.memberStudentIds !== undefined,
    { message: "At least one project group field is required" },
  );

export const ProjectGroupMemberMutationSchema = z
  .object({
    studentId: z.string().trim().min(1, "Student ID is required").max(100),
  })
  .strict();

export const UpdateProjectGroupStatusSchema = z
  .object({
    status: z.enum(["In Progress", "Completed", "Pending Review"]),
  })
  .strict();

export const SubmitGroupProposalSchema = z
  .object({
    proposedGroupName: z.string().trim().min(2, "Group name must be at least 2 characters").max(60),
    proposedTitle: z.string().trim().min(3, "Project title must be at least 3 characters").max(200),
    partnerStudentIds: z.array(z.string().trim().min(1)).max(9).optional(),
  })
  .strict();

export const ReviewGroupProposalSchema = z
  .object({
    status: z.enum(["Approved", "Rejected"]),
    feedback: z.string().trim().max(1000).optional(),
  })
  .strict();

export const CreateAnnouncementSchema = z
  .object({
    title: z.string().trim().min(2, "Title must be at least 2 characters").max(150),
    content: z.string().trim().min(2, "Content must be at least 2 characters").max(4000),
    sectionId: z.string().trim().min(1, "Section ID required").max(100),
    priority: z.enum(["low", "normal", "high", "important"]).optional(),
  })
  .strict();

// --- PAGINATION & QUERY SCHEMAS ---

export const PaginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

export const SubmissionsQuerySchema = PaginationQuerySchema.extend({
  assignmentId: z.string().trim().min(1).max(100).optional(),
  sectionId: z.string().trim().min(1).max(100).optional(),
  status: z.string().trim().min(1).max(60).optional(),
});

export const AuditLogQuerySchema = PaginationQuerySchema.extend({
  action: z.string().trim().min(1).max(120).optional(),
});

// --- SUBMISSIONS, VERIFICATION & RECONCILIATION SCHEMAS ---

export const SubmitAssignmentSchema = z
  .object({
    assignmentId: z.string().trim().min(1, "assignmentId is required").max(100),
    filename: z.string().trim().min(1, "filename is required").max(255),
    fileBase64: z.string().min(1, "fileBase64 is required").max(36_000_000),
    autoConvertDocx: z.boolean().optional(),
  })
  .strict();

export const ConvertFileStandaloneSchema = z
  .object({
    filename: z.string().trim().min(1, "filename is required").max(255),
    fileBase64: z.string().min(1, "fileBase64 is required").max(36_000_000),
    targetFormat: z.enum(["pdf", "png", "jpg"]).optional(),
  })
  .strict();

export const ReviewSubmissionSchema = z
  .object({
    status: z.enum(["Approved", "Rejected", "Resubmission Requested"]),
    reviewNotes: z
      .string()
      .trim()
      .max(2000, "Review notes cannot exceed 2000 characters")
      .optional(),
    gradedMarks: z
      .number({ error: "gradedMarks must be a finite number between 0 and 20" })
      .finite("gradedMarks must be a finite number between 0 and 20")
      .min(0, "gradedMarks must be a finite number between 0 and 20")
      .max(20, "gradedMarks must be a finite number between 0 and 20")
      .optional(),
  })
  .strict();

export const PreflightScanSchema = z
  .object({
    filename: z.string().trim().min(1, "filename is required").max(255),
    fileBase64: z.string().min(1, "fileBase64 is required").max(36_000_000),
    assignmentId: z.string().trim().min(1).max(100).optional(),
    projectId: z.string().trim().min(1).max(100).optional(),
  })
  .strict();

export const TriggerBulkVerificationSchema = z
  .object({
    assignmentId: z.string().trim().min(1).max(100).optional(),
    sectionId: z.string().trim().min(1).max(100).optional(),
    submissionIds: z
      .array(z.string().trim().min(1).max(100))
      .min(1, "submissionIds must contain between 1 and 100 submission IDs")
      .max(100, "submissionIds must contain between 1 and 100 submission IDs")
      .optional(),
  })
  .strict();

export const RunReconciliationSchema = z
  .object({
    sectionId: z.string().trim().min(1, "Section ID is required").max(100),
    assignmentId: z.string().trim().min(1).max(100).optional(),
  })
  .strict();

export const ImportCsvSchema = z
  .object({
    csvContent: z.string().min(1, "CSV content is required").max(2_000_000),
  })
  .strict();

// --- RESOURCE & PREFIXED ID SCHEMAS ---

export const ResourceIdSchema = z
  .string()
  .trim()
  .min(1, "ID is required")
  .max(100, "ID is too long")
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/, "Invalid ID format");

export function prefixedIdSchema(prefix: string | readonly string[], label = "ID") {
  const prefixes = (Array.isArray(prefix) ? prefix : [prefix]).map((p) =>
    p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
  );
  const pattern = new RegExp(`^(?:${prefixes.join("|")})[_-][A-Za-z0-9_-]{1,80}$`);
  return ResourceIdSchema.regex(pattern, `Invalid ${label} format`);
}

export const SectionIdSchema = prefixedIdSchema("sec", "section ID");
export const StudentIdSchema = prefixedIdSchema(["stud", "stu", "std"], "student ID");
export const AssignmentIdSchema = prefixedIdSchema("asg", "assignment ID");
export const ProjectGroupIdSchema = prefixedIdSchema("grp", "project group ID");
export const GroupRequestIdSchema = prefixedIdSchema("req", "group request ID");
export const AnnouncementIdSchema = prefixedIdSchema("ann", "announcement ID");
export const SubmissionIdSchema = prefixedIdSchema("sub", "submission ID");
export const SubmissionFileIdSchema = prefixedIdSchema(["file", "sfile"], "submission file ID");
export const VerificationBatchIdSchema = prefixedIdSchema("batch", "batch ID");
export const ReconciliationAlertIdSchema = prefixedIdSchema(
  ["rec", "alert"],
  "reconciliation alert ID",
);
export const NotificationIdSchema = prefixedIdSchema(["notif", "ntf"], "notification ID");
export const MarketplaceListingIdSchema = prefixedIdSchema("mkt", "marketplace listing ID");
export const ScannerSubjectIdSchema = prefixedIdSchema("subj", "scanner subject ID");
