import React, { useState } from "react";
import {
  Layers,
  Send,
  Users,
  CheckCircle2,
  Clock,
  Search,
  Check,
  Crown,
  Sparkles,
  FileText,
  Upload,
  RefreshCw,
  FileCheck2,
  ShieldCheck,
  AlertTriangle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { db } from "@/services/db";
import { PreflightScanControl } from "@/components/common/PreflightScanControl";
import type { PreflightScanResult } from "@/services/submissionsApi";
import type { Student, ProjectGroup, GroupRequest } from "@/types";

interface StudentGroupProjectProps {
  student: Student;
}

// Preset popular team names for one-click suggestion
const SUGGESTED_TEAM_NAMES = [
  "Team ByteForge",
  "Team Quantum",
  "Team CyberNova",
  "Team Nexus",
  "Team Apex",
  "Team Synthetix",
];

export function StudentGroupProject({ student }: StudentGroupProjectProps) {
  const section = db.getSectionById(student.sectionId);
  const teacherUser = section ? db.getUserById(section.teacherId) : null;
  const teacherName = teacherUser?.name || "Faculty Advisor";
  const sectionGroups = db.getProjectGroups(student.sectionId);
  const sectionStudents = db.getStudents(student.sectionId);
  const allSectionRequests = db.getGroupRequests(student.sectionId);

  // 1. Check if student belongs to an official approved group
  const approvedGroup = sectionGroups.find(
    (g) =>
      g.id === student.projectGroupId ||
      g.members.some(
        (m) =>
          m.studentId === student.id ||
          m.studentName.toLowerCase() === student.name.toLowerCase() ||
          m.rollNumber === student.rollNumber,
      ),
  );

  // 2. Check pending proposal: created by this student
  const myCreatedRequest = allSectionRequests.find(
    (r) => r.status === "Pending" && r.studentId === student.id,
  );

  // Proposal form state
  const [proposedGroupName, setProposedGroupName] = useState("");
  const [proposedProjectTitle, setProposedProjectTitle] = useState("");
  const [selectedPartnerIds, setSelectedPartnerIds] = useState<string[]>([]);
  const [customTeammateInput, setCustomTeammateInput] = useState("");
  const [customTeammates, setCustomTeammates] = useState<string[]>([]);
  const [submittedNotice, setSubmittedNotice] = useState(false);
  const [searchDirectoryQuery, setSearchDirectoryQuery] = useState("");

  // Project deliverable upload & scan state
  const [projectDeliverableFile, setProjectDeliverableFile] = useState<File | null>(null);
  const [projectDeliverableBase64, setProjectDeliverableBase64] = useState("");
  const [projectScanResult, setProjectScanResult] = useState<PreflightScanResult | null>(null);
  const [isSubmittingDeliverable, setIsSubmittingDeliverable] = useState(false);
  const [deliverableSuccessMsg, setDeliverableSuccessMsg] = useState<string | null>(null);
  const [deliverableErrorMsg, setDeliverableErrorMsg] = useState<string | null>(null);
  const [, setReloadCount] = useState(0);

  // Eligible unassigned classmates in section
  const availableClassmates = sectionStudents.filter(
    (s) => s.id !== student.id && !s.projectGroupId,
  );

  const handleSubmitDeliverable = () => {
    if (!projectDeliverableFile || !approvedGroup) return;
    setIsSubmittingDeliverable(true);
    setDeliverableErrorMsg(null);
    setDeliverableSuccessMsg(null);

    try {
      db.submitProjectDeliverable(approvedGroup.id, {
        filename: projectDeliverableFile.name,
        fileSize: projectDeliverableFile.size,
        fileMimeType: projectDeliverableFile.type || "application/octet-stream",
        submittedBy: student.name,
        fileBase64: projectDeliverableBase64,
        status: "Submitted",
        scanFingerprint: projectScanResult?.fileFingerprint,
      });

      setDeliverableSuccessMsg(
        `Successfully submitted project deliverable "${projectDeliverableFile.name}" for your group!`,
      );
      setProjectDeliverableFile(null);
      setProjectDeliverableBase64("");
      setProjectScanResult(null);
      setReloadCount((c) => c + 1);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Deliverable submission failed.";
      setDeliverableErrorMsg(msg);
    } finally {
      setIsSubmittingDeliverable(false);
    }
  };

  const handleTogglePartner = (id: string) => {
    if (selectedPartnerIds.includes(id)) {
      setSelectedPartnerIds(selectedPartnerIds.filter((p) => p !== id));
    } else {
      setSelectedPartnerIds([...selectedPartnerIds, id]);
    }
  };

  const handleSubmitProposal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!proposedGroupName.trim() || !proposedProjectTitle.trim()) return;

    // Collect all partner names
    const partnerNames = selectedPartnerIds.map((id) => {
      const partner = sectionStudents.find((s) => s.id === id);
      return partner ? `${partner.name} (${partner.rollNumber})` : id;
    });

    const allMembers = [
      `${student.name} (${student.rollNumber})`,
      ...partnerNames,
      ...customTeammates,
    ];

    db.submitGroupRequest({
      studentId: student.id,
      studentName: student.name,
      sectionId: student.sectionId,
      proposedGroupName: proposedGroupName.trim(),
      proposedProjectTitle: proposedProjectTitle.trim(),
      proposedMembers: allMembers,
    });

    setSubmittedNotice(true);
    setProposedGroupName("");
    setProposedProjectTitle("");
    setSelectedPartnerIds([]);
    setCustomTeammates([]);
  };

  const filteredDirectoryGroups = sectionGroups.filter((g) => {
    const q = searchDirectoryQuery.toLowerCase();
    return (
      g.groupName.toLowerCase().includes(q) ||
      g.projectTitle.toLowerCase().includes(q) ||
      g.members.some(
        (m) => m.studentName.toLowerCase().includes(q) || m.rollNumber.toLowerCase().includes(q),
      )
    );
  });

  return (
    <div className="space-y-6">
      {/* Top Header Card */}
      <div className="bg-white border border-slate-200/90 rounded-2xl p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-xs">
        <div>
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600">
              <Layers className="w-4 h-4" />
            </div>
            <h2 className="font-serif text-2xl font-normal text-slate-900 tracking-tight">
              Project Groups & Collaborative Teams
            </h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Official group projects, evaluation milestones, and team proposals for{" "}
            <strong>{section?.sectionName || "your section"}</strong>.
          </p>
        </div>

        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs font-mono font-medium text-slate-700">
          <span>Section: {section?.sectionName}</span>
        </div>
      </div>

      {/* Submission Success Alert */}
      {submittedNotice && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex items-center justify-between text-xs text-emerald-900 animate-in fade-in shadow-xs">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-4.5 h-4.5 text-emerald-600 shrink-0" />
            <span>
              Your group proposal has been submitted to <strong>{teacherName}</strong>. Your team
              members can now see this proposal on their portal!
            </span>
          </div>
          <button
            onClick={() => setSubmittedNotice(false)}
            className="text-emerald-700 font-bold hover:text-emerald-900 ml-4 p-1 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* STATE 1: STUDENT HAS AN OFFICIAL APPROVED GROUP */}
      {approvedGroup ? (
        <div className="bg-white border border-slate-200/90 rounded-2xl p-6 sm:p-7 space-y-6 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded text-[11px] font-mono font-medium bg-emerald-50 text-emerald-800 border border-emerald-200">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                <span>Official Approved Group</span>
              </div>
              <h3 className="font-serif text-2xl sm:text-3xl font-normal text-slate-900 tracking-tight">
                {approvedGroup.groupName}
              </h3>
              <p className="text-xs text-slate-600 font-medium">{approvedGroup.projectTitle}</p>
            </div>

            <div className="sm:text-right bg-slate-50 border border-slate-200 p-3.5 rounded-xl font-mono shrink-0 shadow-2xs">
              <div className="text-[10px] font-medium uppercase text-slate-400">
                Project Milestone Score
              </div>
              <div className="text-2xl font-bold text-slate-900 tabular-nums">
                {approvedGroup.projectMarks}
                <span className="text-xs font-normal text-slate-400 font-sans">
                  {" "}
                  / {approvedGroup.maxProjectMarks || 20}
                </span>
              </div>
            </div>
          </div>

          {approvedGroup.projectDescription && (
            <p className="text-xs text-slate-600 leading-relaxed bg-slate-50/80 p-3.5 rounded-xl border border-slate-100">
              {approvedGroup.projectDescription}
            </p>
          )}

          {/* Project Details Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 text-xs text-slate-600 p-4 bg-slate-50/80 rounded-xl border border-slate-200">
            <div>
              <span className="text-slate-400 block text-[10px] uppercase font-mono tracking-wider">
                Faculty Guide
              </span>
              <strong className="text-slate-900 font-medium mt-0.5 block">
                {approvedGroup.guide}
              </strong>
            </div>
            <div>
              <span className="text-slate-400 block text-[10px] uppercase font-mono tracking-wider">
                Authorized By
              </span>
              <strong className="text-slate-900 font-medium mt-0.5 block">
                {approvedGroup.approvedBy}
              </strong>
            </div>
            <div>
              <span className="text-slate-400 block text-[10px] uppercase font-mono tracking-wider">
                Status
              </span>
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-900 mt-0.5 font-mono">
                {approvedGroup.status}
              </span>
            </div>
          </div>

          {/* Official Team Roster */}
          <div className="space-y-3">
            <h4 className="text-xs font-semibold text-slate-700 font-mono uppercase tracking-wider">
              Team Roster ({approvedGroup.members.length} Members)
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {approvedGroup.members.map((m) => {
                const isYou =
                  m.studentId === student.id ||
                  m.studentName.toLowerCase() === student.name.toLowerCase() ||
                  m.rollNumber === student.rollNumber;
                return (
                  <div
                    key={m.studentId}
                    className="p-3.5 rounded-xl border border-slate-200 bg-white flex items-center justify-between gap-3 text-xs shadow-2xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-indigo-50 border border-indigo-100 text-indigo-700 flex items-center justify-center font-bold text-xs shrink-0 font-mono">
                        {m.studentName.charAt(0).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">
                          {m.studentName}{" "}
                          {isYou && (
                            <span className="text-indigo-600 font-medium text-[11px]">(You)</span>
                          )}
                        </div>
                        <div className="text-[10px] font-mono text-slate-400">
                          Roll {m.rollNumber}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      {m.role === "Leader" ? (
                        <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-[10px] font-medium text-amber-800">
                          <Crown className="w-2.5 h-2.5 text-amber-600" />
                          Lead
                        </span>
                      ) : (
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-slate-200 bg-slate-50 text-slate-600 shrink-0">
                          {m.role}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Project Deliverables & Academic Document Submission */}
          <div className="pt-6 border-t border-slate-100 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-semibold text-slate-900 font-sans flex items-center gap-2">
                  <FileText className="w-4 h-4 text-blue-600" />
                  Project Deliverables &amp; Document Submission
                </h4>
                <p className="text-xs text-slate-500 mt-0.5">
                  Upload project reports, synopsis, architecture diagrams, or code documentation for
                  faculty evaluation.
                </p>
              </div>
              <span className="font-mono text-[11px] px-2.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 self-start">
                Team Submissions Active
              </span>
            </div>

            {deliverableSuccessMsg && (
              <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{deliverableSuccessMsg}</span>
                </div>
                <button
                  onClick={() => setDeliverableSuccessMsg(null)}
                  className="text-emerald-700 hover:text-emerald-900 font-bold ml-2 cursor-pointer"
                >
                  ✕
                </button>
              </div>
            )}

            {deliverableErrorMsg && (
              <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{deliverableErrorMsg}</span>
              </div>
            )}

            {/* Reusable Preflight Scan & Upload Control */}
            <PreflightScanControl
              selectedFile={projectDeliverableFile}
              fileBase64={projectDeliverableBase64}
              onFileSelect={(file) => {
                setProjectDeliverableFile(file);
                const reader = new FileReader();
                reader.onload = () => setProjectDeliverableBase64(reader.result as string);
                reader.readAsDataURL(file);
              }}
              onFileRemove={() => {
                setProjectDeliverableFile(null);
                setProjectDeliverableBase64("");
                setProjectScanResult(null);
              }}
              projectId={approvedGroup.id}
              sectionId={approvedGroup.sectionId}
              allowedFormats={["pdf", "docx", "doc", "txt", "zip", "png", "jpg", "jpeg"]}
              maxSizeBytes={25 * 1024 * 1024}
              onScanResultChange={(res) => setProjectScanResult(res)}
            />

            {/* Submission CTA */}
            {projectDeliverableFile && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100">
                <span className="text-xs text-slate-500 font-mono">
                  {projectScanResult?.readyToSubmit
                    ? "✓ Document verified ready for submission"
                    : "Pre-scan recommended before submission"}
                </span>
                <Button
                  onClick={handleSubmitDeliverable}
                  disabled={isSubmittingDeliverable}
                  className="bg-blue-600 hover:bg-blue-700 text-white text-xs h-9 px-4 font-medium gap-1.5 shadow-xs"
                >
                  {isSubmittingDeliverable ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Transmitting Deliverable...</span>
                    </>
                  ) : (
                    <>
                      <Upload className="w-3.5 h-3.5" />
                      <span>Submit Deliverable for Group</span>
                    </>
                  )}
                </Button>
              </div>
            )}

            {/* Team Submission History / Deliverables List */}
            {approvedGroup.deliverables && approvedGroup.deliverables.length > 0 && (
              <div className="space-y-2 pt-2">
                <div className="text-[11px] font-mono uppercase text-slate-400 font-semibold tracking-wider">
                  Submitted Deliverables ({approvedGroup.deliverables.length})
                </div>
                <div className="space-y-2">
                  {approvedGroup.deliverables.map((del) => (
                    <div
                      key={del.id}
                      className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/80 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <FileCheck2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 truncate">
                            {del.filename}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {(del.fileSize / 1024).toFixed(1)} KB · Submitted by {del.submittedBy}{" "}
                            on {new Date(del.submittedAt).toLocaleDateString()}
                          </div>
                        </div>
                      </div>
                      <span className="font-mono text-[10px] font-medium px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                        Submitted
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      ) : myCreatedRequest ? (
        /* STATE 2: PENDING PROPOSAL */
        <div className="bg-amber-50/40 border border-amber-200 rounded-2xl p-6 sm:p-7 space-y-4 shadow-xs">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded text-[11px] font-mono font-medium bg-white text-amber-800 border border-amber-200">
              <Clock className="w-3.5 h-3.5 text-amber-700 animate-spin" />
              <span>Proposal Pending Review</span>
            </div>
            <h3 className="font-serif text-2xl font-normal text-slate-900 mt-1">
              {myCreatedRequest.proposedGroupName}
            </h3>
            <p className="text-xs text-slate-600 font-medium">
              {myCreatedRequest.proposedProjectTitle}
            </p>
          </div>

          <div className="space-y-2 pt-2">
            <span className="text-xs font-semibold text-slate-700">Proposed Teammates:</span>
            <div className="flex flex-wrap gap-2">
              {myCreatedRequest.proposedMembers.map((member, i) => (
                <span
                  key={i}
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white text-xs font-mono text-slate-700 border border-amber-200 shadow-2xs"
                >
                  <Users className="w-3 h-3 text-slate-400" />
                  <span>{member}</span>
                </span>
              ))}
            </div>
          </div>
        </div>
      ) : (
        /* STATE 3: NO GROUP YET -> PROPOSAL FORM */
        <div className="bg-white border border-slate-200/90 rounded-2xl p-6 sm:p-7 space-y-6 shadow-xs">
          <div className="space-y-1.5">
            <h3 className="font-serif text-2xl font-normal text-slate-900 tracking-tight">
              Propose a Project Group
            </h3>
            <p className="text-xs text-slate-500">
              Submit your team name, project topic, and invite available classmates from{" "}
              <strong>{section?.sectionName}</strong> for instructor approval.
            </p>
          </div>

          <form onSubmit={handleSubmitProposal} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-700">Proposed Group Name</label>
                <Input
                  value={proposedGroupName}
                  onChange={(e) => setProposedGroupName(e.target.value)}
                  placeholder="e.g. Team ByteForge"
                  className="h-8 text-xs border-slate-200 rounded-md"
                  required
                />
                {/* One-click suggestions */}
                <div className="flex flex-wrap gap-1 pt-1">
                  {SUGGESTED_TEAM_NAMES.map((name) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() => setProposedGroupName(name)}
                      className="text-[10px] px-1.5 py-0.5 rounded bg-slate-50 border border-slate-200 hover:bg-slate-100 text-slate-600 font-mono transition-colors"
                    >
                      {name}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-700">Proposed Project Title</label>
                <Input
                  value={proposedProjectTitle}
                  onChange={(e) => setProposedProjectTitle(e.target.value)}
                  placeholder="e.g. Autonomous Drone Navigation System"
                  className="h-8 text-xs border-slate-200 rounded-md"
                  required
                />
              </div>
            </div>

            {/* Select Classmates from Section */}
            <div className="space-y-2">
              <label className="text-xs font-medium text-slate-700 flex items-center justify-between">
                <span>Select Classmates from {section?.sectionName}</span>
                <span className="text-[11px] font-mono text-slate-400">
                  {availableClassmates.length} available
                </span>
              </label>

              {availableClassmates.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 max-h-48 overflow-y-auto p-1 border border-slate-200 rounded-md">
                  {availableClassmates.map((cm) => {
                    const isSelected = selectedPartnerIds.includes(cm.id);
                    return (
                      <button
                        type="button"
                        key={cm.id}
                        onClick={() => handleTogglePartner(cm.id)}
                        className={`p-2.5 rounded border text-left text-xs transition-colors flex items-center justify-between ${
                          isSelected
                            ? "bg-slate-100 border-slate-300 text-slate-900 font-medium"
                            : "bg-white border-slate-200 text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        <div className="min-w-0 pr-2">
                          <div className="truncate font-medium">{cm.name}</div>
                          <div className="text-[10px] font-mono text-slate-400">
                            Roll {cm.rollNumber}
                          </div>
                        </div>
                        <div
                          className={`w-4 h-4 rounded flex items-center justify-center shrink-0 ${
                            isSelected ? "bg-slate-900 text-white" : "border border-slate-300"
                          }`}
                        >
                          {isSelected && <Check className="w-3 h-3" />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="p-3 bg-slate-50 rounded-md text-xs text-slate-500 text-center border border-slate-200">
                  All classmates in this section are currently assigned to project groups.
                </div>
              )}
            </div>

            <Button
              type="submit"
              className="bg-slate-900 hover:bg-slate-800 text-white text-xs h-8 px-4 font-medium rounded-md gap-1.5"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Submit Proposal</span>
            </Button>
          </form>
        </div>
      )}

      {/* SECTION TEAMS MASTER DIRECTORY */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              {section?.sectionName || "Section"} Teams Directory
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Approved project teams, allocated guides, and active milestones in your section.
            </p>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <Input
              value={searchDirectoryQuery}
              onChange={(e) => setSearchDirectoryQuery(e.target.value)}
              placeholder="Search group, topic, member..."
              className="pl-8 text-xs h-8 border-slate-200 rounded-md"
            />
          </div>
        </div>

        <div className="overflow-x-auto border border-slate-200 rounded-md">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="border-b border-slate-200 text-slate-600 font-medium text-[11px] bg-slate-50">
              <tr>
                <th className="py-2.5 px-3">Group Name</th>
                <th className="py-2.5 px-4">Project Topic</th>
                <th className="py-2.5 px-3">Members</th>
                <th className="py-2.5 px-3">Faculty Guide</th>
                <th className="py-2.5 px-3 text-center">Status</th>
                <th className="py-2.5 px-3 text-right">Score</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-sans">
              {filteredDirectoryGroups.map((g) => {
                const isMyGroup =
                  g.id === approvedGroup?.id || g.members.some((m) => m.studentId === student.id);
                return (
                  <tr
                    key={g.id}
                    className={`transition-colors ${
                      isMyGroup ? "bg-slate-50/80 font-medium" : "hover:bg-slate-50/60"
                    }`}
                  >
                    <td className="py-2.5 px-3">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-slate-900">{g.groupName}</span>
                        {isMyGroup && (
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-slate-200 bg-white text-slate-700">
                            Your Team
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 px-4 text-slate-700 max-w-xs truncate">
                      {g.projectTitle}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="flex flex-wrap gap-1">
                        {g.members.map((m) => (
                          <span
                            key={m.studentId}
                            className={`px-1.5 py-0.5 rounded text-[10px] font-mono ${
                              m.studentId === student.id
                                ? "bg-slate-900 text-white"
                                : "bg-slate-100 text-slate-700 border border-slate-200"
                            }`}
                          >
                            {m.studentName}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">{g.guide}</td>
                    <td className="py-2.5 px-3 text-center">
                      <span className="font-mono text-[10px] px-2 py-0.5 rounded border border-slate-200 bg-slate-50 text-slate-700">
                        {g.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {g.projectMarks}/20
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
