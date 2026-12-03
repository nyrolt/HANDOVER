import { z } from "zod";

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

export const CreateSectionSchema = z
  .object({
    sectionName: z.string().trim().min(1, "Section name is required").max(100),
    courseName: z.string().trim().min(1, "Course name is required").max(100),
    academicYear: z.string().trim().min(4, "Academic year required").max(20),
  })
  .strict();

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
