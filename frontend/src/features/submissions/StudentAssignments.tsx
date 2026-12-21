import React, { useState, useEffect, useCallback } from "react";
import {
  BookOpen,
  Calendar,
  CheckCircle2,
  Upload,
  Clock,
  AlertTriangle,
  FileText,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { academicApi, subscribeData } from "@/services/academicApi";
import {
  submissionsApi,
  SubmissionDetailsResponse,
  getStudentReviewOutcome,
} from "@/services/submissionsApi";
import { StudentSubmissionModal } from "@/features/submissions/StudentSubmissionModal";
import type { Student, Assignment, Section } from "@/types";

interface StudentAssignmentsProps {
  student: Student;
}

export function StudentAssignments({ student }: StudentAssignmentsProps) {
  const [section, setSection] = useState<Section | null>(null);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [submissions, setSubmissions] = useState<SubmissionDetailsResponse[]>([]);
  const [selectedAssignment, setSelectedAssignment] = useState<Assignment | null>(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    const [asgRes, dashRes, subRes] = await Promise.all([
      academicApi.getStudentAssignments(),
      academicApi.getStudentDashboard(),
      submissionsApi.getSubmissions({ studentId: student.id }),
    ]);
    if (asgRes.success && asgRes.data) {
      setAssignments(asgRes.data);
      setErrorMsg(null);
    } else {
      setAssignments([]);
      setErrorMsg(asgRes.error || "Failed to load assignments.");
    }
    if (dashRes.success && dashRes.data) {
      setSection(dashRes.data.section);
    }
    if (subRes.success && subRes.data) {
      setSubmissions(subRes.data);
    } else {
      setSubmissions([]);
    }
    setLoading(false);
  }, [student.id]);

  const loadSubmissions = loadData;

  useEffect(() => {
    void loadData();
    return subscribeData(() => {
      void loadData();
    });
  }, [loadData]);

  const getSubmissionForAssignment = (assignmentId: string) => {
    return submissions.find((s) => (s.assignment_id || s.assignmentId) === assignmentId);
  };

  const openSubmissionModal = (assignment: Assignment) => {
    setSelectedAssignment(assignment);
    setIsModalOpen(true);
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="bg-white border border-slate-200/90 border-l-[3px] border-l-[#4FC3F7] rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#E1F0FF] border border-[#4FC3F7]/40 flex items-center justify-center text-[#1E88E5] shrink-0">
            <BookOpen className="w-4.5 h-4.5" />
          </div>
          <div>
            <h2 className="font-serif text-2xl font-normal text-[#1A2B4C] tracking-tight">
              Course Assignments & Submissions
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Coursework, practical tasks, deadlines, and submission status for{" "}
              <span className="font-medium text-slate-700">
                {section?.sectionName || "your section"}
              </span>
              .
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="font-mono text-xs px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-700 tabular-nums font-medium">
            {assignments.length} Coursework Tasks
          </span>
        </div>
      </div>

      {/* Error Banner */}
      {errorMsg && (
        <div
          role="alert"
          className="bg-rose-50 border border-rose-200 rounded-xl p-3.5 text-xs text-rose-700 flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Assignment List */}
      <div className="space-y-4">
        {loading && assignments.length === 0 ? (
          <div className="bg-white border border-slate-200/90 rounded-2xl p-12 text-center text-slate-500 shadow-xs space-y-2">
            <Clock className="w-6 h-6 text-[#1E88E5] mx-auto animate-spin" />
            <p className="text-xs font-medium">Loading assignments...</p>
          </div>
        ) : assignments.length === 0 ? (
          <div className="bg-white border border-slate-200/90 rounded-2xl p-12 text-center text-slate-600 shadow-xs">
            <div className="w-12 h-12 rounded-xl bg-[#E1F0FF] border border-[#4FC3F7]/40 flex items-center justify-center mx-auto mb-3 text-[#1E88E5]">
              <BookOpen className="w-6 h-6" />
            </div>
            <p className="text-sm font-semibold text-[#1A2B4C]">
              No assignments posted for your section yet.
            </p>
            <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
              Your instructor has not yet scheduled written problem statements or lab submissions
              for {section?.sectionName || "this section"}.
            </p>
          </div>
        ) : (
          assignments.map((assignment) => {
            const isClosed = assignment.status === "Closed";
            const submission = getSubmissionForAssignment(assignment.id);
            const reviewOutcome = submission ? getStudentReviewOutcome(submission) : null;

            return (
              <div
                key={assignment.id}
                className="bg-white border border-slate-200/90 rounded-xl p-5 sm:p-6 space-y-4 shadow-xs hover:border-[#4FC3F7] transition-all"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] font-medium px-2 py-0.5 rounded border border-slate-200 bg-slate-50 text-slate-700">
                        {assignment.subject}
                      </span>

                      {/* Master status badge */}
                      {submission && reviewOutcome ? (
                        <span
                          className={`font-mono text-[10px] font-semibold px-2 py-0.5 rounded border flex items-center gap-1 ${
                            reviewOutcome.key === "accepted"
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : reviewOutcome.key === "resubmission"
                                ? "bg-amber-50 text-amber-700 border-amber-200"
                                : reviewOutcome.key === "rejected"
                                  ? "bg-rose-50 text-rose-700 border-rose-200"
                                  : "bg-[#E1F0FF] text-[#1E88E5] border-[#4FC3F7]/50"
                          }`}
                        >
                          {reviewOutcome.key === "accepted" ? (
                            <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                          ) : reviewOutcome.key === "rejected" ? (
                            <XCircle className="w-3 h-3 text-rose-600" />
                          ) : reviewOutcome.key === "resubmission" ? (
                            <AlertTriangle className="w-3 h-3 text-amber-600" />
                          ) : (
                            <Clock className="w-3 h-3 text-[#1E88E5]" />
                          )}
                          {reviewOutcome.label} (v
                          {submission.submission_version || submission.submissionVersion || 1})
                        </span>
                      ) : (
                        <span className="font-mono text-[10px] font-medium px-2 py-0.5 rounded border bg-slate-100 text-slate-600 border-slate-200">
                          Not Submitted
                        </span>
                      )}
                    </div>
                    <h3 className="text-base font-semibold text-slate-900 mt-2">
                      {assignment.title}
                    </h3>
                  </div>

                  <div className="flex items-center gap-2.5 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs self-start shrink-0 font-mono">
                    <Calendar className="w-3.5 h-3.5 text-slate-500" />
                    <div>
                      <div className="text-[10px] text-slate-600 font-sans font-medium">
                        Due Date
                      </div>
                      <div className="font-semibold text-slate-800 tabular-nums">
                        {assignment.deadline}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="bg-slate-50/80 p-3.5 rounded-lg border border-slate-100 text-xs text-slate-600 leading-relaxed font-mono text-[11.5px]">
                  <div className="font-semibold text-slate-800 mb-1 font-sans">
                    Problem Statement & Deliverables:
                  </div>
                  {assignment.description ||
                    "Submit completed laboratory report and code documentation."}
                </div>

                {/* Submission footer info and CTA button */}
                <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="text-xs text-slate-500 flex items-center gap-2">
                    {submission ? (
                      <>
                        <FileText className="w-4 h-4 text-slate-600" />
                        <span>
                          Submitted file:{" "}
                          <span className="font-semibold text-slate-700">
                            {submission.original_filename || submission.originalFilename}
                          </span>
                        </span>
                      </>
                    ) : (
                      <span>Accepted: PDF, DOCX, TXT, PNG, JPG (Max 25 MB)</span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      disabled={isClosed && !submission}
                      onClick={() => openSubmissionModal(assignment)}
                      className={
                        submission
                          ? "bg-[#F0F6FC] text-[#1A2B4C] hover:bg-[#E1F0FF] border border-slate-200 hover:border-[#4FC3F7] text-xs"
                          : isClosed
                            ? "bg-slate-200 text-slate-500 border border-slate-200 text-xs cursor-not-allowed"
                            : "bg-[#1E88E5] text-white hover:bg-[#2196F3] text-xs"
                      }
                    >
                      {submission && reviewOutcome ? (
                        reviewOutcome.canResubmit ? (
                          <>
                            <Upload className="w-3.5 h-3.5 mr-1.5 text-[#1E88E5]" />
                            Resubmit File
                          </>
                        ) : (
                          <>
                            <FileText className="w-3.5 h-3.5 mr-1.5 text-[#1E88E5]" />
                            View Submission Status
                          </>
                        )
                      ) : isClosed ? (
                        <>
                          <Clock className="w-3.5 h-3.5 mr-1.5" />
                          Submission Closed
                        </>
                      ) : (
                        <>
                          <Upload className="w-3.5 h-3.5 mr-1.5" />
                          Upload & Submit
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Submission & Verification Modal */}
      {selectedAssignment && (
        <StudentSubmissionModal
          assignment={selectedAssignment}
          student={student}
          existingSubmission={getSubmissionForAssignment(selectedAssignment.id)}
          isOpen={isModalOpen}
          onClose={() => {
            setIsModalOpen(false);
            setSelectedAssignment(null);
          }}
          onSubmissionSuccess={() => {
            loadSubmissions();
          }}
        />
      )}
    </div>
  );
}
