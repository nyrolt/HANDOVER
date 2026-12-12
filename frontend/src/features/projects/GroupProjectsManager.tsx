import React, { useState, useEffect, useCallback } from "react";
import {
  Layers,
  Plus,
  Edit2,
  Trash2,
  UserPlus,
  Clock,
  Search,
  Check,
  X,
  Crown,
  Eye,
  ShieldCheck,
  AlertCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { academicApi, notifyDataChanged, subscribeData } from "@/services/academicApi";
import { useAuth } from "@/services/auth";
import type { SpreadsheetRow } from "@/services/teacher";
import { SubmissionsBulkVerificationModal } from "@/features/submissions/SubmissionsBulkVerificationModal";
import type { GroupRequest, ProjectGroup, Section } from "@/types";

export function GroupProjectsManager() {
  const { user } = useAuth();
  const [sections, setSections] = useState<Section[]>([]);
  const [selectedSectionId, setSelectedSectionId] = useState<string>("");
  const [groups, setGroups] = useState<ProjectGroup[]>([]);
  const [requests, setRequests] = useState<GroupRequest[]>([]);
  const [sectionStudents, setSectionStudents] = useState<SpreadsheetRow[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Modals
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [newProjectTitle, setNewProjectTitle] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newGuide, setNewGuide] = useState(user?.name || "Faculty Advisor");
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([]);

  // Edit group modal
  const [editingGroup, setEditingGroup] = useState<ProjectGroup | null>(null);
  const [editGroupName, setEditGroupName] = useState("");
  const [editProjectTitle, setEditProjectTitle] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editGuide, setEditGuide] = useState("");
  const [editMarks, setEditMarks] = useState<string>("0");
  const [editStatus, setEditStatus] = useState<ProjectGroup["status"]>("In Progress");

  // Add member modal
  const [addMemberGroupId, setAddMemberGroupId] = useState<string | null>(null);
  const [studentToAddId, setStudentToAddId] = useState<string>("");

  // Delete group confirm modal
  const [deletingGroup, setDeletingGroup] = useState<ProjectGroup | null>(null);

  // Verification & Deliverables Forensics Modal
  const [selectedProjectForVerification, setSelectedProjectForVerification] =
    useState<ProjectGroup | null>(null);
  const [verificationMode, setVerificationMode] = useState<"view" | "scan">("view");

  const loadSections = useCallback(async () => {
    const res = await academicApi.getSections();
    if (res.success && res.data) {
      setSections(res.data);
      setSelectedSectionId((prev) => prev || res.data?.[0]?.id || "");
    }
  }, []);

  const loadSectionGroups = useCallback(async () => {
    if (!selectedSectionId) {
      setGroups([]);
      setRequests([]);
      setSectionStudents([]);
      return;
    }
    const [grpRes, reqRes, studRes] = await Promise.all([
      academicApi.getTeacherProjectGroups(selectedSectionId),
      academicApi.getTeacherGroupRequests(selectedSectionId),
      academicApi.getSectionStudents(selectedSectionId),
    ]);
    if (grpRes.success && grpRes.data) setGroups(grpRes.data);
    if (reqRes.success && reqRes.data) setRequests(reqRes.data);
    if (studRes.success && studRes.data) setSectionStudents(studRes.data);
  }, [selectedSectionId]);

  useEffect(() => {
    void loadSections();
  }, [loadSections]);

  useEffect(() => {
    void loadSectionGroups();
    return subscribeData(() => {
      void loadSections();
      void loadSectionGroups();
    });
  }, [loadSections, loadSectionGroups]);

  const unassignedStudents = sectionStudents.filter((s) => s.projectGroupName === "Unassigned");
  const pendingRequests = requests.filter((r) => r.status === "Pending");

  // Handle create new group
  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim() || !newProjectTitle.trim() || !selectedSectionId) return;
    setErrorMsg(null);

    const res = await academicApi.createProjectGroup({
      groupName: newGroupName.trim(),
      projectTitle: newProjectTitle.trim(),
      sectionId: selectedSectionId,
      ...(newDescription.trim() ? { projectDescription: newDescription.trim() } : {}),
      ...(newGuide.trim() ? { guideName: newGuide.trim() } : {}),
      ...(selectedStudentIds.length > 0 ? { memberStudentIds: selectedStudentIds } : {}),
    });

    if (!res.success) {
      setErrorMsg(res.error || "Failed to create project group.");
      return;
    }

    setCreateModalOpen(false);
    setNewGroupName("");
    setNewProjectTitle("");
    setNewDescription("");
    setSelectedStudentIds([]);
    notifyDataChanged();
    await loadSectionGroups();
  };

  // Handle edit group save
  const handleSaveEditGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingGroup) return;

    const parsedMarks = Number(editMarks);
    if (
      editMarks.trim() === "" ||
      Number.isNaN(parsedMarks) ||
      parsedMarks < 0 ||
      parsedMarks > 20
    ) {
      setErrorMsg("Project score must be between 0 and 20.");
      return;
    }

    setErrorMsg(null);
    const res = await academicApi.updateProjectGroup(editingGroup.id, {
      groupName: editGroupName.trim(),
      projectTitle: editProjectTitle.trim(),
      projectDescription: editDescription.trim(),
      guideName: editGuide.trim(),
      projectMarks: parsedMarks,
      status: editStatus,
    });

    if (!res.success) {
      setErrorMsg(res.error || "Failed to update project group.");
      return;
    }

    setEditingGroup(null);
    notifyDataChanged();
    await loadSectionGroups();
  };

  // Handle delete group (confirmed via modal)
  const handleConfirmDeleteGroup = async () => {
    if (!deletingGroup) return;
    setErrorMsg(null);
    const res = await academicApi.deleteProjectGroup(deletingGroup.id);
    if (!res.success) {
      setErrorMsg(res.error || "Failed to delete project group.");
      setDeletingGroup(null);
      return;
    }
    setDeletingGroup(null);
    notifyDataChanged();
    await loadSectionGroups();
  };

  // Handle remove member from group
  const handleRemoveMember = async (groupId: string, studentId: string) => {
    setErrorMsg(null);
    const res = await academicApi.removeProjectGroupMember(groupId, studentId);
    if (!res.success) {
      setErrorMsg(res.error || "Failed to remove group member.");
      return;
    }
    notifyDataChanged();
    await loadSectionGroups();
  };

  // Handle add member to group
  const handleAddMemberToGroup = async () => {
    if (!addMemberGroupId || !studentToAddId) return;
    setErrorMsg(null);
    const res = await academicApi.addProjectGroupMember(addMemberGroupId, studentToAddId);
    if (!res.success) {
      setErrorMsg(res.error || "Failed to add member to group.");
      return;
    }
    setAddMemberGroupId(null);
    setStudentToAddId("");
    notifyDataChanged();
    await loadSectionGroups();
  };

  // Handle update status
  const handleStatusChange = async (groupId: string, status: ProjectGroup["status"]) => {
    setErrorMsg(null);
    const res = await academicApi.updateProjectGroupStatus(groupId, status);
    if (!res.success) {
      setErrorMsg(res.error || "Failed to update group status.");
      return;
    }
    notifyDataChanged();
    await loadSectionGroups();
  };

  // Handle review proposal
  const handleReviewProposal = async (requestId: string, status: "Approved" | "Rejected") => {
    setErrorMsg(null);
    const res = await academicApi.reviewGroupProposal(
      requestId,
      status,
      `Reviewed by ${user?.name || "Faculty Advisor"}`,
    );
    if (!res.success) {
      setErrorMsg(res.error || "Failed to review group proposal.");
      return;
    }
    notifyDataChanged();
    await loadSectionGroups();
  };

  const filteredGroups = groups.filter((g) => {
    const q = searchQuery.toLowerCase();
    return (
      g.groupName.toLowerCase().includes(q) ||
      g.projectTitle.toLowerCase().includes(q) ||
      g.members.some((m) => m.studentName.toLowerCase().includes(q) || m.rollNumber.includes(q))
    );
  });

  return (
    <div className="space-y-6">
      {/* Top Header Card */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Layers className="w-5 h-5 text-slate-700" />
            <h2 className="text-base font-semibold text-slate-900">
              Project Groups & Proposals Management
            </h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Organize student teams, allocate guides, review incoming proposals, and assign milestone
            scores.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedSectionId}
            onChange={(e) => setSelectedSectionId(e.target.value)}
            className="h-8 px-2.5 text-xs font-semibold bg-slate-50 border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-slate-400"
          >
            {sections.map((s) => (
              <option key={s.id} value={s.id}>
                {s.sectionName}
              </option>
            ))}
          </select>

          <Button
            size="sm"
            onClick={() => setCreateModalOpen(true)}
            className="bg-slate-900 hover:bg-slate-800 text-white text-xs h-8 rounded-md px-3 font-medium gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Create Project Group</span>
          </Button>
        </div>
      </div>

      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 rounded-lg p-3 text-xs text-rose-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Pending Student Proposals Banner / Queue */}
      {pendingRequests.length > 0 && (
        <div className="bg-amber-50/40 border border-amber-200 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-amber-700" />
              <h3 className="text-xs font-semibold text-amber-900">
                Pending Student Group Proposals ({pendingRequests.length})
              </h3>
            </div>
            <span className="text-[10px] font-mono font-medium text-amber-800 bg-white px-2 py-0.5 rounded border border-amber-200">
              Awaiting Review
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {pendingRequests.map((req) => (
              <div
                key={req.id}
                className="bg-white border border-amber-200 rounded-lg p-4 space-y-3"
              >
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    {req.proposedGroupName}
                  </div>
                  <div className="text-xs text-slate-600 mt-0.5">{req.proposedProjectTitle}</div>
                </div>

                <div className="space-y-1">
                  <div className="text-[11px] font-medium text-slate-400">Proposed Members:</div>
                  <div className="flex flex-wrap gap-1.5">
                    {req.proposedMembers.map((m, i) => (
                      <span
                        key={i}
                        className="px-2 py-0.5 rounded text-[10px] font-mono bg-slate-100 text-slate-700 border border-slate-200"
                      >
                        {m}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleReviewProposal(req.id, "Rejected")}
                    className="h-8 text-xs border-slate-200 text-slate-600 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 rounded-md font-medium"
                  >
                    Reject
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => handleReviewProposal(req.id, "Approved")}
                    className="h-8 text-xs bg-slate-900 hover:bg-slate-800 text-white rounded-md font-medium gap-1 px-3"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Approve Group
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Group Search & Count Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-slate-700">Approved Project Groups</span>
          <span className="px-2 py-0.5 rounded text-xs font-mono font-medium bg-slate-100 text-slate-600 border border-slate-200">
            {groups.length}
          </span>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search teams, topics, members..."
            className="pl-8 text-xs h-8 border-slate-200 rounded-md"
          />
        </div>
      </div>

      {/* Project Group Cards Grid */}
      {filteredGroups.length === 0 ? (
        <div className="bg-white border border-slate-200/90 rounded-2xl p-8 sm:p-12 text-center shadow-xs">
          <div className="w-14 h-14 rounded-2xl bg-indigo-50/80 border border-indigo-100/60 flex items-center justify-center mx-auto mb-4 text-indigo-600">
            <Layers className="w-7 h-7" />
          </div>
          <h3 className="font-serif text-2xl font-normal text-slate-900 tracking-tight">
            No Project Groups Formed
          </h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto mt-2 leading-relaxed">
            Collaborative team milestones, supervisor allocations, and capstone scores have not yet
            been assigned in this section.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-2.5 mt-6">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setCreateModalOpen(true)}
              className="text-xs font-medium border-slate-200 text-slate-700 hover:bg-slate-50 rounded-lg h-9 px-4 gap-2 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-slate-500" />
              <span>Create Project Group</span>
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filteredGroups.map((group) => (
            <div
              key={group.id}
              className="bg-white border border-slate-200/90 rounded-xl p-5 space-y-4 hover:shadow-xs transition-shadow"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900">{group.groupName}</span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-mono border ${
                        group.status === "Completed"
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : "bg-blue-50 text-blue-700 border-blue-200"
                      }`}
                    >
                      {group.status}
                    </span>
                  </div>
                  <div className="text-xs font-medium text-slate-700 mt-1">
                    {group.projectTitle}
                  </div>
                </div>

                <div className="text-right shrink-0 bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-lg">
                  <div className="text-[10px] font-medium text-slate-400 uppercase font-mono">
                    Score
                  </div>
                  <div className="text-base font-semibold text-slate-900 font-mono tabular-nums">
                    {group.projectMarks}
                    <span className="text-xs font-normal text-slate-400 font-sans">
                      {" "}
                      / {group.maxProjectMarks || 20}
                    </span>
                  </div>
                </div>
              </div>

              {group.projectDescription && (
                <p className="text-xs text-slate-600 leading-relaxed bg-slate-50/80 p-3 rounded-lg border border-slate-100">
                  {group.projectDescription}
                </p>
              )}

              <div className="flex items-center justify-between text-xs text-slate-500 pt-1">
                <div>
                  Guide: <strong className="text-slate-800">{group.guide}</strong>
                </div>
                <div>
                  Authorized: <span className="text-slate-700">{group.approvedBy}</span>
                </div>
              </div>

              {/* Team Roster List */}
              <div className="space-y-2 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium text-slate-500 font-mono">
                    Members ({group.members.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setAddMemberGroupId(group.id);
                      setStudentToAddId("");
                    }}
                    className="text-slate-700 hover:text-slate-900 font-medium flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    <UserPlus className="w-3 h-3" />
                    <span>Add Member</span>
                  </button>
                </div>

                <div className="space-y-1.5">
                  {group.members.map((m) => (
                    <div
                      key={m.studentId}
                      className="px-2.5 py-1.5 rounded bg-slate-50/70 border border-slate-200 flex items-center justify-between text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[10px] font-medium px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-700">
                          Roll {m.rollNumber}
                        </span>
                        <span className="font-medium text-slate-800">{m.studentName}</span>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-mono text-slate-400">{m.role}</span>
                        {m.role === "Leader" ? (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-[10px] font-medium text-amber-700">
                            <Crown className="w-2.5 h-2.5" />
                            Lead
                          </span>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => void handleRemoveMember(group.id, m.studentId)}
                          className="text-slate-400 hover:text-rose-600 p-0.5 rounded transition-colors cursor-pointer"
                          title="Remove member"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Deliverables Stats Summary (only shown when deliverables exist) */}
              {(() => {
                const deliverables = group.deliverables || [];
                const deliverablesCount = deliverables.length;
                if (deliverablesCount === 0) return null;
                const pendingScanCount = deliverables.filter(
                  (d) =>
                    d.verificationStatus === "unverified" || d.verificationStatus === "pending",
                ).length;
                const verifiedCount = deliverables.filter(
                  (d) => d.verificationStatus === "verified",
                ).length;
                const needsReviewCount = deliverables.filter(
                  (d) =>
                    d.verificationStatus === "flagged" || d.verificationStatus === "needs_review",
                ).length;

                return (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-3 bg-slate-50 border border-slate-200/80 rounded-lg text-xs font-mono">
                    <div>
                      <span className="text-[10px] text-slate-500 uppercase tracking-wider block font-sans">
                        Deliverables
                      </span>
                      <span className="font-semibold text-slate-900 text-sm">
                        {deliverablesCount}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-amber-700 uppercase tracking-wider block font-sans">
                        Pending Scan
                      </span>
                      <span className="font-semibold text-amber-700 text-sm">
                        {pendingScanCount}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-emerald-700 uppercase tracking-wider block font-sans">
                        Verified Files
                      </span>
                      <span className="font-semibold text-emerald-700 text-sm">
                        {verifiedCount}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] text-rose-700 uppercase tracking-wider block font-sans">
                        Needs Review
                      </span>
                      <span className="font-semibold text-rose-700 text-sm">
                        {needsReviewCount}
                      </span>
                    </div>
                  </div>
                );
              })()}

              {/* Action Bar */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-100">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setSelectedProjectForVerification(group);
                      setVerificationMode("view");
                    }}
                    className="h-8 text-xs border-slate-200 text-slate-700 hover:bg-slate-50 font-medium rounded-md cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5 mr-1.5 text-slate-500" />
                    <span>View Deliverables</span>
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      setSelectedProjectForVerification(group);
                      setVerificationMode("scan");
                    }}
                    className="h-8 text-xs bg-indigo-600 hover:bg-indigo-700 text-white font-medium rounded-md cursor-pointer shadow-2xs"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 mr-1.5 text-indigo-100" />
                    <span>Scan Project Files</span>
                  </Button>
                </div>

                <div className="flex items-center gap-2 self-end sm:self-auto">
                  <select
                    value={group.status}
                    onChange={(e) =>
                      void handleStatusChange(group.id, e.target.value as ProjectGroup["status"])
                    }
                    className="h-8 px-2.5 text-xs font-medium bg-white border border-slate-200 rounded-md text-slate-800"
                    aria-label="Project milestone status"
                  >
                    <option value="In Progress">In Progress</option>
                    <option value="Pending Review">Pending Review</option>
                    <option value="Completed">Completed</option>
                  </select>

                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setDeletingGroup(group)}
                    className="h-8 text-xs text-slate-400 hover:text-rose-600 hover:bg-rose-50 px-2 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5 mr-1" />
                    <span>Delete</span>
                  </Button>

                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setErrorMsg(null);
                      setEditingGroup(group);
                      setEditGroupName(group.groupName);
                      setEditProjectTitle(group.projectTitle);
                      setEditDescription(group.projectDescription || "");
                      setEditGuide(group.guide);
                      setEditMarks(String(group.projectMarks ?? 0));
                      setEditStatus(group.status);
                    }}
                    className="h-8 text-xs border-slate-200 text-slate-700 hover:bg-slate-50 font-medium rounded-md cursor-pointer"
                  >
                    <Edit2 className="w-3.5 h-3.5 mr-1.5 text-slate-500" />
                    <span>Edit Details & Score</span>
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Modal: Create Group */}
      {createModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg p-6 max-w-lg w-full shadow-xl space-y-4 animate-in fade-in">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Create New Project Group</h3>
              <button
                onClick={() => setCreateModalOpen(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateGroup} className="space-y-3.5">
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700">Team / Group Name</label>
                <Input
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  placeholder="e.g. Team ByteForge"
                  className="h-8 text-xs border-slate-200 rounded-md"
                  required
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700">Project Title / Topic</label>
                <Input
                  value={newProjectTitle}
                  onChange={(e) => setNewProjectTitle(e.target.value)}
                  placeholder="e.g. Distributed Database Engine"
                  className="h-8 text-xs border-slate-200 rounded-md"
                  required
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700">Project Description</label>
                <Textarea
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder="Technical scope, objectives, and deliverables..."
                  className="text-xs border-slate-200 rounded-md resize-none h-20"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700">Faculty Guide</label>
                <Input
                  value={newGuide}
                  onChange={(e) => setNewGuide(e.target.value)}
                  className="h-8 text-xs border-slate-200 rounded-md"
                  required
                />
              </div>

              {/* Assign unassigned students */}
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700">
                  Assign Students from Section ({unassignedStudents.length} available)
                </label>
                <div className="max-h-36 overflow-y-auto border border-slate-200 rounded-md p-1.5 space-y-1">
                  {unassignedStudents.length === 0 ? (
                    <div className="text-xs text-slate-400 p-2 text-center">
                      No unassigned students in this section.
                    </div>
                  ) : (
                    unassignedStudents.map((s) => {
                      const isSelected = selectedStudentIds.includes(s.studentId);
                      return (
                        <button
                          type="button"
                          key={s.studentId}
                          onClick={() => {
                            if (isSelected) {
                              setSelectedStudentIds(
                                selectedStudentIds.filter((id) => id !== s.studentId),
                              );
                            } else {
                              setSelectedStudentIds([...selectedStudentIds, s.studentId]);
                            }
                          }}
                          className={`w-full flex items-center justify-between p-1.5 rounded text-xs ${
                            isSelected
                              ? "bg-slate-100 text-slate-900 font-medium"
                              : "hover:bg-slate-50 text-slate-700"
                          }`}
                        >
                          <span className="font-mono">
                            {s.rollNumber} - {s.name}
                          </span>
                          {isSelected && <Check className="w-3.5 h-3.5 text-slate-900" />}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setCreateModalOpen(false)}
                  className="h-8 text-xs rounded-md border-slate-200 text-slate-700"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  className="bg-slate-900 hover:bg-slate-800 text-white text-xs h-8 rounded-md font-medium px-4"
                >
                  Save Group
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Edit Group */}
      {editingGroup && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg p-6 max-w-lg w-full shadow-xl space-y-4 animate-in fade-in">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                Edit Project: {editingGroup.groupName}
              </h3>
              <button
                onClick={() => setEditingGroup(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveEditGroup} className="space-y-3.5">
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700">Group Name</label>
                <Input
                  value={editGroupName}
                  onChange={(e) => setEditGroupName(e.target.value)}
                  className="h-8 text-xs border-slate-200 rounded-md"
                  required
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700">Project Title</label>
                <Input
                  value={editProjectTitle}
                  onChange={(e) => setEditProjectTitle(e.target.value)}
                  className="h-8 text-xs border-slate-200 rounded-md"
                  required
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700">Project Description</label>
                <Textarea
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  className="text-xs border-slate-200 rounded-md resize-none h-20"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700">Faculty Guide</label>
                <Input
                  value={editGuide}
                  onChange={(e) => setEditGuide(e.target.value)}
                  className="h-8 text-xs border-slate-200 rounded-md"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700">Project Score (/20)</label>
                  <Input
                    type="number"
                    min={0}
                    max={20}
                    value={editMarks}
                    onChange={(e) => setEditMarks(e.target.value)}
                    className="h-8 text-xs border-slate-200 rounded-md font-mono"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700">Milestone Status</label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as ProjectGroup["status"])}
                    className="w-full h-8 px-2.5 text-xs font-medium bg-white border border-slate-200 rounded-md text-slate-800"
                  >
                    <option value="In Progress">In Progress</option>
                    <option value="Completed">Completed</option>
                    <option value="Pending Review">Pending Review</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setEditingGroup(null)}
                  className="h-8 text-xs rounded-md border-slate-200 text-slate-700"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  className="bg-slate-900 hover:bg-slate-800 text-white text-xs h-8 rounded-md font-medium px-4"
                >
                  Update Group
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Add Member */}
      {addMemberGroupId && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg p-5 max-w-sm w-full shadow-xl space-y-4 animate-in fade-in">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Add Student to Group</h3>
              <button
                onClick={() => setAddMemberGroupId(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                ✕
              </button>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-medium text-slate-600">
                Select Unassigned Student
              </label>
              <select
                value={studentToAddId}
                onChange={(e) => setStudentToAddId(e.target.value)}
                className="w-full h-8 px-2.5 text-xs bg-white border border-slate-200 rounded-md text-slate-800"
              >
                <option value="">-- Choose student --</option>
                {unassignedStudents.map((s) => (
                  <option key={s.studentId} value={s.studentId}>
                    {s.rollNumber} - {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setAddMemberGroupId(null)}
                className="h-8 text-xs rounded-md border-slate-200 text-slate-700"
              >
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={() => void handleAddMemberToGroup()}
                disabled={!studentToAddId}
                className="bg-slate-900 hover:bg-slate-800 text-white text-xs h-8 rounded-md font-medium px-3"
              >
                Add Member
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Delete Group Confirmation */}
      {deletingGroup && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg p-5 max-w-sm w-full shadow-xl space-y-3 animate-in fade-in">
            <div className="w-9 h-9 rounded-md bg-rose-50 text-rose-600 flex items-center justify-center">
              <Trash2 className="w-4 h-4" />
            </div>
            <h3 className="text-sm font-semibold text-slate-900">
              Delete project group &quot;{deletingGroup.groupName}&quot;?
            </h3>
            <p className="text-xs text-slate-500 leading-relaxed">
              This will soft-delete the project group and unlink all {deletingGroup.members.length}{" "}
              member(s) so they can join or propose a different team.
            </p>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setDeletingGroup(null)}
                className="h-8 text-xs rounded-md border-slate-200 text-slate-700"
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => void handleConfirmDeleteGroup()}
                className="bg-rose-600 hover:bg-rose-700 text-white text-xs h-8 rounded-md font-medium"
              >
                Delete Group
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Group Project Deliverables & Forensics Modal */}
      {selectedProjectForVerification && (
        <SubmissionsBulkVerificationModal
          projectGroup={selectedProjectForVerification}
          isOpen={Boolean(selectedProjectForVerification)}
          initialMode={verificationMode}
          onClose={() => setSelectedProjectForVerification(null)}
        />
      )}
    </div>
  );
}
