import { describe, it, expect } from "vitest";
import {
  ResourceIdSchema,
  prefixedIdSchema,
  SectionIdSchema,
  StudentIdSchema,
  AssignmentIdSchema,
  ProjectGroupIdSchema,
  GroupRequestIdSchema,
  AnnouncementIdSchema,
  SubmissionIdSchema,
  SubmissionFileIdSchema,
  VerificationBatchIdSchema,
  ReconciliationAlertIdSchema,
  NotificationIdSchema,
  MarketplaceListingIdSchema,
  ScannerSubjectIdSchema,
} from "@handover/shared";

describe("ResourceIdSchema & prefixedIdSchema", () => {
  const sampleUuid = "550e8400-e29b-41d4-a716-446655440000";

  it("accepts valid runtime UUID IDs, timestamped batch IDs, and seeded hyphenated IDs", () => {
    expect(SectionIdSchema.safeParse(`sec_${sampleUuid}`).success).toBe(true);
    expect(SectionIdSchema.safeParse("sec-seed-cse-a").success).toBe(true);
    expect(StudentIdSchema.safeParse(`stud_${sampleUuid}`).success).toBe(true);
    expect(StudentIdSchema.safeParse("stud-seed-1").success).toBe(true);
    expect(StudentIdSchema.safeParse("stu_a_1").success).toBe(true);
    expect(StudentIdSchema.safeParse("std_1").success).toBe(true);
    expect(AssignmentIdSchema.safeParse(`asg_${sampleUuid}`).success).toBe(true);
    expect(ProjectGroupIdSchema.safeParse(`grp_${sampleUuid}`).success).toBe(true);
    expect(GroupRequestIdSchema.safeParse(`req_${sampleUuid}`).success).toBe(true);
    expect(AnnouncementIdSchema.safeParse(`ann_${sampleUuid}`).success).toBe(true);
    expect(SubmissionIdSchema.safeParse(`sub_${sampleUuid}`).success).toBe(true);
    expect(SubmissionFileIdSchema.safeParse(`file_${sampleUuid}`).success).toBe(true);
    expect(SubmissionFileIdSchema.safeParse("sfile_m3_abc123").success).toBe(true);
    expect(VerificationBatchIdSchema.safeParse("batch_1710000000000_a1b2c3").success).toBe(true);
    expect(VerificationBatchIdSchema.safeParse("batch-run-1").success).toBe(true);
    expect(ReconciliationAlertIdSchema.safeParse(`rec_${sampleUuid}`).success).toBe(true);
    expect(ReconciliationAlertIdSchema.safeParse("alert-grade-1").success).toBe(true);
    expect(NotificationIdSchema.safeParse(`notif_${sampleUuid}`).success).toBe(true);
    expect(NotificationIdSchema.safeParse("ntf_m3_abc123").success).toBe(true);
    expect(MarketplaceListingIdSchema.safeParse(`mkt_${sampleUuid}`).success).toBe(true);
    expect(MarketplaceListingIdSchema.safeParse("mkt_1").success).toBe(true);
    expect(ScannerSubjectIdSchema.safeParse(`subj_${sampleUuid}`).success).toBe(true);
  });

  it("rejects wrong prefixes and missing separators", () => {
    expect(SectionIdSchema.safeParse(`stud_${sampleUuid}`).success).toBe(false);
    expect(SubmissionIdSchema.safeParse(`file_${sampleUuid}`).success).toBe(false);
    expect(MarketplaceListingIdSchema.safeParse(`sub_${sampleUuid}`).success).toBe(false);
    expect(ScannerSubjectIdSchema.safeParse(`sec_${sampleUuid}`).success).toBe(false);
    expect(SectionIdSchema.safeParse(sampleUuid).success).toBe(false);
    expect(SectionIdSchema.safeParse("sec12345").success).toBe(false);
    expect(SectionIdSchema.safeParse("sec_").success).toBe(false);
    expect(SectionIdSchema.safeParse("sec-").success).toBe(false);
  });

  it("rejects empty, whitespace, and non-string values", () => {
    for (const bad of ["", "   ", null, undefined, 12345, {}]) {
      expect(ResourceIdSchema.safeParse(bad).success).toBe(false);
      expect(SectionIdSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("rejects SQL-injection-looking strings, path traversal, spaces, and control chars", () => {
    const malicious = [
      "sec_1' OR '1'='1",
      "sec_1; DROP TABLE sections;--",
      "sec_1 UNION SELECT * FROM users",
      "sec_../etc/passwd",
      "sec_1/../../secret",
      "sec_1\u0000admin",
      "sec_1%27",
      "sec_1 with space",
      "-sec_leading_dash",
    ];
    for (const payload of malicious) {
      expect(SectionIdSchema.safeParse(payload).success).toBe(false);
    }
  });

  it("rejects overlong IDs", () => {
    const customSchema = prefixedIdSchema("sec", "section ID");
    expect(ResourceIdSchema.safeParse("a".repeat(101)).success).toBe(false);
    expect(customSchema.safeParse(`sec_${"a".repeat(81)}`).success).toBe(false);
    expect(customSchema.safeParse(`sec_${"a".repeat(80)}`).success).toBe(true);
  });
});
