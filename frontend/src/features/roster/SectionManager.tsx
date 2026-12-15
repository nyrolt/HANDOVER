import React, { useState, useEffect, useCallback } from "react";
import { FolderGit2, Plus, Edit2, Trash2, ArrowRight, School, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { academicApi, notifyDataChanged, subscribeData } from "@/services/academicApi";
import type { Assignment, ProjectGroup, Section } from "@/types";

interface SectionManagerProps {
  onOpenSpreadsheetForSection: (sectionId: string) => void;
  onOpenAddStudent: (sectionId?: string) => void;
}

export function SectionManager({
  onOpenSpreadsheetForSection,
  onOpenAddStudent,
}: SectionManagerProps) {
  const [sections, setSections] = useState<Section[]>([]);
  const [studentCounts, setStudentCounts] = useState<Record<string, number>>({});
  const [groups, setGroups] = useState<ProjectGroup[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Create section modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newSectionName, setNewSectionName] = useState("");
  const [newCourseName, setNewCourseName] = useState("Computer Science & Engineering");
  const [newAcademicYear, setNewAcademicYear] = useState("2026-2027");

  // Edit section modal
  const [editingSection, setEditingSection] = useState<Section | null>(null);
  const [editSectionName, setEditSectionName] = useState("");
  const [editCourseName, setEditCourseName] = useState("");
  const [editAcademicYear, setEditAcademicYear] = useState("");

  // Delete section confirm modal
  const [deletingSectionId, setDeletingSectionId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    const [secRes, grpRes, asgRes, statsRes] = await Promise.all([
      academicApi.getSections(),
      academicApi.getTeacherProjectGroups(),
      academicApi.getTeacherAssignments(),
      academicApi.getTeacherDashboardStats(),
    ]);

    if (secRes.success && secRes.data) {
      setSections(secRes.data);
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
      setErrorMsg(null);
    } else {
      setErrorMsg(secRes.error || "Failed to load sections.");
    }

    if (grpRes.success && grpRes.data) setGroups(grpRes.data);
    if (asgRes.success && asgRes.data) setAssignments(asgRes.data);
  }, []);

  useEffect(() => {
    void loadData();
    return subscribeData(() => {
      void loadData();
    });
  }, [loadData]);

  const totalStudentsCount = Object.values(studentCounts).reduce((a, b) => a + b, 0);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSectionName.trim()) return;

    const res = await academicApi.createSection({
      sectionName: newSectionName.trim(),
      courseName: newCourseName.trim(),
      academicYear: newAcademicYear.trim(),
    });

    if (!res.success) {
      setErrorMsg(res.error || "Failed to create section.");
      return;
    }

    setNewSectionName("");
    setCreateOpen(false);
    notifyDataChanged();
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSection || !editSectionName.trim()) return;

    const res = await academicApi.updateSection(editingSection.id, {
      sectionName: editSectionName.trim(),
      courseName: editCourseName.trim(),
      academicYear: editAcademicYear.trim(),
    });

    if (!res.success) {
      setErrorMsg(res.error || "Failed to update section.");
      return;
    }

    setEditingSection(null);
    notifyDataChanged();
  };

  const handleDeleteConfirm = async () => {
    if (!deletingSectionId) return;
    const res = await academicApi.deleteSection(deletingSectionId);
    if (!res.success) {
      setErrorMsg(res.error || "Failed to delete section.");
    }
    setDeletingSectionId(null);
    notifyDataChanged();
  };

  return (
    <div className="space-y-6">
      {/* Top Header */}
      <div className="bg-white border border-neutral-200/80 rounded-2xl p-5 sm:p-6 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-mono tracking-widest text-neutral-400 uppercase font-semibold">
              ACADEMIC ROSTER & SCOPING
            </span>
          </div>
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#8FD9FB] text-[#0B192C] border border-[#6BC8F5]/70 flex items-center justify-center">
              <School className="w-4 h-4" />
            </div>
            <h2 className="text-xl font-bold text-neutral-900 tracking-tight">
              Class & Section Management
            </h2>
          </div>
          <p className="text-xs text-neutral-500 mt-1 max-w-xl">
            Configure independent course sections with multi-tenant isolation, dedicated student
            rosters, and real-time spreadsheet marksheets.
          </p>
        </div>

        <Button
          onClick={() => setCreateOpen(true)}
          className="bg-[#8FD9FB] hover:bg-[#70CCF7] text-[#0B192C] border border-[#6BC8F5]/70 text-xs h-9 rounded-full px-4 font-semibold shadow-2xs gap-1.5 self-start sm:self-auto"
        >
          <Plus className="w-3.5 h-3.5" />
          Create New Section
        </Button>
      </div>

      {/* KPI Summary Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        <div className="bg-white border border-neutral-200/80 rounded-2xl p-4 shadow-2xs">
          <span className="text-[10px] font-mono uppercase tracking-wider text-neutral-400 font-semibold">
            ACTIVE SECTIONS
          </span>
          <div className="text-2xl font-bold text-neutral-900 font-mono mt-0.5">
            {sections.length}
          </div>
          <div className="text-[11px] text-neutral-500 mt-1">Multi-tenant scoped</div>
        </div>

        <div className="bg-white border border-neutral-200/80 rounded-2xl p-4 shadow-2xs">
          <span className="text-[10px] font-mono uppercase tracking-wider text-neutral-400 font-semibold">
            ENROLLED STUDENTS
          </span>
          <div className="text-2xl font-bold text-neutral-900 font-mono mt-0.5">
            {totalStudentsCount}
          </div>
          <div className="text-[11px] text-neutral-500 mt-1">Across all sections</div>
        </div>

        <div className="bg-white border border-neutral-200/80 rounded-2xl p-4 shadow-2xs">
          <span className="text-[10px] font-mono uppercase tracking-wider text-neutral-400 font-semibold">
            PROJECT TEAMS
          </span>
          <div className="text-2xl font-bold text-neutral-900 font-mono mt-0.5">
            {groups.length}
          </div>
          <div className="text-[11px] text-neutral-500 mt-1">Collaborative groups</div>
        </div>

        <div className="bg-white border border-neutral-200/80 rounded-2xl p-4 shadow-2xs">
          <span className="text-[10px] font-mono uppercase tracking-wider text-neutral-400 font-semibold">
            ASSIGNMENTS
          </span>
          <div className="text-2xl font-bold text-neutral-900 font-mono mt-0.5">
            {assignments.length}
          </div>
          <div className="text-[11px] text-neutral-500 mt-1">Coursework tasks</div>
        </div>
      </div>

      {/* Sections Cards Grid */}
      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-3 text-xs text-rose-700 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {sections.map((section, idx) => {
          const secStudentCount = studentCounts[section.id] ?? 0;
          const secGroups = groups.filter((g) => g.sectionId === section.id);
          const secAssignments = assignments.filter((a) => a.sectionId === section.id);

          return (
            <div
              key={section.id}
              className="bg-white border border-neutral-200/80 rounded-2xl p-5 flex flex-col justify-between space-y-4 shadow-2xs hover:shadow-xs transition-all"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-2.5">
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center font-bold text-xs shadow-2xs ${
                        idx % 3 === 0
                          ? "bg-blue-600 text-white"
                          : idx % 3 === 1
                            ? "bg-purple-600 text-white"
                            : "bg-emerald-600 text-white"
                      }`}
                    >
                      {section.sectionName.slice(0, 2).toUpperCase()}
                    </div>
                    <div>
                      <span className="text-[10px] font-mono tracking-wider text-neutral-400 uppercase font-semibold">
                        {section.courseName}
                      </span>
                      <h3 className="text-base font-bold text-neutral-900 leading-tight">
                        {section.sectionName}
                      </h3>
                    </div>
                  </div>

                  <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full bg-neutral-100 text-neutral-600 border border-neutral-200/70">
                    {section.academicYear}
                  </span>
                </div>

                {/* Section Statistics */}
                <div className="grid grid-cols-3 gap-2 py-3 border-y border-neutral-100 text-center font-mono bg-neutral-50/50 rounded-xl">
                  <div>
                    <div className="text-lg font-bold text-neutral-900 tabular-nums">
                      {secStudentCount}
                    </div>
                    <div className="text-[10px] text-neutral-500 font-sans font-medium">
                      Students
                    </div>
                  </div>
                  <div>
                    <div className="text-lg font-bold text-neutral-900 tabular-nums">
                      {secGroups.length}
                    </div>
                    <div className="text-[10px] text-neutral-500 font-sans font-medium">Teams</div>
                  </div>
                  <div>
                    <div className="text-lg font-bold text-neutral-900 tabular-nums">
                      {secAssignments.length}
                    </div>
                    <div className="text-[10px] text-neutral-500 font-sans font-medium">Tasks</div>
                  </div>
                </div>
              </div>

              {/* Actions */}
              <div className="space-y-2 pt-1">
                <Button
                  onClick={() => onOpenSpreadsheetForSection(section.id)}
                  className="w-full bg-[#8FD9FB] hover:bg-[#70CCF7] text-[#0B192C] border border-[#6BC8F5]/70 font-semibold text-xs h-8.5 rounded-xl justify-between shadow-2xs"
                >
                  <span>Open Marksheet</span>
                  <ArrowRight className="w-3.5 h-3.5 text-neutral-300" />
                </Button>

                <div className="flex items-center justify-between pt-1 text-xs">
                  <button
                    onClick={() => onOpenAddStudent(section.id)}
                    className="text-neutral-600 hover:text-neutral-900 font-medium flex items-center gap-1 transition-colors"
                  >
                    <Plus className="w-3 h-3" /> Add Student
                  </button>

                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => {
                        setErrorMsg(null);
                        setEditingSection(section);
                        setEditSectionName(section.sectionName);
                        setEditCourseName(section.courseName);
                        setEditAcademicYear(section.academicYear);
                      }}
                      className="p-1 text-neutral-400 hover:text-neutral-700 rounded transition-colors"
                      title="Edit section"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    {sections.length > 1 && (
                      <button
                        onClick={() => setDeletingSectionId(section.id)}
                        className="p-1 text-neutral-400 hover:text-rose-600 rounded transition-colors"
                        title="Delete section"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
        })}

        {/* Quick Recommended Section Card */}
        {sections.length < 3 && (
          <div className="bg-gradient-to-br from-neutral-50 to-neutral-100/60 border border-dashed border-neutral-300 rounded-2xl p-5 flex flex-col justify-between space-y-3">
            <div className="space-y-2">
              <span className="text-[10px] font-mono tracking-widest text-neutral-400 uppercase font-semibold">
                TEMPLATE PRESETS
              </span>
              <h4 className="text-sm font-bold text-neutral-900">Add Parallel Section</h4>
              <p className="text-xs text-neutral-500 leading-relaxed">
                Add Section B with independent roster and multi-tenant student boundaries.
              </p>
            </div>
            <button
              onClick={async () => {
                const res = await academicApi.createSection({
                  sectionName: "CS-401: Section B",
                  courseName: "Computer Science & Engineering",
                  academicYear: "2026-2027",
                });
                if (!res.success) {
                  setErrorMsg(res.error || "Failed to create parallel section.");
                } else {
                  notifyDataChanged();
                  await loadData();
                }
              }}
              className="w-full bg-white hover:bg-neutral-50 border border-neutral-200 text-neutral-800 text-xs font-semibold h-8.5 rounded-xl flex items-center justify-center gap-1.5 shadow-2xs transition-all"
            >
              <Plus className="w-3.5 h-3.5 text-neutral-500" />
              <span>+ Add CS-401 Section B</span>
            </button>
          </div>
        )}
      </div>

      {/* Create Section Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-lg shadow-xl border border-slate-200 max-w-md w-full p-6 animate-in fade-in-50 zoom-in-95">
            <h3 className="text-base font-semibold text-slate-900">Create New Class Section</h3>
            <p className="text-xs text-slate-500 mt-1">
              Set up a distinct section for student tracking and independent grade spreadsheets.
            </p>

            <form onSubmit={handleCreateSubmit} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Section Name (e.g. CSE - Section C, IT - Section B)
                </label>
                <Input
                  value={newSectionName}
                  onChange={(e) => setNewSectionName(e.target.value)}
                  placeholder="CSE - Section C"
                  required
                  className="text-xs h-8 rounded-md"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Department / Course Name
                </label>
                <Input
                  value={newCourseName}
                  onChange={(e) => setNewCourseName(e.target.value)}
                  placeholder="Computer Science & Engineering"
                  required
                  className="text-xs h-8 rounded-md"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Academic Year
                </label>
                <Input
                  value={newAcademicYear}
                  onChange={(e) => setNewAcademicYear(e.target.value)}
                  placeholder="2026-2027"
                  required
                  className="text-xs h-8 rounded-md font-mono"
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
                  Create Section
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Section Modal */}
      {editingSection && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-lg shadow-xl border border-slate-200 max-w-md w-full p-6 animate-in fade-in-50 zoom-in-95">
            <h3 className="text-base font-semibold text-slate-900">Edit Section Details</h3>

            <form onSubmit={handleEditSubmit} className="mt-4 space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Section Name
                </label>
                <Input
                  value={editSectionName}
                  onChange={(e) => setEditSectionName(e.target.value)}
                  required
                  className="text-xs h-8 rounded-md"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Course Name</label>
                <Input
                  value={editCourseName}
                  onChange={(e) => setEditCourseName(e.target.value)}
                  required
                  className="text-xs h-8 rounded-md"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Academic Year
                </label>
                <Input
                  value={editAcademicYear}
                  onChange={(e) => setEditAcademicYear(e.target.value)}
                  required
                  className="text-xs h-8 rounded-md font-mono"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setEditingSection(null)}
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

      {/* Delete Section Confirm Modal */}
      {deletingSectionId && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-lg shadow-xl border border-slate-200 max-w-sm w-full p-5 animate-in fade-in-50 zoom-in-95">
            <div className="w-9 h-9 rounded-md bg-rose-50 text-rose-600 flex items-center justify-center mb-3">
              <Trash2 className="w-4 h-4" />
            </div>
            <h3 className="text-sm font-semibold text-slate-900">Delete this section?</h3>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              Deleting this section will also delete all associated student rosters, marks sheets,
              and project groups.
            </p>
            <div className="flex items-center justify-end gap-2 mt-4 pt-3 border-t border-slate-100">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setDeletingSectionId(null)}
                className="text-xs h-8 rounded-md border-slate-200 text-slate-700"
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={handleDeleteConfirm}
                className="bg-rose-600 hover:bg-rose-700 text-white text-xs h-8 rounded-md font-medium"
              >
                Delete Section
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
