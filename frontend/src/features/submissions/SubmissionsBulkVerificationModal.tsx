import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  ShieldCheck,
  Play,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  FileText,
  X,
  Clock,
  Search,
  Filter,
  CheckSquare,
  Square,
  Sparkles,
  Layers,
  ArrowRight,
  Info,
  Calendar,
  UserCheck,
  RotateCcw,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  submissionsApi,
  SubmissionDetailsResponse,
  QueueProgressResponse,
} from "@/services/submissionsApi";
import type { Assignment, ProjectGroup } from "@/types";

export interface SubmissionsBulkVerificationModalProps {
  assignment?: Assignment | null;
  projectGroup?: ProjectGroup | null;
  isOpen: boolean;
  onClose: () => void;
  initialMode?: "view" | "scan";
}

export function SubmissionsBulkVerificationModal({
  assignment,
  projectGroup,
  isOpen,
  onClose,
  initialMode = "view",
}: SubmissionsBulkVerificationModalProps) {
  const [submissions, setSubmissions] = useState<SubmissionDetailsResponse[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeFilter, setActiveFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedSubIds, setSelectedSubIds] = useState<string[]>([]);
  const [forceRescan, setForceRescan] = useState(false);

  // Queue progress state
  const [activeBatchId, setActiveBatchId] = useState<string | null>(null);
  const [queueProgress, setQueueProgress] = useState<QueueProgressResponse | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);

  // Review & Forensics Drawer state
  const [inspectingSub, setInspectingSub] = useState<SubmissionDetailsResponse | null>(null);
  const [forensicsTab, setForensicsTab] = useState<"summary" | "pages" | "images" | "metadata">(
    "summary",
  );
  const [reviewStatus, setReviewStatus] = useState<
    "Approved" | "Rejected" | "Resubmission Requested"
  >("Approved");
  const [reviewNotes, setReviewNotes] = useState("");
  const [submittingReview, setSubmittingReview] = useState(false);
  const [scanningForensics, setScanningForensics] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const handleOpenInspect = async (sub: SubmissionDetailsResponse) => {
    setActionError(null);
    setInspectingSub(sub);
    setReviewNotes(sub.teacher_review_notes || sub.teacherReviewNotes || "");
    try {
      const res = await submissionsApi.getSubmissionDetails(sub.id);
      if (res.success && res.data) {
        setInspectingSub((prev) => (prev && prev.id === sub.id ? { ...prev, ...res.data } : prev));
      }
    } catch {
      // Keep existing sub
    }
  };

  const handleRunForensicsScan = async (subId: string) => {
    try {
      setScanningForensics(true);
      const res = await submissionsApi.getSubmissionForensics(subId);
      if (res.success && res.data) {
        const forensicsData = res.data;
        setInspectingSub((prev) =>
          prev && prev.id === subId
            ? {
                ...prev,
                edit_prediction: forensicsData.editPrediction,
                forensic_analysis: forensicsData as Record<string, unknown>,
              }
            : prev,
        );
        // Also update in submissions list
        setSubmissions((prevList) =>
          prevList.map((item) =>
            item.id === subId
              ? {
                  ...item,
                  edit_prediction: forensicsData.editPrediction,
                  forensic_analysis: forensicsData as Record<string, unknown>,
                }
              : item,
          ),
        );
      }
    } catch (err) {
      console.error("Forensics scan error:", err);
    } finally {
      setScanningForensics(false);
    }
  };

  // Identify context
  const isProject = Boolean(projectGroup && !assignment);
  const contextTitle = isProject
    ? `${projectGroup?.groupName}: ${projectGroup?.projectTitle}`
    : assignment?.title || "Coursework Assignment";
  const contextSubtitle = isProject
    ? `Project Deliverables Verification · ${projectGroup?.members.length || 0} Team Members`
    : `Assignment Submissions & Academic Integrity Verification`;

  const loadSubmissions = useCallback(async () => {
    try {
      setLoading(true);
      if (assignment) {
        const res = await submissionsApi.getSubmissions({ assignmentId: assignment.id });
        if (res.success && res.data) {
          setSubmissions(res.data);
          // By default, pre-select unverified submissions for quick scanning
          const unverified = res.data.filter((s) => s.status !== "Verified").map((s) => s.id);
          setSelectedSubIds(unverified);
        }
      } else if (projectGroup) {
        // Fetch submissions for this section, and filter by project members or deliverables
        const res = await submissionsApi.getSubmissions({ sectionId: projectGroup.sectionId });
        let groupSubs: SubmissionDetailsResponse[] = [];
        if (res.success && res.data) {
          const memberIds = new Set(projectGroup.members.map((m) => m.studentId));
          groupSubs = res.data.filter((s) => memberIds.has(s.student_id || s.studentId || ""));
        }

        // Also map any group deliverables stored locally on the project group
        const dbDeliverables = projectGroup.deliverables || [];
        if (dbDeliverables.length > 0) {
          const deliverableSubs: SubmissionDetailsResponse[] = dbDeliverables.map((d) => ({
            id: d.id,
            assignment_id: projectGroup.id,
            student_id: d.studentId,
            student_name: d.studentName,
            status:
              d.verificationStatus === "verified"
                ? "Verified"
                : d.verificationStatus === "flagged"
                  ? "Needs Teacher Review"
                  : "Submitted",
            submitted_at: d.submittedAt,
            file_name: d.filename,
            file_size: d.fileSize,
            file_mime_type: d.fileMimeType,
            sha256_hash: d.sha256Hash || "sha256-" + d.id,
            verification_status: d.verificationStatus === "verified" ? "PASS" : "PENDING",
            verification_score:
              d.verificationScore || (d.verificationStatus === "verified" ? 98 : 0),
            flag_count: d.verificationStatus === "flagged" ? 1 : 0,
          }));

          const existingIds = new Set(groupSubs.map((s) => s.id));
          for (const ds of deliverableSubs) {
            if (!existingIds.has(ds.id)) groupSubs.push(ds);
          }
        }

        setSubmissions(groupSubs);
        const unverified = groupSubs.filter((s) => s.status !== "Verified").map((s) => s.id);
        setSelectedSubIds(unverified);
      }
    } catch {
      // Ignore
    } finally {
      setLoading(false);
    }
  }, [assignment, projectGroup]);

  useEffect(() => {
    if (isOpen) {
      loadSubmissions();
    }
  }, [isOpen, loadSubmissions]);

  // Polling queue progress when verifying
  useEffect(() => {
    let timer: NodeJS.Timeout;
    if (isVerifying && activeBatchId) {
      timer = setInterval(async () => {
        const res = await submissionsApi.getQueueProgress(activeBatchId);
        if (res.success && res.data) {
          setQueueProgress(res.data);
          if (res.data.isComplete) {
            setIsVerifying(false);
            loadSubmissions();
          }
        }
      }, 1500);
    }
    return () => clearInterval(timer);
  }, [isVerifying, activeBatchId, loadSubmissions]);

  // Filtered list
  const filteredSubmissions = submissions.filter((s) => {
    if (activeFilter === "verified" && s.status !== "Verified") return false;
    if (activeFilter === "needs_review" && s.status !== "Needs Teacher Review") return false;
    if (activeFilter === "rejected" && s.status !== "Rejected") return false;
    if (
      activeFilter === "pending" &&
      s.status !== "Submitted" &&
      s.status !== "Queued for Verification"
    )
      return false;

    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      const studentName = (s.student_name || s.studentName || "").toLowerCase();
      const rollNumber = (s.roll_number || s.rollNumber || "").toLowerCase();
      const filename = (s.original_filename || s.originalFilename || "").toLowerCase();
      return studentName.includes(q) || rollNumber.includes(q) || filename.includes(q);
    }
    return true;
  });

  // Eligible count
  const eligibleSubmissions = submissions.filter((s) => forceRescan || s.status !== "Verified");

  const handleToggleSelectAll = () => {
    if (selectedSubIds.length === eligibleSubmissions.length) {
      setSelectedSubIds([]);
    } else {
      setSelectedSubIds(eligibleSubmissions.map((s) => s.id));
    }
  };

  const handleToggleSub = (id: string) => {
    if (selectedSubIds.includes(id)) {
      setSelectedSubIds(selectedSubIds.filter((item) => item !== id));
    } else {
      setSelectedSubIds([...selectedSubIds, id]);
    }
  };

  const handleTriggerBulkVerification = async () => {
    setActionError(null);
    if (selectedSubIds.length === 0) {
      setActionError("Please select at least one submission to scan.");
      return;
    }

    try {
      setIsVerifying(true);
      const res = await submissionsApi.triggerBulkVerification({
        assignmentId: assignment?.id,
        sectionId: assignment?.sectionId || projectGroup?.sectionId,
        submissionIds: selectedSubIds,
      });

      if (res.success && res.data) {
        setActiveBatchId(res.data.batchId);
        setQueueProgress({
          batchId: res.data.batchId,
          total: res.data.queuedCount,
          processed: 0,
          pending: res.data.queuedCount,
          processing: 0,
          verified: 0,
          needsReview: 0,
          failed: 0,
          percent: 0,
          isComplete: false,
        });
      } else {
        setIsVerifying(false);
        setActionError(res.error || "No submissions available to verify.");
      }
    } catch {
      setIsVerifying(false);
      setActionError("Failed to queue verification batch.");
    }
  };

  const handleSaveReview = async () => {
    if (!inspectingSub) return;
    setActionError(null);
    try {
      setSubmittingReview(true);
      const res = await submissionsApi.reviewSubmission(inspectingSub.id, {
        status: reviewStatus,
        reviewNotes: reviewNotes.trim(),
      });

      if (res.success) {
        setInspectingSub(null);
        setReviewNotes("");
        loadSubmissions();
      } else {
        setActionError(res.error || "Review submission failed.");
      }
    } catch {
      setActionError("Error submitting review.");
    } finally {
      setSubmittingReview(false);
    }
  };

  // Metrics summary
  const totalCount = submissions.length;
  const verifiedCount = submissions.filter((s) => s.status === "Verified").length;
  const needsReviewCount = submissions.filter((s) => s.status === "Needs Teacher Review").length;
  const pendingCount = submissions.filter(
    (s) => s.status === "Submitted" || s.status === "Queued for Verification",
  ).length;

  return (
    <>
      <Dialog
        open={isOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !inspectingSub) onClose();
        }}
      >
        <DialogContent className="bg-white rounded-2xl shadow-2xl border border-[#CBEAFD] w-[calc(100vw-2rem)] max-w-5xl max-h-[92vh] flex flex-col overflow-hidden text-slate-900 p-0 gap-0 [&>button:last-child]:hidden">
          {/* Header */}
          <div className="p-5 sm:p-6 border-b border-slate-100 flex flex-col sm:flex-row sm:items-start justify-between gap-4 bg-slate-50/70">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[11px] font-semibold px-2.5 py-0.5 rounded bg-[#E9F7FE] text-[#0369A1] border border-[#CBEAFD]">
                  {isProject ? "Group Project" : assignment?.subject || "Coursework"}
                </span>
                <span className="font-mono text-[10px] font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                  {totalCount} Total Submissions
                </span>
              </div>
              <DialogTitle className="text-xl font-serif font-semibold text-slate-900 mt-2">
                {contextTitle}
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-500 mt-0.5">
                {contextSubtitle}
              </DialogDescription>
            </div>

            <div className="flex items-center gap-2.5 self-start sm:self-auto shrink-0">
              <Button
                onClick={handleTriggerBulkVerification}
                disabled={isVerifying || selectedSubIds.length === 0}
                className="bg-[#8FD9FB] hover:bg-[#70CCF7] text-[#0B192C] border border-[#6BC8F5]/70 text-xs h-9 px-4 gap-1.5 shadow-xs font-medium"
              >
                {isVerifying ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin mr-1" aria-hidden="true" />
                    <span>Verifying Batch...</span>
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5 mr-1" aria-hidden="true" />
                    <span>Scan Selected ({selectedSubIds.length})</span>
                  </>
                )}
              </Button>

              <button
                type="button"
                aria-label="Close verification dialog"
                onClick={onClose}
                className="p-1.5 rounded-lg text-slate-600 hover:text-slate-600 hover:bg-slate-200 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Inline Action Error Banner */}
          {actionError && (
            <div
              role="alert"
              className="mx-6 mt-3 px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center justify-between gap-2"
            >
              <span className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{actionError}</span>
              </span>
              <button
                type="button"
                onClick={() => setActionError(null)}
                className="text-rose-500 hover:text-rose-700 p-0.5"
                aria-label="Dismiss error"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Real-time Summary Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-4 px-6 bg-white border-b border-slate-100 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[10px] uppercase font-mono text-slate-600 font-semibold">
                Total Submissions
              </div>
              <div className="text-lg font-bold text-slate-800 font-mono mt-0.5">{totalCount}</div>
            </div>
            <div className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200">
              <div className="text-[10px] uppercase font-mono text-emerald-600 font-semibold">
                Verified
              </div>
              <div className="text-lg font-bold text-emerald-900 font-mono mt-0.5">
                {verifiedCount}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-amber-50/60 border border-amber-200">
              <div className="text-[10px] uppercase font-mono text-amber-600 font-semibold">
                Pending Scan
              </div>
              <div className="text-lg font-bold text-amber-900 font-mono mt-0.5">
                {pendingCount}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-rose-50/60 border border-rose-200">
              <div className="text-[10px] uppercase font-mono text-rose-600 font-semibold">
                Needs Review
              </div>
              <div className="text-lg font-bold text-rose-900 font-mono mt-0.5">
                {needsReviewCount}
              </div>
            </div>
          </div>

          {/* Live Queue Progress Banner */}
          {queueProgress && (
            <div className="bg-[#E9F7FE] text-[#0B192C] p-4 px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#CBEAFD] animate-in fade-in">
              <div className="space-y-1 flex-1">
                <div className="flex items-center justify-between text-xs font-mono">
                  <span className="flex items-center gap-1.5 text-[#0B192C] font-medium">
                    <ShieldCheck className="w-4 h-4 text-[#0369A1]" />
                    Concurrency Queue (5 parallel workers active)
                  </span>
                  <span className="font-semibold text-[#0369A1] tabular-nums">
                    {queueProgress.percent}% ({queueProgress.processed} / {queueProgress.total})
                  </span>
                </div>
                <div className="w-full bg-white border border-[#CBEAFD] rounded-full h-2 overflow-hidden">
                  <div
                    className="bg-[#0369A1] h-2 rounded-full transition-all duration-300"
                    style={{ width: `${queueProgress.percent}%` }}
                  />
                </div>
              </div>

              <div className="flex items-center gap-3 text-xs font-mono shrink-0">
                <span className="text-emerald-700 font-semibold">
                  ✓ {queueProgress.verified} Verified
                </span>
                <span className="text-amber-700 font-semibold">
                  ⚠ {queueProgress.needsReview} Review
                </span>
                <span className="text-rose-400 font-semibold">✗ {queueProgress.failed} Failed</span>
              </div>
            </div>
          )}

          {/* Toolbar: Filters & Selection Controls */}
          <div className="p-3.5 px-6 border-b border-slate-100 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2 overflow-x-auto pb-1 sm:pb-0">
              <button
                onClick={handleToggleSelectAll}
                className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 font-medium text-slate-700"
              >
                {selectedSubIds.length === eligibleSubmissions.length &&
                eligibleSubmissions.length > 0 ? (
                  <CheckSquare className="w-3.5 h-3.5 text-[#0369A1]" />
                ) : (
                  <Square className="w-3.5 h-3.5 text-slate-600" />
                )}
                <span>Select All Eligible ({eligibleSubmissions.length})</span>
              </button>

              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer ml-1">
                <input
                  type="checkbox"
                  checked={forceRescan}
                  onChange={(e) => setForceRescan(e.target.checked)}
                  className="w-3.5 h-3.5 rounded border-slate-300 text-[#0369A1] focus:ring-[#0369A1]"
                />
                <span>Force Re-scan Verified</span>
              </label>

              <div className="h-4 w-px bg-slate-200 mx-1 hidden sm:block" />

              {[
                { id: "all", label: "All" },
                { id: "verified", label: "Verified" },
                { id: "needs_review", label: "Needs Review" },
                { id: "pending", label: "Pending" },
              ].map((f) => (
                <button
                  key={f.id}
                  onClick={() => setActiveFilter(f.id)}
                  className={`text-xs px-2.5 py-1 rounded-md border font-medium transition-all ${
                    activeFilter === f.id
                      ? "bg-[#8FD9FB] text-[#0B192C] border-[#6BC8F5] font-semibold"
                      : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-600" />
              <input
                type="text"
                placeholder="Search student or file..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 focus:outline-hidden focus:ring-1 focus:ring-[#0369A1]"
              />
            </div>
          </div>

          {/* Submissions Table */}
          <div className="overflow-y-auto flex-1 p-6">
            {loading ? (
              <div className="p-12 text-center text-slate-600">
                <RefreshCw className="w-8 h-8 animate-spin mx-auto mb-2 text-slate-300" />
                <p className="text-xs">Loading submission roster...</p>
              </div>
            ) : filteredSubmissions.length === 0 ? (
              <div className="p-12 text-center text-slate-600 bg-slate-50/50 rounded-xl border border-slate-200">
                <FileText className="w-10 h-10 mx-auto mb-2 text-slate-300" />
                <p className="text-sm font-semibold text-slate-700">No submissions found</p>
                <p className="text-xs text-slate-500 mt-0.5">
                  No student records match the selected filter criteria.
                </p>
              </div>
            ) : (
              <div className="border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-100 bg-white shadow-2xs">
                {filteredSubmissions.map((sub) => {
                  const isSelected = selectedSubIds.includes(sub.id);
                  return (
                    <div
                      key={sub.id}
                      className={`p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                        isSelected ? "bg-[#E9F7FE]" : "hover:bg-slate-50/70"
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <button
                          onClick={() => handleToggleSub(sub.id)}
                          className="text-slate-600 hover:text-[#0369A1] transition-colors cursor-pointer shrink-0"
                        >
                          {isSelected ? (
                            <CheckSquare className="w-4 h-4 text-[#0369A1]" />
                          ) : (
                            <Square className="w-4 h-4 text-slate-300" />
                          )}
                        </button>

                        <div className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-700 font-mono text-xs font-semibold shrink-0">
                          {(sub.roll_number || sub.rollNumber || "00").substring(0, 2)}
                        </div>

                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-slate-900 truncate">
                              {sub.student_name || sub.studentName}
                            </span>
                            <span className="font-mono text-[11px] text-slate-500">
                              (Roll: {sub.roll_number || sub.rollNumber})
                            </span>
                            <span className="font-mono text-[10px] px-1.5 py-0.2 rounded bg-slate-100 border border-slate-200 text-slate-600">
                              v{sub.submission_version || sub.submissionVersion || 1}
                            </span>
                          </div>

                          <div className="flex items-center gap-2 text-[11px] text-slate-500 mt-0.5 font-mono">
                            <span className="text-slate-700 font-sans truncate">
                              {sub.original_filename || sub.originalFilename}
                            </span>
                            <span>·</span>
                            <span>
                              {(Number(sub.file_size || sub.fileSize || 0) / 1024).toFixed(1)} KB
                            </span>
                            <span>·</span>
                            <span>
                              {new Date(
                                sub.created_at || sub.createdAt || Date.now(),
                              ).toLocaleDateString()}
                            </span>
                            {sub.edit_prediction && (
                              <>
                                <span>·</span>
                                <span
                                  className={`px-2 py-0.2 rounded-full border text-[10px] font-semibold ${
                                    sub.edit_prediction.isEdited
                                      ? "bg-amber-50 text-amber-700 border-amber-300"
                                      : "bg-emerald-50 text-emerald-700 border-emerald-300"
                                  }`}
                                >
                                  {sub.edit_prediction.isEdited ? "⚠️ Edited" : "✓ Original"}
                                  {sub.edit_prediction.totalEditingTimeMinutes
                                    ? ` (${sub.edit_prediction.totalEditingTimeMinutes}m)`
                                    : ""}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Status badge & Forensics CTA */}
                      <div className="flex items-center gap-3 self-end sm:self-auto shrink-0">
                        <div className="text-right">
                          <span
                            className={`font-mono text-[10px] font-semibold px-2.5 py-0.5 rounded-full border inline-flex items-center gap-1 ${
                              sub.status === "Verified"
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                : sub.status === "Needs Teacher Review"
                                  ? "bg-amber-50 text-amber-700 border-amber-200"
                                  : sub.status === "Rejected"
                                    ? "bg-rose-50 text-rose-700 border-rose-200"
                                    : "bg-[#E9F7FE] text-[#0369A1] border-[#CBEAFD]"
                            }`}
                          >
                            {sub.status === "Verified" ? (
                              <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                            ) : sub.status === "Needs Teacher Review" ? (
                              <AlertTriangle className="w-3 h-3 text-amber-600" />
                            ) : (
                              <Clock className="w-3 h-3 text-[#0369A1]" />
                            )}
                            {sub.status}
                          </span>
                          {sub.verification_score !== undefined && (
                            <div className="text-[10px] font-mono text-slate-600 mt-0.5">
                              Score: {sub.verification_score}%
                            </div>
                          )}
                        </div>

                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleOpenInspect(sub)}
                          className="text-xs h-7.5 px-3 border-slate-300 hover:bg-slate-100 font-medium"
                        >
                          <span>Inspect &amp; Review</span>
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Detailed Document Forensics & Review Modal (Sibling Radix Portal — never clipped by parent Dialog) */}
      <Dialog
        open={Boolean(inspectingSub)}
        onOpenChange={(nextOpen) => (!nextOpen ? setInspectingSub(null) : undefined)}
      >
        {inspectingSub && (
          <DialogContent className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-[calc(100vw-2rem)] max-w-3xl max-h-[90vh] flex flex-col overflow-hidden text-slate-900 p-0 gap-0 [&>button:last-child]:hidden">
            {/* Sticky Header */}
            <div className="px-6 py-4 border-b border-slate-100 bg-slate-50/70 flex items-start justify-between gap-4 shrink-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[10px] font-semibold px-2 py-0.5 rounded bg-[#E9F7FE] text-[#0369A1] border border-[#CBEAFD]">
                    Document Forensics &amp; Review
                  </span>
                  <span className="text-xs text-slate-500 font-mono">
                    v{inspectingSub.submission_version || inspectingSub.submissionVersion || 1}
                  </span>
                </div>
                <DialogTitle className="text-base font-semibold text-slate-900 mt-1 truncate">
                  {inspectingSub.student_name || inspectingSub.studentName} —{" "}
                  {inspectingSub.original_filename || inspectingSub.originalFilename}
                </DialogTitle>
                <DialogDescription className="text-[11px] text-slate-500 font-mono mt-0.5">
                  Roll: {inspectingSub.roll_number || inspectingSub.rollNumber} · Submitted:{" "}
                  {new Date(
                    inspectingSub.created_at || inspectingSub.createdAt || Date.now(),
                  ).toLocaleString()}
                </DialogDescription>
              </div>

              <button
                type="button"
                aria-label="Close document forensics dialog"
                onClick={() => setInspectingSub(null)}
                className="p-1.5 rounded-lg text-slate-600 hover:text-slate-600 hover:bg-slate-200/70 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="overflow-y-auto flex-1 p-6 space-y-4">
              {/* Word & PDF Edit Prediction Hero Card (Teacher Scan Engine) */}
              {inspectingSub.edit_prediction ? (
                <div
                  className={`p-4 rounded-xl border space-y-2.5 ${
                    inspectingSub.edit_prediction.isEdited
                      ? "bg-amber-50/70 border-amber-300 text-amber-900"
                      : "bg-emerald-50/70 border-emerald-300 text-emerald-900"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-xs font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full border ${
                          inspectingSub.edit_prediction.isEdited
                            ? "bg-amber-100 text-amber-800 border-amber-300"
                            : "bg-emerald-100 text-emerald-800 border-emerald-300"
                        }`}
                      >
                        {inspectingSub.edit_prediction.isEdited
                          ? "⚠️ Edited Document Detected"
                          : "✓ Original / Clean Document"}
                      </span>
                      <span className="text-xs font-mono font-medium">
                        {inspectingSub.edit_prediction.confidence}% confidence
                      </span>
                    </div>

                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => handleRunForensicsScan(inspectingSub.id)}
                      disabled={scanningForensics}
                      className="text-[11px] h-7 bg-white hover:bg-slate-50 border-slate-200"
                    >
                      {scanningForensics ? (
                        <>
                          <Loader2 className="w-3 h-3 animate-spin mr-1 text-[#0369A1]" />
                          <span>Scanning...</span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-3 h-3 mr-1 text-purple-600" />
                          <span>Re-Scan Forensics</span>
                        </>
                      )}
                    </Button>
                  </div>

                  <p className="text-xs leading-relaxed font-medium">
                    {inspectingSub.edit_prediction.summary}
                  </p>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 font-mono text-xs">
                    <div className="p-2 bg-white/80 rounded-lg border border-slate-200/60">
                      <span className="text-[10px] text-slate-500 uppercase block font-sans">
                        Original Author
                      </span>
                      <span className="font-semibold text-slate-900 truncate block">
                        {inspectingSub.edit_prediction.author || "Unknown"}
                      </span>
                    </div>
                    <div className="p-2 bg-white/80 rounded-lg border border-slate-200/60">
                      <span className="text-[10px] text-slate-500 uppercase block font-sans">
                        Last Modified By
                      </span>
                      <span
                        className={`font-semibold truncate block ${
                          inspectingSub.edit_prediction.authorMismatch
                            ? "text-rose-600 font-bold"
                            : "text-slate-900"
                        }`}
                      >
                        {inspectingSub.edit_prediction.lastModifiedBy || "Unknown"}
                      </span>
                    </div>
                    <div className="p-2 bg-white/80 rounded-lg border border-slate-200/60">
                      <span className="text-[10px] text-slate-500 uppercase block font-sans">
                        Editing Time
                      </span>
                      <span className="font-semibold text-slate-900 block">
                        {inspectingSub.edit_prediction.totalEditingTimeMinutes !== null &&
                        inspectingSub.edit_prediction.totalEditingTimeMinutes !== undefined
                          ? `${inspectingSub.edit_prediction.totalEditingTimeMinutes} min(s)`
                          : "Not recorded"}
                      </span>
                    </div>
                    <div className="p-2 bg-white/80 rounded-lg border border-slate-200/60">
                      <span className="text-[10px] text-slate-500 uppercase block font-sans">
                        Revision Number
                      </span>
                      <span className="font-semibold text-slate-900 block">
                        Rev {inspectingSub.edit_prediction.revisionCount || 1}
                      </span>
                    </div>
                  </div>

                  {inspectingSub.edit_prediction.editIndicators &&
                    inspectingSub.edit_prediction.editIndicators.length > 0 && (
                      <div className="space-y-1 pt-1 border-t border-amber-200/60 text-[11px]">
                        <span className="font-semibold text-slate-700 block">
                          Detected Forensic Edit Indicators:
                        </span>
                        <ul className="list-disc list-inside space-y-0.5 text-slate-600 font-mono">
                          {inspectingSub.edit_prediction.editIndicators.map((ind, idx) => (
                            <li key={idx} className="truncate">
                              {ind}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                </div>
              ) : (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
                  <div className="text-xs text-slate-600">
                    <span className="font-semibold text-slate-800">Teacher Scan Forensics:</span>{" "}
                    Run deep Python inspection to predict whether this document has been modified or
                    edited.
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleRunForensicsScan(inspectingSub.id)}
                    disabled={scanningForensics}
                    className="text-xs h-7.5 bg-white border-slate-300 font-medium shrink-0"
                  >
                    {scanningForensics ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5 text-[#0369A1]" />
                        <span>Analyzing...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3.5 h-3.5 mr-1.5 text-purple-600" />
                        <span>Run Forensics Scan</span>
                      </>
                    )}
                  </Button>
                </div>
              )}

              {/* Navigation Tabs for Forensics */}
              <div className="flex border-b border-slate-100 text-xs gap-4">
                {[
                  { id: "summary", label: "Analysis Summary" },
                  { id: "pages", label: "Page-Wise Changes" },
                  { id: "images", label: "Image Forensics" },
                  { id: "metadata", label: "Document Metadata" },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() =>
                      setForensicsTab(tab.id as "summary" | "pages" | "images" | "metadata")
                    }
                    className={`pb-2 font-medium border-b-2 transition-colors ${
                      forensicsTab === tab.id
                        ? "border-[#0369A1] text-[#0369A1]"
                        : "border-transparent text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* Tab 1: Summary */}
              {forensicsTab === "summary" &&
                (() => {
                  const rawRisk = inspectingSub.forensic_analysis?.riskScore;
                  const riskScore = typeof rawRisk === "number" ? rawRisk : null;
                  const hasSimilarity =
                    typeof inspectingSub.similarity_metrics?.maxSimilarity === "number";
                  const hasVerificationScore = typeof inspectingSub.verification_score === "number";
                  const checks = inspectingSub.verification_checks ?? [];

                  return (
                    <div className="space-y-3">
                      <div className="grid grid-cols-3 gap-2.5 text-xs">
                        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                          <div className="text-[10px] uppercase font-mono text-slate-600">
                            Text Similarity
                          </div>
                          <div className="text-base font-bold text-slate-900 font-mono mt-0.5">
                            {hasSimilarity
                              ? `${(inspectingSub.similarity_metrics!.maxSimilarity * 100).toFixed(1)}%`
                              : "N/A"}
                          </div>
                          <div className="text-[10px] text-slate-500 mt-0.5">
                            {hasSimilarity ? "Compared vs peer corpus" : "Not yet scanned"}
                          </div>
                        </div>
                        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                          <div className="text-[10px] uppercase font-mono text-slate-600">
                            Forensics Risk
                          </div>
                          <div className="text-base font-bold text-slate-900 font-mono mt-0.5">
                            {riskScore !== null ? `${riskScore} / 100` : "Not scanned"}
                          </div>
                          <div className="text-[10px] text-slate-500 mt-0.5">
                            {riskScore !== null ? "Teacher Scan risk score" : "Run Forensics Scan"}
                          </div>
                        </div>
                        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                          <div className="text-[10px] uppercase font-mono text-slate-600">
                            Verification Score
                          </div>
                          <div className="text-base font-bold text-slate-900 font-mono mt-0.5">
                            {hasVerificationScore
                              ? `${inspectingSub.verification_score} / 100`
                              : "Pending"}
                          </div>
                          <div className="text-[10px] text-slate-500 mt-0.5">
                            {inspectingSub.result_status || inspectingSub.status || "Awaiting scan"}
                          </div>
                        </div>
                      </div>

                      {inspectingSub.similarity_metrics?.flagged && (
                        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-start gap-2">
                          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                          <div>
                            <strong>Similarity Indicator Detected:</strong> High overlap (
                            {(inspectingSub.similarity_metrics.maxSimilarity * 100).toFixed(0)}%)
                            with{" "}
                            {inspectingSub.similarity_metrics.matchedStudentName ||
                              "another student"}
                            .
                            <p className="text-[11px] text-amber-700 mt-0.5">
                              Note: Common lab templates may produce matching boilerplates. Use
                              faculty discretion before marking.
                            </p>
                          </div>
                        </div>
                      )}

                      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1.5">
                        <div className="font-semibold text-slate-800">
                          Automated Verification Checks
                        </div>
                        {checks.length === 0 ? (
                          <div className="text-[11px] text-slate-500 py-1">
                            No automated verification checks recorded yet. Queue a verification scan
                            to inspect checks.
                          </div>
                        ) : (
                          checks.map((c, i) => (
                            <div
                              key={i}
                              className="flex items-center justify-between text-[11px] gap-2"
                            >
                              <span className="flex items-center gap-1.5 text-slate-700">
                                {c.passed ? (
                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                ) : (
                                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                )}
                                {c.name}
                              </span>
                              <span className="font-mono text-slate-500 text-right">
                                {c.details}
                              </span>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  );
                })()}

              {/* Tab 2: Page-Wise Changes */}
              {forensicsTab === "pages" &&
                (() => {
                  const forensicMetadata = (inspectingSub.forensic_analysis?.metadata ??
                    {}) as Record<string, unknown>;
                  const pageMap =
                    (forensicMetadata["DOCX Page-by-Page Image & Layer Map"] as
                      Record<string, unknown> | undefined) ??
                    (forensicMetadata["PDF Page-by-Page Image & Layer Map"] as
                      Record<string, unknown> | undefined);
                  const pageEntries =
                    pageMap && typeof pageMap === "object" ? Object.entries(pageMap) : [];

                  return (
                    <div className="space-y-2 text-xs">
                      <div className="p-2.5 rounded-lg bg-[#E9F7FE] border border-[#CBEAFD] text-[#0369A1] text-[11px] flex items-center gap-2">
                        <Info className="w-4 h-4 text-[#0369A1] shrink-0" />
                        <span>
                          Page-by-page layer &amp; embedded artifact map extracted by Teacher Scan.
                        </span>
                      </div>

                      {pageEntries.length === 0 ? (
                        <div className="p-4 rounded-lg border border-dashed border-slate-200 bg-slate-50 text-center text-[11px] text-slate-500">
                          Run Forensics Scan to inspect page-by-page layer maps.
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {pageEntries.map(([pageKey, pageVal]) => (
                            <div
                              key={pageKey}
                              className="p-2.5 rounded-lg border border-slate-200 bg-slate-50 space-y-1"
                            >
                              <div className="font-semibold text-slate-800">{pageKey}</div>
                              <div className="text-[11px] text-slate-600 font-mono break-words">
                                {typeof pageVal === "object" && pageVal !== null
                                  ? JSON.stringify(pageVal)
                                  : String(pageVal)}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })()}

              {/* Tab 3: Images */}
              {forensicsTab === "images" &&
                (() => {
                  const forensicMetadata = (inspectingSub.forensic_analysis?.metadata ??
                    {}) as Record<string, unknown>;
                  const embeddedMedia = forensicMetadata[
                    "Embedded Media Forensics (word/media)"
                  ] as Record<string, unknown> | undefined;
                  const visualTampering = forensicMetadata[
                    "Visual Tampering & Overlay Forensics"
                  ] as Record<string, unknown> | undefined;
                  const mediaEntries =
                    embeddedMedia && typeof embeddedMedia === "object"
                      ? Object.entries(embeddedMedia)
                      : [];
                  const visualEntries =
                    visualTampering && typeof visualTampering === "object"
                      ? Object.entries(visualTampering)
                      : [];

                  return (
                    <div className="space-y-2 text-xs">
                      <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-700 text-[11px] flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-purple-600 shrink-0" />
                        <span>
                          Embedded media forensics &amp; visual overlay analysis extracted from the
                          submitted file.
                        </span>
                      </div>

                      {mediaEntries.length === 0 && visualEntries.length === 0 ? (
                        <div className="p-4 rounded-lg border border-dashed border-slate-200 bg-slate-50 text-center text-[11px] text-slate-500">
                          No embedded image forensics recorded yet. Run Forensics Scan to inspect
                          embedded media and visual overlays.
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {mediaEntries.map(([k, v]) => (
                            <div
                              key={`media-${k}`}
                              className="p-3 rounded-lg border border-slate-200 bg-white space-y-1"
                            >
                              <div className="font-semibold text-slate-800 text-[11px]">{k}</div>
                              <p className="text-[11px] text-slate-600 font-mono leading-relaxed break-words">
                                {typeof v === "object" && v !== null
                                  ? JSON.stringify(v)
                                  : String(v)}
                              </p>
                            </div>
                          ))}
                          {visualEntries.map(([k, v]) => (
                            <div
                              key={`visual-${k}`}
                              className="p-3 rounded-lg border border-amber-200/80 bg-amber-50/40 space-y-1"
                            >
                              <div className="font-semibold text-slate-800 text-[11px]">{k}</div>
                              <p className="text-[11px] text-slate-600 font-mono leading-relaxed break-words">
                                {typeof v === "object" && v !== null
                                  ? JSON.stringify(v)
                                  : String(v)}
                              </p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })()}

              {/* Tab 4: Metadata */}
              {forensicsTab === "metadata" && (
                <div className="space-y-2 text-xs">
                  <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
                    <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                      <div className="text-slate-600 uppercase text-[10px]">Author / Creator</div>
                      <div className="text-slate-800 font-semibold mt-0.5 truncate">
                        {inspectingSub.edit_prediction?.author ||
                          inspectingSub.student_name ||
                          "Student"}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                      <div className="text-slate-600 uppercase text-[10px]">Last Modified By</div>
                      <div className="text-slate-800 font-semibold mt-0.5 truncate">
                        {inspectingSub.edit_prediction?.lastModifiedBy || "Not recorded"}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                      <div className="text-slate-600 uppercase text-[10px]">File Size</div>
                      <div className="text-slate-800 font-semibold mt-0.5">
                        {(Number(inspectingSub.file_size || 0) / 1024).toFixed(1)} KB
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                      <div className="text-slate-600 uppercase text-[10px]">Editing Duration</div>
                      <div className="text-slate-800 font-semibold mt-0.5">
                        {inspectingSub.edit_prediction?.totalEditingTimeMinutes !== null &&
                        inspectingSub.edit_prediction?.totalEditingTimeMinutes !== undefined
                          ? `${inspectingSub.edit_prediction.totalEditingTimeMinutes} min(s)`
                          : "Not recorded"}
                      </div>
                    </div>
                  </div>

                  {Boolean(inspectingSub.forensic_analysis?.metadata) && (
                    <div className="mt-3 p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                      <span className="text-[11px] font-bold text-slate-800 block">
                        Deep Forensics Metadata Manifest
                      </span>
                      {Object.entries(
                        (inspectingSub.forensic_analysis?.metadata || {}) as Record<
                          string,
                          unknown
                        >,
                      ).map(([secName, secData]: [string, unknown]) =>
                        typeof secData === "object" && secData !== null ? (
                          <div key={secName} className="space-y-1">
                            <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider block">
                              {secName}
                            </span>
                            <div className="grid grid-cols-2 gap-1 text-[10px] font-mono">
                              {Object.entries(secData as Record<string, unknown>)
                                .slice(0, 6)
                                .map(([k, v]) => (
                                  <div
                                    key={k}
                                    className="p-1.5 rounded bg-white border border-slate-200/60 truncate"
                                  >
                                    <span className="text-slate-600 block">{k}:</span>
                                    <span className="text-slate-800 font-medium">{String(v)}</span>
                                  </div>
                                ))}
                            </div>
                          </div>
                        ) : null,
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Teacher Decision Actions */}
              <div className="pt-3 border-t border-slate-100 space-y-3">
                <div className="text-xs font-semibold text-slate-800">
                  Faculty Decision &amp; Feedback:
                </div>

                <div className="flex flex-wrap gap-2 text-xs">
                  {[
                    {
                      id: "Approved",
                      label: "Approve Submission",
                      cls: "bg-emerald-50 text-emerald-800 border-emerald-300",
                    },
                    {
                      id: "Resubmission Requested",
                      label: "Request Resubmission",
                      cls: "bg-amber-50 text-amber-800 border-amber-300",
                    },
                    {
                      id: "Rejected",
                      label: "Reject Submission",
                      cls: "bg-rose-50 text-rose-800 border-rose-300",
                    },
                  ].map((btn) => (
                    <button
                      key={btn.id}
                      type="button"
                      onClick={() =>
                        setReviewStatus(
                          btn.id as "Approved" | "Rejected" | "Resubmission Requested",
                        )
                      }
                      className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-all ${
                        reviewStatus === btn.id
                          ? `${btn.cls} ring-2 ring-slate-900`
                          : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                      }`}
                    >
                      {btn.label}
                    </button>
                  ))}
                </div>

                <Textarea
                  placeholder="Optional review notes or student guidance (sent with notification)..."
                  value={reviewNotes}
                  onChange={(e) => setReviewNotes(e.target.value)}
                  className="text-xs min-h-[70px] border-slate-200"
                />

                <div className="flex items-center justify-end gap-2 pt-1">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setInspectingSub(null)}
                    className="text-xs"
                  >
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    onClick={handleSaveReview}
                    disabled={submittingReview}
                    className="bg-[#8FD9FB] hover:bg-[#70CCF7] text-[#0B192C] border border-[#6BC8F5]/70 text-xs px-4"
                  >
                    {submittingReview ? "Recording Decision..." : "Save Faculty Decision"}
                  </Button>
                </div>
              </div>
            </div>
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}
