import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { SubmitAssignmentSchema } from "@handover/shared";
import { PreflightScanControl } from "@/components/common/PreflightScanControl";
import { StudentSubmissionModal } from "@/features/submissions/StudentSubmissionModal";
import { submissionsApi } from "@/services/submissionsApi";

describe("PreflightScanControl & StudentSubmissionModal", () => {
  it("rejects unsupported file extensions and oversized files before invoking onFileSelect", () => {
    const onFileSelect = vi.fn();
    const onFileRemove = vi.fn();

    render(
      <PreflightScanControl
        selectedFile={null}
        onFileSelect={onFileSelect}
        onFileRemove={onFileRemove}
        maxSizeBytes={1024}
      />,
    );

    const input = screen.getByTestId("preflight-file-input") as HTMLInputElement;

    // 1. Disallowed extension (.exe)
    const badExt = new File(["MZ"], "malware.exe", { type: "application/octet-stream" });
    fireEvent.change(input, { target: { files: [badExt] } });
    expect(onFileSelect).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/Unsupported file format/i);

    // 2. Oversized PDF (> 1024 bytes)
    const bigPdf = new File([new Uint8Array(2048)], "huge.pdf", { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [bigPdf] } });
    expect(onFileSelect).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/exceeds maximum allowed size/i);

    // 3. Valid PDF within limit
    const okPdf = new File(["%PDF-1.4\nhello"], "clean.pdf", { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [okPdf] } });
    expect(onFileSelect).toHaveBeenCalledTimes(1);
    expect(onFileSelect).toHaveBeenCalledWith(okPdf);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("submits strictly schema-compliant payload without unrecognized keys from StudentSubmissionModal", async () => {
    const submitSpy = vi.spyOn(submissionsApi, "submitAssignment").mockResolvedValue({
      success: true,
      data: {
        submission: {
          id: "sub-1",
          institutionId: "inst-college-1",
          assignmentId: "asg-1",
          sectionId: "sec-1",
          studentId: "stu-1",
          studentName: "Test Student",
          rollNumber: "240301120115",
          status: "Submitted",
          verificationStatus: "Queued",
          teacherReviewStatus: "Pending",
          submissionVersion: 1,
          isLatest: true,
          originalFilename: "EXp 17.docx",
          storedFilename: "",
          storagePath: "",
          fileMimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          fileSize: 16,
          checksumSha256: "a".repeat(64),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      },
    });

    try {
      render(
        <StudentSubmissionModal
          isOpen={true}
          onClose={vi.fn()}
          onSubmissionSuccess={vi.fn()}
          assignment={{
            id: "asg-1",
            institutionId: "inst-college-1",
            sectionId: "sec-1",
            title: "S3 versioning and Experiment",
            subject: "Cloud Computing",
            description: "Upload experiment report",
            deadline: "2026-12-18",
            status: "Active",
            createdBy: "teacher-1",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          }}
          student={{
            id: "stu-1",
            institutionId: "inst-college-1",
            sectionId: "sec-1",
            rollNumber: "240301120115",
            name: "Test Student",
            email: "student@example.edu",
            userId: "user-stu-1",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          }}
        />,
      );

      const input = screen.getByTestId("preflight-file-input") as HTMLInputElement;
      const docxFile = new File(["PK\x03\x04dummy-docx"], "EXp 17.docx", {
        type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      });
      fireEvent.change(input, { target: { files: [docxFile] } });

      const submitBtn = screen.getByRole("button", { name: /Confirm & Submit/i });
      await waitFor(() => expect(submitBtn).not.toBeDisabled());
      fireEvent.click(submitBtn);

      await waitFor(() => expect(submitSpy).toHaveBeenCalledTimes(1));
      const sentPayload = submitSpy.mock.calls[0]?.[0];
      const parsed = SubmitAssignmentSchema.safeParse(sentPayload);
      expect(parsed.success, JSON.stringify(parsed)).toBe(true);
      expect(sentPayload).not.toHaveProperty("assignmentTitle");
      expect(sentPayload).not.toHaveProperty("assignmentDeadline");
    } finally {
      submitSpy.mockRestore();
    }
  });

  it("removes File Converter Tool and automated verification/forensics details from StudentSubmissionModal", () => {
    render(
      <StudentSubmissionModal
        isOpen={true}
        onClose={vi.fn()}
        onSubmissionSuccess={vi.fn()}
        assignment={{
          id: "asg-1",
          institutionId: "inst-college-1",
          sectionId: "sec-1",
          title: "Practical 15",
          subject: "CLOUD WAF",
          description: "Upload practical report",
          deadline: "2026-12-18",
          status: "Active",
          createdBy: "teacher-1",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }}
        student={{
          id: "stu-1",
          institutionId: "inst-college-1",
          sectionId: "sec-1",
          rollNumber: "240301120115",
          name: "Test Student",
          email: "student@example.edu",
          userId: "user-stu-1",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        }}
        existingSubmission={{
          id: "sub-1",
          assignment_id: "asg-1",
          status: "Needs Teacher Review",
          teacher_review_status: "Pending",
          submission_version: 2,
          original_filename: "practical15.docx",
          verification_score: 86,
          verification_checks: [
            {
              name: "Deep Forensics & Edit Prediction (Teacher Scan Engine)",
              passed: false,
              score: 30,
              details: "Document has been edited",
            },
          ],
        }}
      />,
    );

    expect(screen.queryByText(/File Converter Tool/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Smart Academic Document Converter/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Automatically convert/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Verification Score/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Automated Verification Pipeline Checks/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Deep Forensics/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Pending Review/i)).toBeInTheDocument();
  });

  it.each([
    {
      teacherReviewStatus: "Approved",
      status: "Verified" as const,
      expectedLabel: "Accepted",
      notes: "Well documented report.",
      showResubmit: false,
    },
    {
      teacherReviewStatus: "Rejected",
      status: "Rejected" as const,
      expectedLabel: "Rejected",
      notes: "Wrong experiment uploaded.",
      showResubmit: true,
    },
    {
      teacherReviewStatus: "Resubmission Requested",
      status: "Resubmission Required" as const,
      expectedLabel: "Resubmission Required",
      notes: "Please attach missing output screenshots.",
      showResubmit: true,
    },
  ])(
    "shows clear $teacherReviewStatus decision and instructor notes to the student",
    ({ teacherReviewStatus, status, expectedLabel, notes, showResubmit }) => {
      render(
        <StudentSubmissionModal
          isOpen={true}
          onClose={vi.fn()}
          onSubmissionSuccess={vi.fn()}
          assignment={{
            id: "asg-1",
            institutionId: "inst-college-1",
            sectionId: "sec-1",
            title: "Practical 15",
            subject: "CLOUD WAF",
            description: "Upload practical report",
            deadline: "2026-12-18",
            status: "Active",
            createdBy: "teacher-1",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          }}
          student={{
            id: "stu-1",
            institutionId: "inst-college-1",
            sectionId: "sec-1",
            rollNumber: "240301120115",
            name: "Test Student",
            email: "student@example.edu",
            userId: "user-stu-1",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          }}
          existingSubmission={{
            id: "sub-1",
            assignment_id: "asg-1",
            status,
            teacher_review_status: teacherReviewStatus,
            teacher_review_notes: notes,
            submission_version: 1,
            original_filename: "practical15.docx",
          }}
        />,
      );

      expect(screen.getByText(expectedLabel)).toBeInTheDocument();
      expect(screen.getByText(new RegExp(notes, "i"))).toBeInTheDocument();
      if (showResubmit) {
        expect(screen.getByRole("button", { name: /Upload Resubmission/i })).toBeInTheDocument();
      } else {
        expect(
          screen.queryByRole("button", { name: /Upload Resubmission/i }),
        ).not.toBeInTheDocument();
      }
    },
  );
});
