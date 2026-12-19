import React, { useState, useEffect } from "react";
import {
  Upload,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  X,
  FileCheck,
  Clock,
  XCircle,
  ArrowRight,
  FileText,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  submissionsApi,
  SubmissionDetailsResponse,
  getStudentReviewOutcome,
} from "@/services/submissionsApi";
import { PreflightScanControl } from "@/components/common/PreflightScanControl";
import type { Assignment, Student } from "@/types";

interface StudentSubmissionModalProps {
  assignment: Assignment;
  student: Student;
  existingSubmission?: SubmissionDetailsResponse | null;
  isOpen: boolean;
  onClose: () => void;
  onSubmissionSuccess: () => void;
}

export function StudentSubmissionModal({
  assignment,
  existingSubmission,
  isOpen,
  onClose,
  onSubmissionSuccess,
}: StudentSubmissionModalProps) {
  const [activeTab, setActiveTab] = useState<"submit" | "status">(
    existingSubmission ? "status" : "submit",
  );
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileBase64, setFileBase64] = useState<string>("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(existingSubmission ? "status" : "submit");
      setErrorMsg(null);
      setSuccessMsg(null);
    }
  }, [isOpen, existingSubmission]);

  const handleFileChange = (file: File) => {
    setErrorMsg(null);
    setSelectedFile(file);

    const reader = new FileReader();
    reader.onload = () => {
      setFileBase64(reader.result as string);
    };
    reader.onerror = () => {
      setErrorMsg("Failed to read file.");
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async () => {
    if (!selectedFile || !fileBase64) {
      setErrorMsg("Please select or drop a file first.");
      return;
    }

    setIsSubmitting(true);
    setUploadProgress(20);
    setErrorMsg(null);

    const interval = setInterval(() => {
      setUploadProgress((p) => (p < 80 ? p + 20 : p));
    }, 150);

    try {
      const res = await submissionsApi.submitAssignment({
        assignmentId: assignment.id,
        filename: selectedFile.name,
        fileBase64,
      });

      clearInterval(interval);
      setUploadProgress(100);

      if (res.success) {
        setSuccessMsg("Assignment submitted successfully!");
        setTimeout(() => {
          onSubmissionSuccess();
          onClose();
        }, 1200);
      } else {
        setErrorMsg(res.error || "Submission failed");
      }
    } catch (err: unknown) {
      clearInterval(interval);
      setErrorMsg(err instanceof Error ? err.message : "Submission error occurred");
    } finally {
      setIsSubmitting(false);
    }
  };

  const isPastDeadline = (() => {
    if (!assignment.deadline) return false;
    const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(assignment.deadline.trim());
    if (dateOnlyMatch) {
      const endOfDayLocal = new Date(
        Number(dateOnlyMatch[1]),
        Number(dateOnlyMatch[2]) - 1,
        Number(dateOnlyMatch[3]),
        23,
        59,
        59,
        999,
      );
      return endOfDayLocal.getTime() < Date.now();
    }
    const parsed = new Date(assignment.deadline).getTime();
    return Number.isFinite(parsed) && parsed < Date.now();
  })();

  const reviewOutcome = existingSubmission ? getStudentReviewOutcome(existingSubmission) : null;
  const reviewNotes =
    existingSubmission?.teacher_review_notes || existingSubmission?.teacherReviewNotes || "";
  const gradedMarks = existingSubmission?.graded_marks;
  const submittedFilename =
    existingSubmission?.original_filename || existingSubmission?.originalFilename || "";
  const versionNumber =
    existingSubmission?.submission_version || existingSubmission?.submissionVersion || 1;

  return (
    <Dialog open={isOpen} onOpenChange={(nextOpen) => (!nextOpen ? onClose() : undefined)}>
      <DialogContent className="bg-white rounded-2xl shadow-2xl border border-[#CBEAFD] w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden text-slate-900 p-0 gap-0 [&>button:last-child]:hidden">
        {/* Header */}
        <div className="p-5 sm:p-6 border-b border-slate-100 flex items-start justify-between gap-4 bg-slate-50/50">
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-[11px] font-medium px-2 py-0.5 rounded bg-slate-200/80 text-slate-700">
                {assignment.subject}
              </span>
              <span
                className={`font-mono text-[10px] font-medium px-2 py-0.5 rounded border ${
                  isPastDeadline
                    ? "bg-rose-50 text-rose-700 border-rose-200"
                    : "bg-emerald-50 text-emerald-700 border-emerald-200"
                }`}
              >
                {isPastDeadline ? "Past Deadline (Late Mode)" : "Active Submissions Open"}
              </span>
            </div>
            <DialogTitle className="text-xl font-serif font-semibold text-slate-900 mt-2">
              {assignment.title}
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500 mt-0.5">
              Due Date: <span className="font-semibold text-slate-700">{assignment.deadline}</span>
              {" · "}Max Size: <span className="font-semibold text-slate-700">25 MB</span>
              {" · "}Formats:{" "}
              <span className="font-mono text-slate-700">PDF, DOCX, TXT, PNG, JPG</span>
            </DialogDescription>
          </div>

          <button
            type="button"
            aria-label="Close submission dialog"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-600 hover:text-slate-600 hover:bg-slate-100 transition-colors"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex border-b border-slate-100 bg-white px-6">
          <button
            type="button"
            onClick={() => setActiveTab("submit")}
            className={`py-3 text-xs font-medium border-b-2 transition-all mr-6 flex items-center gap-2 ${
              activeTab === "submit"
                ? "border-[#8FD9FB] text-[#0B192C] font-semibold"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            Upload & Submit
          </button>

          {existingSubmission && (
            <button
              type="button"
              onClick={() => setActiveTab("status")}
              className={`py-3 text-xs font-medium border-b-2 transition-all flex items-center gap-2 ${
                activeTab === "status"
                  ? "border-[#8FD9FB] text-[#0B192C] font-semibold"
                  : "border-transparent text-slate-500 hover:text-slate-800"
              }`}
            >
              <FileCheck className="w-3.5 h-3.5 text-[#0B192C]" />
              Submission Status
            </button>
          )}
        </div>

        {/* Body Container */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {errorMsg && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-700 flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* TAB 1: UPLOAD & SUBMIT */}
          {activeTab === "submit" && (
            <div className="space-y-4">
              <PreflightScanControl
                selectedFile={selectedFile}
                onFileSelect={(file) => handleFileChange(file)}
                onFileRemove={() => {
                  setSelectedFile(null);
                  setFileBase64("");
                }}
                allowedFormats={["pdf", "docx", "doc", "txt", "png", "jpg", "jpeg"]}
                maxSizeBytes={25 * 1024 * 1024}
              />

              {isSubmitting && (
                <div className="space-y-1.5 pt-2">
                  <div className="flex justify-between text-xs font-mono text-slate-500">
                    <span>Uploading submission...</span>
                    <span>{uploadProgress}%</span>
                  </div>
                  <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                    <div
                      className="bg-[#8FD9FB] h-2 rounded-full transition-all duration-300"
                      style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                </div>
              )}

              <div className="pt-3 flex items-center justify-end gap-3">
                <Button variant="outline" onClick={onClose} disabled={isSubmitting}>
                  Cancel
                </Button>
                <Button
                  onClick={handleSubmit}
                  disabled={!selectedFile || !fileBase64 || isSubmitting}
                  className="bg-[#8FD9FB] text-[#0B192C] hover:bg-[#70CCF7] border border-[#6BC8F5]/70"
                >
                  {isSubmitting ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin mr-1.5" /> Submitting...
                    </>
                  ) : (
                    <>
                      Confirm & Submit <ArrowRight className="w-3.5 h-3.5 ml-1.5" />
                    </>
                  )}
                </Button>
              </div>
            </div>
          )}

          {/* TAB 2: SUBMISSION STATUS */}
          {activeTab === "status" && existingSubmission && reviewOutcome && (
            <div className="space-y-4">
              <div
                className={`p-4 rounded-xl border space-y-2 ${
                  reviewOutcome.key === "accepted"
                    ? "bg-emerald-50/70 border-emerald-200"
                    : reviewOutcome.key === "rejected"
                      ? "bg-rose-50/70 border-rose-200"
                      : reviewOutcome.key === "resubmission"
                        ? "bg-amber-50/70 border-amber-200"
                        : "bg-slate-50 border-slate-200"
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-medium text-slate-500">Instructor Review</div>
                    <div className="text-sm font-semibold text-slate-900 mt-0.5 flex items-center gap-2">
                      {reviewOutcome.key === "accepted" ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      ) : reviewOutcome.key === "rejected" ? (
                        <XCircle className="w-4 h-4 text-rose-600" />
                      ) : reviewOutcome.key === "resubmission" ? (
                        <AlertTriangle className="w-4 h-4 text-amber-600" />
                      ) : (
                        <Clock className="w-4 h-4 text-slate-600" />
                      )}
                      <span>{reviewOutcome.label}</span>
                      <span className="font-mono text-xs font-normal text-slate-500">
                        (v{versionNumber})
                      </span>
                    </div>
                  </div>

                  {gradedMarks !== undefined && gradedMarks !== null && (
                    <div className="text-right">
                      <div className="text-[10px] text-slate-600 font-mono">Marks</div>
                      <div className="text-base font-bold text-slate-900 tabular-nums">
                        {gradedMarks} / 20
                      </div>
                    </div>
                  )}
                </div>

                <p className="text-xs text-slate-700 leading-relaxed">
                  {reviewOutcome.description}
                </p>
              </div>

              {submittedFilename && (
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center gap-2.5 text-xs text-slate-700">
                  <FileText className="w-4 h-4 text-slate-500 shrink-0" />
                  <span className="text-slate-500">Submitted file:</span>
                  <span className="font-semibold text-slate-800 truncate">{submittedFilename}</span>
                </div>
              )}

              {reviewNotes && (
                <div className="p-4 rounded-xl bg-purple-50/70 border border-purple-200 text-xs text-purple-900 space-y-1">
                  <div className="font-semibold">Instructor Review Feedback:</div>
                  <p className="text-[11.5px] text-purple-800">&ldquo;{reviewNotes}&rdquo;</p>
                </div>
              )}

              {reviewOutcome.canResubmit && (
                <div className="pt-2 flex justify-end">
                  <Button
                    type="button"
                    onClick={() => setActiveTab("submit")}
                    className="bg-[#8FD9FB] text-[#0B192C] hover:bg-[#70CCF7] border border-[#6BC8F5]/70 text-xs"
                  >
                    <Upload className="w-3.5 h-3.5 mr-1.5" />
                    Upload Resubmission
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
