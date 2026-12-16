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
      <div className="bg-white border border-[#CBEAFD] rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#E9F7FE] border border-[#CBEAFD] flex items-center justify-center text-[#0B192C] shrink-0">
            <BookOpen className="w-4.5 h-4.5" />
          </div>
          <div>
            <h2 className="font-serif text-2xl font-normal text-slate-900 tracking-tight">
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
          <div className="bg-white border border-[#CBEAFD] rounded-2xl p-12 text-center text-slate-500 shadow-xs space-y-2">
            <Clock className="w-6 h-6 text-slate-600 mx-auto animate-spin" />
            <p className="text-xs font-medium">Loading assignments...</p>
          </div>
        ) : assignments.length === 0 ? (
          <div className="bg-white border border-[#CBEAFD] rounded-2xl p-12 text-center text-slate-600 shadow-xs">
            <div className="w-12 h-12 rounded-xl bg-slate-100 flex items-center justify-center mx-auto mb-3 text-slate-600">
              <BookOpen className="w-6 h-6" />
            </div>
            <p className="text-sm font-semibold text-slate-800">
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
                className="bg-white border border-[#CBEAFD] rounded-xl p-5 sm:p-6 space-y-4 shadow-xs hover:border-slate-300 transition-all"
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
                                  : "bg-[#E9F7FE] text-[#0B192C] border-[#CBEAFD]"
                          }`}
                        >
                          {reviewOutcome.key === "accepted" ? (
                            <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                          ) : reviewOutcome.key === "rejected" ? (
                            <XCircle className="w-3 h-3 text-rose-600" />
                          ) : reviewOutcome.key === "resubmission" ? (
                            <AlertTriangle className="w-3 h-3 text-amber-600" />
                          ) : (
                            <Clock className="w-3 h-3 text-[#0B192C]" />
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
                          ? "bg-slate-100 text-slate-800 hover:bg-slate-200 border border-slate-200 text-xs"
                          : isClosed
                            ? "bg-slate-200 text-slate-500 border border-slate-200 text-xs cursor-not-allowed"
                            : "bg-[#8FD9FB] text-[#0B192C] hover:bg-[#70CCF7] border border-[#6BC8F5]/70 text-xs"
                      }
                    >
                      {submission && reviewOutcome ? (
                        reviewOutcome.canResubmit ? (
                          <>
                            <Upload className="w-3.5 h-3.5 mr-1.5 text-[#0B192C]" />
                            Resubmit File
                          </>
                        ) : (
                          <>
                            <FileText className="w-3.5 h-3.5 mr-1.5 text-[#0B192C]" />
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
