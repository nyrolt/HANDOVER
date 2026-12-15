import React, { useState, useEffect, useCallback } from "react";
import {
  BookOpen,
  Plus,
  Calendar,
  Edit2,
  Trash2,
  ShieldCheck,
  Eye,
  AlertCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { academicApi, notifyDataChanged, subscribeData } from "@/services/academicApi";
import { submissionsApi, type SubmissionDetailsResponse } from "@/services/submissionsApi";
import { SubmissionsBulkVerificationModal } from "@/features/submissions/SubmissionsBulkVerificationModal";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { toast } from "@/components/common/ToastProvider";
import type { Assignment, Section } from "@/types";

export function AssignmentManager() {
  const [sections, setSections] = useState<Section[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [studentCounts, setStudentCounts] = useState<Record<string, number>>({});
  const [submissions, setSubmissions] = useState<SubmissionDetailsResponse[]>([]);
  const [selectedSectionId, setSelectedSectionId] = useState<string>("all");
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Create Assignment Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newSubject, setNewSubject] = useState("");
  const [newSectionId, setNewSectionId] = useState("");
  const [newDeadline, setNewDeadline] = useState("2026-11-30");
  const [newDescription, setNewDescription] = useState("");

  // Edit Assignment Modal
  const [editingAssignment, setEditingAssignment] = useState<Assignment | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editSubject, setEditSubject] = useState("");
  const [editSectionId, setEditSectionId] = useState("");
  const [editDeadline, setEditDeadline] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editStatus, setEditStatus] = useState<Assignment["status"]>("Active");

  const [selectedSubmissionsAssignment, setSelectedSubmissionsAssignment] =
    useState<Assignment | null>(null);
  const [verificationMode, setVerificationMode] = useState<"view" | "scan">("view");
  const [deletingAssignmentId, setDeletingAssignmentId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const loadData = useCallback(async () => {
    const [secRes, asgRes, subRes, statsRes] = await Promise.all([
      academicApi.getSections(),
      academicApi.getTeacherAssignments(selectedSectionId),
      submissionsApi.getSubmissions(
        selectedSectionId !== "all" ? { sectionId: selectedSectionId } : undefined,
      ),
      academicApi.getTeacherDashboardStats(),
    ]);

    if (secRes.success && secRes.data) {
      setSections(secRes.data);
      setNewSectionId((prev) => prev || secRes.data?.[0]?.id || "");
      const aggregatedCounts = statsRes.success ? statsRes.data?.sectionStudentCounts : undefined;
      if (aggregatedCounts) {
        const mapped: Record<string, number> = {};
        for (const s of secRes.data) {
          mapped[s.id] = aggregatedCounts[s.id] ?? 0;
        }
        setStudentCounts(mapped);
      } else {
        setStudentCounts({});
      }
    }
    if (asgRes.success && asgRes.data) {
      setAssignments(asgRes.data);
      setErrorMsg(null);
    } else if (asgRes.error) {
      setErrorMsg(asgRes.error);
    }
    if (subRes.success && subRes.data) {
      setSubmissions(subRes.data);
    }
    setLoading(false);
  }, [selectedSectionId]);

  useEffect(() => {
    void loadData();
    return subscribeData(() => {
      void loadData();
    });
  }, [loadData]);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newSubject.trim() || !newSectionId) return;

    const res = await academicApi.createAssignment({
      title: newTitle.trim(),
      subject: newSubject.trim(),
      description: newDescription.trim(),
      sectionId: newSectionId,
      deadline: newDeadline,
    });

    if (!res.success) {
      setErrorMsg(res.error || "Failed to create assignment.");
      return;
    }

    setCreateOpen(false);
    setNewTitle("");
    setNewSubject("");
    setNewDescription("");
    notifyDataChanged();
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAssignment) return;

    const res = await academicApi.updateAssignment(editingAssignment.id, {
      title: editTitle.trim(),
      subject: editSubject.trim(),
      sectionId: editSectionId,
      deadline: editDeadline,
      description: editDescription.trim(),
      status: editStatus,
    });

    if (!res.success) {
      setErrorMsg(res.error || "Failed to update assignment.");
      return;
    }

    setEditingAssignment(null);
    notifyDataChanged();
  };

  const handleDelete = (id: string) => {
    setDeletingAssignmentId(id);
  };

  const handleConfirmDelete = async () => {
    if (!deletingAssignmentId) return;
    setIsDeleting(true);
    try {
      const res = await academicApi.deleteAssignment(deletingAssignmentId);
      if (!res.success) {
        setErrorMsg(res.error || "Failed to delete assignment.");
        toast.error("Delete failed", res.error || "Failed to delete assignment.");
        return;
      }
      toast.success("Assignment deleted");
      notifyDataChanged();
    } finally {
      setIsDeleting(false);
      setDeletingAssignmentId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-slate-700" />
            <h2 className="text-base font-semibold text-slate-900">Assignment Management</h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Publish academic coursework, set firm submission deadlines, and monitor completion per
            section.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Section filter */}
          <select
            value={selectedSectionId}
            onChange={(e) => setSelectedSectionId(e.target.value)}
            className="h-8 px-2.5 text-xs font-semibold bg-slate-50 border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-slate-400"
          >
            <option value="all">All Sections</option>
            {sections.map((s) => (
              <option key={s.id} value={s.id}>
                {s.sectionName}
              </option>
            ))}
          </select>

          <Button
            size="sm"
            onClick={() => setCreateOpen(true)}
            className="bg-[#8FD9FB] hover:bg-[#70CCF7] text-[#0B192C] border border-[#6BC8F5]/70 text-xs gap-1.5 h-8 rounded-md font-medium px-3"
          >
            <Plus className="w-3.5 h-3.5" />
            Create Assignment
          </Button>
        </div>
      </div>

      {/* Quick Summary Chips */}
      <div className="flex flex-wrap items-center gap-2.5 text-xs font-mono">
        <span className="px-3 py-1 bg-white border border-neutral-200/80 rounded-full font-semibold text-neutral-900 shadow-2xs">
          All: {assignments.length}
        </span>
        <span className="px-3 py-1 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-full font-semibold">
          Active: {assignments.filter((a) => a.status === "Active").length}
        </span>
        <span className="px-3 py-1 bg-neutral-100 border border-neutral-200 text-neutral-600 rounded-full font-semibold">
          Closed: {assignments.filter((a) => a.status === "Closed").length}
        </span>
      </div>

      {/* Error Banner (always visible regardless of list length) */}
      {errorMsg && (
        <div
          role="alert"
          className="bg-rose-50 border border-rose-200 rounded-lg p-3 text-xs text-rose-700 flex items-center gap-2 text-left"
        >
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Assignments List */}
      <div className="space-y-4">
        {loading && assignments.length === 0 ? (
          <div className="bg-white border border-neutral-200/80 rounded-2xl p-10 text-center text-xs text-neutral-500">
            Loading coursework assignments...
          </div>
        ) : assignments.length === 0 ? (
          <div className="bg-white border border-neutral-200/80 rounded-2xl p-12 text-center shadow-2xs">
            <div className="max-w-md mx-auto space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto shadow-xs border border-indigo-100">
                <BookOpen className="w-6 h-6" />
              </div>
              <h3 className="text-base font-bold text-neutral-900">
                No Coursework Assignments Posted
              </h3>
              <p className="text-xs text-neutral-500 leading-relaxed">
                Publish lab exercises, milestones, and project deadlines with strict submission
                dates for your enrolled sections.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                <Button
                  size="sm"
                  onClick={() => setCreateOpen(true)}
                  className="bg-[#8FD9FB] hover:bg-[#70CCF7] text-[#0B192C] border border-[#6BC8F5]/70 text-xs rounded-full px-4 h-9 font-semibold gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Create Assignment</span>
                </Button>
              </div>
            </div>
          </div>
        ) : (
          assignments.map((assignment) => {
            const section = sections.find((s) => s.id === assignment.sectionId);
            const enrolledCount = assignment.sectionId
              ? (studentCounts[assignment.sectionId] ?? 0)
              : Object.values(studentCounts).reduce((a, b) => a + b, 0);
            const assignmentSubmissions = submissions.filter(
              (s) => (s.assignment_id || s.assignmentId) === assignment.id,
            );
            const submittedCount = assignmentSubmissions.length;
            const verifiedCount = assignmentSubmissions.filter(
              (s) => s.verificationStatus === "Verified" || s.status === "Verified",
            ).length;
            const pendingScanCount = assignmentSubmissions.filter(
              (s) =>
                s.verificationStatus === "Pending" ||
                s.verificationStatus === "Queued" ||
                s.status === "Submitted",
            ).length;

            return (
              <div
                key={assignment.id}
                className="bg-white border border-slate-200 rounded-lg p-5 space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-mono font-medium px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                        {assignment.subject}
                      </span>
                      <span className="text-[11px] text-slate-500 font-medium">
                        {section?.sectionName || "All Sections"}
                      </span>
                      <span className="font-mono text-[10px] px-2 py-0.5 rounded border border-slate-200 bg-slate-50 text-slate-700">
                        {assignment.status}
                      </span>
                    </div>

                    <h3 className="text-sm font-semibold text-slate-900 mt-2">
                      {assignment.title}
                    </h3>
                  </div>

                  {/* Deadline Box */}
                  <div className="flex items-center gap-2 px-2.5 py-1 bg-slate-50 border border-slate-200 rounded text-xs self-start shrink-0">
                    <Calendar className="w-3.5 h-3.5 text-slate-500" />
                    <div>
                      <div className="text-[10px] text-slate-600 font-mono">Due Date</div>
                      <div className="font-mono tabular-nums font-medium text-slate-800">
                        {assignment.deadline}
                      </div>
                    </div>
                  </div>
                </div>

                <p className="text-xs text-slate-600 leading-relaxed bg-slate-50 p-2.5 rounded border border-slate-100">
                  {assignment.description}
                </p>

                {/* Assignment Stats Summary */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-3 bg-slate-50 border border-slate-200/80 rounded-lg text-xs font-mono">
                  <div>
                    <span className="text-[10px] text-slate-500 uppercase tracking-wider block font-sans">
                      Total Enrolled
                    </span>
                    <span className="font-semibold text-slate-900 text-sm">{enrolledCount}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 uppercase tracking-wider block font-sans">
                      Submitted
                    </span>
                    <span className="font-semibold text-slate-900 text-sm">{submittedCount}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-emerald-700 uppercase tracking-wider block font-sans">
                      Verified
                    </span>
                    <span className="font-semibold text-emerald-700 text-sm">{verifiedCount}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-amber-700 uppercase tracking-wider block font-sans">
                      Pending Scan
                    </span>
                    <span className="font-semibold text-amber-700 text-sm">{pendingScanCount}</span>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-600 pt-2 border-t border-slate-100">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setSelectedSubmissionsAssignment(assignment);
                        setVerificationMode("view");
                      }}
                      className="text-xs h-7 px-3 bg-white hover:bg-slate-50 border-slate-200 text-slate-700 font-medium cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5 mr-1.5 text-slate-500" />
                      View Submissions
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => {
                        setSelectedSubmissionsAssignment(assignment);
                        setVerificationMode("scan");
                      }}
                      className="text-xs h-7 px-3 bg-[#8FD9FB] hover:bg-[#70CCF7] text-[#0B192C] border border-[#6BC8F5]/70 font-medium cursor-pointer shadow-2xs"
                    >
                      <ShieldCheck className="w-3.5 h-3.5 mr-1.5 text-indigo-100" />
                      Scan Submissions
                    </Button>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="text-[11px] text-slate-600">
                      Created by {assignment.createdBy}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => {
                          setErrorMsg(null);
                          setEditingAssignment(assignment);
                          setEditTitle(assignment.title);
                          setEditSubject(assignment.subject);
                          setEditSectionId(assignment.sectionId);
                          setEditDeadline(assignment.deadline);
                          setEditDescription(assignment.description);
                          setEditStatus(assignment.status);
                        }}
                        className="p-1 text-slate-500 hover:text-slate-800 rounded flex items-center gap-1 font-medium transition-colors"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                        Edit
                      </button>

                      <button
                        onClick={() => handleDelete(assignment.id)}
                        className="p-1 text-slate-500 hover:text-rose-600 rounded flex items-center gap-1 font-medium transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Create Assignment Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-lg shadow-xl border border-slate-200 max-w-lg w-full p-6 animate-in fade-in-50 zoom-in-95">
            <h3 className="text-base font-semibold text-slate-900">Create New Course Assignment</h3>

            <form onSubmit={handleCreateSubmit} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Assignment Title
                </label>
                <Input
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g. AWS S3 Versioning & Lifecycle Experiment"
                  required
                  className="text-xs h-8 rounded-md"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Subject / Course
                  </label>
                  <Input
                    value={newSubject}
                    onChange={(e) => setNewSubject(e.target.value)}
                    placeholder="Cloud Computing Lab"
                    required
                    className="text-xs h-8 rounded-md"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Target Section
                  </label>
                  <select
                    value={newSectionId}
                    onChange={(e) => setNewSectionId(e.target.value)}
                    className="w-full text-xs h-8 bg-white border border-slate-200 rounded-md px-2 font-medium"
                  >
                    {sections.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.sectionName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Submission Deadline Date
                </label>
                <Input
                  type="date"
                  value={newDeadline}
                  onChange={(e) => setNewDeadline(e.target.value)}
                  required
                  className="text-xs h-8 rounded-md font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Instructions & Description
                </label>
                <Textarea
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder="Provide detailed submission requirements, format specifications, and deliverables..."
                  className="text-xs rounded-md"
                  rows={4}
                  required
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setCreateOpen(false)}
                  className="text-xs h-8 rounded-md border-slate-200 text-slate-700"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  className="bg-[#8FD9FB] hover:bg-[#70CCF7] text-[#0B192C] border border-[#6BC8F5]/70 text-xs h-8 rounded-md font-medium"
                >
                  Publish Assignment
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Assignment Modal */}
      {editingAssignment && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-lg shadow-xl border border-slate-200 max-w-lg w-full p-6 animate-in fade-in-50 zoom-in-95">
            <h3 className="text-base font-semibold text-slate-900">Edit Assignment</h3>

            <form onSubmit={handleEditSubmit} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Assignment Title
                </label>
                <Input
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  required
                  className="text-xs h-8 rounded-md"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Subject</label>
                  <Input
                    value={editSubject}
                    onChange={(e) => setEditSubject(e.target.value)}
                    required
                    className="text-xs h-8 rounded-md"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Section</label>
                  <select
                    value={editSectionId}
                    onChange={(e) => setEditSectionId(e.target.value)}
                    className="w-full text-xs h-8 bg-white border border-slate-200 rounded-md px-2"
                  >
                    {sections.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.sectionName}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as Assignment["status"])}
                    className="w-full text-xs h-8 bg-white border border-slate-200 rounded-md px-2"
                  >
                    <option value="Active">Active</option>
                    <option value="Closed">Closed</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Deadline Date
                </label>
                <Input
                  type="date"
                  value={editDeadline}
                  onChange={(e) => setEditDeadline(e.target.value)}
                  required
                  className="text-xs h-8 rounded-md font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Description</label>
                <Textarea
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  className="text-xs rounded-md"
                  rows={4}
                  required
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setEditingAssignment(null)}
                  className="text-xs h-8 rounded-md border-slate-200 text-slate-700"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  className="bg-[#8FD9FB] hover:bg-[#70CCF7] text-[#0B192C] border border-[#6BC8F5]/70 text-xs h-8 rounded-md font-medium"
                >
                  Save Changes
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Submissions & Bulk Verification Modal */}
      {selectedSubmissionsAssignment && (
        <SubmissionsBulkVerificationModal
          assignment={selectedSubmissionsAssignment}
          isOpen={Boolean(selectedSubmissionsAssignment)}
          initialMode={verificationMode}
          onClose={() => setSelectedSubmissionsAssignment(null)}
        />
      )}

      <ConfirmDialog
        open={Boolean(deletingAssignmentId)}
        title="Delete assignment?"
        description="This will archive the assignment and dismiss its pending reconciliation alerts. Existing submissions are soft-archived."
        confirmLabel="Delete Assignment"
        busy={isDeleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeletingAssignmentId(null)}
      />
    </div>
  );
}
