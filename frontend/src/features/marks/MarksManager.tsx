import React, { useState, useEffect, useCallback } from "react";
import { Award, Download, Search, ArrowUpDown, AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { academicApi, notifyDataChanged, subscribeData } from "@/services/academicApi";
import { exportToCSV, type SpreadsheetRow } from "@/services/teacher";
import { submissionsApi } from "@/services/submissionsApi";
import type { MarksReconciliationAlert, Section } from "@/types";
import { AsciiGlitchRipple } from "@/components/ui/ascii-glitch-ripple";

const MAX_COMPONENT_MARKS = 20;
const MAX_TOTAL_MARKS = 80;

export function MarksManager() {
  const [sections, setSections] = useState<Section[]>([]);
  const [selectedSectionId, setSelectedSectionId] = useState<string>("");
  const [rows, setRows] = useState<SpreadsheetRow[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [sortOrder, setSortOrder] = useState<"desc" | "asc">("desc");

  // Inline editing
  const [editingCell, setEditingCell] = useState<{
    studentId: string;
    field: "internalMarks" | "labRecordMarks" | "practicalMarks" | "projectMarks";
  } | null>(null);
  const [cellInput, setCellInput] = useState("");
  const [statusMsg, setStatusMsg] = useState("All grades synced");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Automatic Marks Reconciliation State (System F)
  const [reconciliationAlerts, setReconciliationAlerts] = useState<MarksReconciliationAlert[]>([]);
  const [isReconciling, setIsReconciling] = useState(false);
  const [showReconciliationDrawer, setShowReconciliationDrawer] = useState(false);

  const loadSections = useCallback(async () => {
    const res = await academicApi.getSections();
    if (res.success && res.data) {
      setSections(res.data);
      setSelectedSectionId((prev) => prev || res.data?.[0]?.id || "");
    }
  }, []);

  const loadRows = useCallback(async () => {
    if (!selectedSectionId) {
      setRows([]);
      return;
    }
    const res = await academicApi.getSectionStudents(selectedSectionId);
    if (res.success && res.data) {
      setRows(res.data);
      setErrorMsg(null);
    } else if (res.error) {
      setErrorMsg(res.error);
    }
  }, [selectedSectionId]);

  const loadReconciliationAlerts = useCallback(async () => {
    if (!selectedSectionId) return;
    try {
      const res = await submissionsApi.getReconciliationAlerts(selectedSectionId);
      if (res.success && res.data) {
        setReconciliationAlerts(res.data);
      }
    } catch {
      // Non-fatal
    }
  }, [selectedSectionId]);

  useEffect(() => {
    void loadSections();
  }, [loadSections]);

  useEffect(() => {
    void loadRows();
    void loadReconciliationAlerts();
    return subscribeData(() => {
      void loadSections();
      void loadRows();
    });
  }, [loadSections, loadRows, loadReconciliationAlerts]);

  const handleRunReconciliation = async () => {
    if (!selectedSectionId) return;
    try {
      setIsReconciling(true);
      const res = await submissionsApi.runReconciliation(selectedSectionId);
      if (res.success && res.data) {
        setReconciliationAlerts(res.data.alerts || []);
        setStatusMsg(
          `Reconciliation scan finished: ${res.data.totalMissingMarks} missing marks detected.`,
        );
      }
    } catch {
      setStatusMsg("Failed to complete reconciliation scan");
    } finally {
      setIsReconciling(false);
    }
  };

  const handleResolveAlert = async (alertId: string) => {
    try {
      const res = await submissionsApi.resolveReconciliationAlert(alertId);
      if (res.success) {
        setReconciliationAlerts((prev) => prev.filter((a) => a.id !== alertId));
        setStatusMsg("Reconciliation alert marked as resolved.");
      } else {
        setStatusMsg(res.error || "Failed to resolve alert.");
      }
    } catch {
      setStatusMsg("Failed to resolve alert.");
    }
  };

  const currentSection = sections.find((s) => s.id === selectedSectionId) || sections[0];
  const maxTotal = MAX_TOTAL_MARKS;

  const filteredAndSortedRows = rows
    .filter(
      (r) =>
        r.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        r.rollNumber.toLowerCase().includes(searchQuery.toLowerCase()),
    )
    .sort((a, b) => (sortOrder === "desc" ? b.total - a.total : a.total - b.total));

  const handleStartEdit = (
    studentId: string,
    field: "internalMarks" | "labRecordMarks" | "practicalMarks" | "projectMarks",
    val: number,
  ) => {
    setErrorMsg(null);
    setEditingCell({ studentId, field });
    setCellInput(val.toString());
  };

  const handleCommitEdit = async () => {
    if (!editingCell) return;
    const currentEdit = editingCell;
    const raw = cellInput.trim();
    const parsed = Number(raw);

    if (
      raw === "" ||
      Number.isNaN(parsed) ||
      !Number.isInteger(parsed) ||
      parsed < 0 ||
      parsed > MAX_COMPONENT_MARKS
    ) {
      setErrorMsg(`Marks must be an integer between 0 and ${MAX_COMPONENT_MARKS}.`);
      setEditingCell(null);
      return;
    }

    setEditingCell(null);
    setStatusMsg("Saving marks...");

    const res = await academicApi.updateStudentMarks(currentEdit.studentId, {
      [currentEdit.field]: parsed,
    });

    if (!res.success) {
      setErrorMsg(res.error || "Failed to save marks.");
      setStatusMsg("Save failed");
      return;
    }

    setErrorMsg(null);
    setStatusMsg("Saved marks successfully");
    notifyDataChanged();
    setTimeout(() => setStatusMsg("All grades synced"), 2500);
  };

  // Performance calculations
  const totalStudents = rows.length;
  const classAvg =
    totalStudents > 0
      ? (rows.reduce((acc, r) => acc + r.total, 0) / totalStudents).toFixed(1)
      : "0";
  const highestScore = totalStudents > 0 ? Math.max(...rows.map((r) => r.total)) : 0;
  const passCount = rows.filter((r) => r.total / maxTotal >= 0.4).length;
  const passRate = totalStudents > 0 ? Math.round((passCount / totalStudents) * 100) : 0;
  const gradeO = rows.filter((r) => r.total / maxTotal >= 0.9).length;
  const gradeAPlus = rows.filter(
    (r) => r.total / maxTotal >= 0.8 && r.total / maxTotal < 0.9,
  ).length;
  const gradeA = rows.filter((r) => r.total / maxTotal >= 0.7 && r.total / maxTotal < 0.8).length;
  const gradePass = rows.filter(
    (r) => r.total / maxTotal >= 0.4 && r.total / maxTotal < 0.7,
  ).length;
  const gradeFail = rows.filter((r) => r.total / maxTotal < 0.4).length;
  const pctWidth = (count: number) =>
    totalStudents > 0 ? `${((count / totalStudents) * 100).toFixed(1)}%` : "0%";

  return (
    <div className="space-y-6">
      {/* Gradebook Header */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-md bg-slate-100 text-slate-700 flex items-center justify-center">
              <Award className="w-4 h-4" />
            </div>
            <h2 className="text-lg font-semibold text-slate-900 tracking-tight">
              Marks & Continuous Evaluation Gradebook
            </h2>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Component marks, real-time total recalculation, and continuous grade synchronization.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Section Selector */}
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

          {/* Export */}
          <Button
            size="sm"
            onClick={() => exportToCSV(currentSection, rows)}
            className="bg-[#8FD9FB] hover:bg-[#70CCF7] text-[#0B192C] border border-[#6BC8F5]/70 text-xs h-8 rounded-md gap-1.5 px-3 font-medium"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </Button>
        </div>
      </div>

      {errorMsg && (
        <div className="bg-rose-50 border border-rose-200 rounded-xl p-3 text-xs text-rose-700 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* System F: Marks Reconciliation Alert Banner */}
      {reconciliationAlerts.length > 0 && (
        <div className="bg-amber-50 border border-amber-200/90 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-amber-100 flex items-center justify-center text-amber-700 shrink-0">
              <AlertTriangle className="w-4 h-4" />
            </div>
            <div>
              <div className="font-semibold text-amber-900">
                Marks Reconciliation: {reconciliationAlerts.length} verified submission(s) missing
                grades
              </div>
              <p className="text-amber-700 mt-0.5">
                Students have submitted assignments that passed verification but have no recorded
                continuous marks in this section.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
            <Button
              size="sm"
              variant="outline"
              onClick={handleRunReconciliation}
              disabled={isReconciling}
              className="bg-white border-amber-300 text-amber-900 hover:bg-amber-100 text-xs h-8"
            >
              {isReconciling ? (
                <>
                  <RefreshCw className="w-3 h-3 animate-spin mr-1.5" /> Scanning...
                </>
              ) : (
                <>
                  <RefreshCw className="w-3 h-3 mr-1.5" /> Re-Scan
                </>
              )}
            </Button>
            <Button
              size="sm"
              onClick={() => setShowReconciliationDrawer(!showReconciliationDrawer)}
              className="bg-amber-700 hover:bg-amber-800 text-white text-xs h-8"
            >
              {showReconciliationDrawer ? "Hide Missing" : "Review Missing"}
            </Button>
          </div>
        </div>
      )}

      {/* Reconciliation Drawer / List */}
      {showReconciliationDrawer && reconciliationAlerts.length > 0 && (
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
          <div className="text-xs font-semibold text-slate-800">
            Pending Gradebook Entries ({reconciliationAlerts.length} Students)
          </div>
          <div className="divide-y divide-slate-200/60 border border-slate-200 rounded-lg bg-white overflow-hidden">
            {reconciliationAlerts.map((alt) => (
              <div key={alt.id} className="p-3 flex items-center justify-between text-xs">
                <div>
                  <span className="font-semibold text-slate-900">
                    {alt.studentName || alt.studentId}
                  </span>
                  <span className="text-slate-500 ml-2 font-mono">
                    ({alt.daysPending} days awaiting marks)
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery(alt.studentName || "");
                      setShowReconciliationDrawer(false);
                    }}
                    className="text-xs font-semibold text-indigo-600 hover:underline"
                  >
                    Award Marks in Grid →
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleResolveAlert(alt.id)}
                    className="text-xs font-medium text-emerald-700 hover:underline"
                  >
                    Mark Resolved
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Consolidated Evaluation Bounds Notice (Fixed /20 per component, /80 total) */}
      <div className="bg-slate-50 border border-slate-200/80 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
        <span>
          Fixed institutional bounds: each evaluation component is scored out of{" "}
          <strong className="font-mono text-slate-900">20</strong> (Consolidated Total{" "}
          <strong className="font-mono text-slate-900">/80</strong> = Internal + Lab + Practical +
          Project).
        </span>
      </div>

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-white border border-slate-200/90 rounded-xl p-4 shadow-xs">
          <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400 font-semibold">
            CLASS AVERAGE
          </span>
          <div className="text-2xl font-bold text-slate-900 mt-1 font-mono tabular-nums">
            <AsciiGlitchRipple as="span">{classAvg}</AsciiGlitchRipple>{" "}
            <span className="text-xs font-normal text-slate-400 font-sans">/{maxTotal}</span>
          </div>
          <div className="text-xs text-slate-500 mt-0.5">Mean student performance</div>
        </div>

        <div className="bg-white border border-slate-200/90 rounded-xl p-4 shadow-xs">
          <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400 font-semibold">
            HIGHEST TOTAL
          </span>
          <div className="text-2xl font-bold text-emerald-600 mt-1 font-mono tabular-nums">
            <AsciiGlitchRipple as="span">{String(highestScore)}</AsciiGlitchRipple>{" "}
            <span className="text-xs font-normal text-slate-400 font-sans">/{maxTotal}</span>
          </div>
          <div className="text-xs text-slate-500 mt-0.5">Section top performer</div>
        </div>

        <div className="bg-white border border-slate-200/90 rounded-xl p-4 shadow-xs">
          <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400 font-semibold">
            PASS RATE
          </span>
          <div className="text-2xl font-bold text-slate-900 mt-1 font-mono tabular-nums">
            <AsciiGlitchRipple as="span">{String(passRate)}</AsciiGlitchRipple>%
          </div>
          <div className="text-xs text-slate-500 mt-0.5">
            {passCount} of {totalStudents} passing
          </div>
        </div>

        <div className="bg-white border border-slate-200/90 rounded-xl p-4 flex flex-col justify-between shadow-xs">
          <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400 font-semibold">
            SYNC STATUS
          </span>
          <div className="flex items-center gap-1.5 mt-2">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-xs font-semibold text-slate-900 font-mono">
              <AsciiGlitchRipple as="span">{statusMsg}</AsciiGlitchRipple>
            </span>
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5 font-mono">Continuous save active</div>
        </div>
      </div>

      {/* Grade Tier Bar */}
      {totalStudents > 0 && (
        <div className="bg-white border border-neutral-200/80 rounded-2xl p-4.5 shadow-2xs space-y-2">
          <div className="flex justify-between text-xs text-neutral-700 font-semibold">
            <span>Grade Tier Cohort Distribution</span>
            <span className="font-mono text-neutral-400">{totalStudents} Students Evaluated</span>
          </div>
          <div className="w-full bg-neutral-100 h-2.5 rounded-full overflow-hidden flex">
            {gradeO > 0 && (
              <div
                className="bg-emerald-500 h-full transition-all"
                style={{ width: pctWidth(gradeO) }}
                title={`O (Outstanding ≥90%): ${gradeO}`}
              />
            )}
            {gradeAPlus > 0 && (
              <div
                className="bg-blue-500 h-full transition-all"
                style={{ width: pctWidth(gradeAPlus) }}
                title={`A+ (Excellent ≥80%): ${gradeAPlus}`}
              />
            )}
            {gradeA > 0 && (
              <div
                className="bg-indigo-500 h-full transition-all"
                style={{ width: pctWidth(gradeA) }}
                title={`A (Very Good ≥70%): ${gradeA}`}
              />
            )}
            {gradePass > 0 && (
              <div
                className="bg-amber-400 h-full transition-all"
                style={{ width: pctWidth(gradePass) }}
                title={`B/C (Passing ≥40%): ${gradePass}`}
              />
            )}
            {gradeFail > 0 && (
              <div
                className="bg-rose-400 h-full transition-all"
                style={{ width: pctWidth(gradeFail) }}
                title={`Below Pass (<40%): ${gradeFail}`}
              />
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3 pt-1 text-[10px] text-neutral-500 font-mono">
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-emerald-500" /> O (≥90%): {gradeO}
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-blue-500" /> A+ (≥80%): {gradeAPlus}
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-indigo-500" /> A (≥70%): {gradeA}
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-amber-400" /> B/C (≥40%): {gradePass}
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-rose-400" /> F (&lt;40%): {gradeFail}
            </span>
          </div>
        </div>
      )}

      {/* Toolbar & Search */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative w-full sm:w-80">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by student name or roll..."
              className="pl-8 text-xs h-8 border-slate-200 rounded-md"
            />
          </div>

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setSortOrder(sortOrder === "desc" ? "asc" : "desc")}
              className="h-8 px-2.5 text-xs font-medium border-slate-200 text-slate-700 gap-1.5 rounded-md hover:bg-slate-50"
            >
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-500" />
              <span>Sort: {sortOrder === "desc" ? "Highest First" : "Lowest First"}</span>
            </Button>
          </div>
        </div>

        {/* Spreadsheet Data Grid */}
        <div className="overflow-x-auto border border-slate-200 rounded-md">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="border-b border-slate-200 text-slate-600 font-medium text-[11px] bg-slate-50">
              <tr>
                <th className="py-2.5 px-3 font-mono">Roll No</th>
                <th className="py-2.5 px-4">Student</th>
                <th className="py-2.5 px-3 text-right">Internal /20</th>
                <th className="py-2.5 px-3 text-right">Lab /20</th>
                <th className="py-2.5 px-3 text-right">Practical /20</th>
                <th className="py-2.5 px-3 text-right">Project /20</th>
                <th className="py-2.5 px-3 text-right font-semibold text-slate-900 bg-slate-100/70 border-l border-r border-slate-200">
                  Total /80
                </th>
                <th className="py-2.5 px-3 text-right">Percentage</th>
                <th className="py-2.5 px-4 text-center">Grade</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-sans">
              {filteredAndSortedRows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-16 text-center">
                    <div className="max-w-md mx-auto space-y-3">
                      <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto shadow-xs border border-amber-100">
                        <Award className="w-6 h-6" />
                      </div>
                      <h4 className="text-base font-bold text-neutral-900">
                        {searchQuery ? "No matching students found" : "Gradebook Empty"}
                      </h4>
                      <p className="text-xs text-neutral-500 leading-relaxed">
                        {searchQuery
                          ? `No student matching "${searchQuery}". Clear your search query.`
                          : "No enrolled students found in this section yet. Enroll students from the Students tab to record continuous evaluation marks."}
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredAndSortedRows.map((r) => {
                  const pct = Math.round((r.total / maxTotal) * 100);
                  const isPass = pct >= 40;
                  return (
                    <tr key={r.studentId} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-2 px-3 font-mono tabular-nums font-semibold text-slate-800">
                        {r.rollNumber}
                      </td>
                      <td className="py-2 px-4">
                        <div className="font-medium text-slate-900">{r.name}</div>
                        <div className="text-[10px] text-slate-400 font-mono truncate max-w-[150px]">
                          {r.email}
                        </div>
                      </td>

                      {/* Internal Cell */}
                      <td
                        onClick={() =>
                          handleStartEdit(r.studentId, "internalMarks", r.internalMarks)
                        }
                        className="py-2 px-3 text-right font-mono tabular-nums cursor-pointer hover:bg-slate-100/60 transition-colors"
                      >
                        {editingCell?.studentId === r.studentId &&
                        editingCell.field === "internalMarks" ? (
                          <input
                            autoFocus
                            type="number"
                            value={cellInput}
                            onChange={(e) => setCellInput(e.target.value)}
                            onBlur={handleCommitEdit}
                            onKeyDown={(e) => e.key === "Enter" && handleCommitEdit()}
                            className="w-14 text-right font-mono tabular-nums border border-slate-900 rounded bg-white text-xs outline-none py-0.5 px-1"
                          />
                        ) : (
                          <span className="text-slate-800">{r.internalMarks}</span>
                        )}
                      </td>

                      {/* Lab Cell */}
                      <td
                        onClick={() =>
                          handleStartEdit(r.studentId, "labRecordMarks", r.labRecordMarks)
                        }
                        className="py-2 px-3 text-right font-mono tabular-nums cursor-pointer hover:bg-slate-100/60 transition-colors"
                      >
                        {editingCell?.studentId === r.studentId &&
                        editingCell.field === "labRecordMarks" ? (
                          <input
                            autoFocus
                            type="number"
                            value={cellInput}
                            onChange={(e) => setCellInput(e.target.value)}
                            onBlur={handleCommitEdit}
                            onKeyDown={(e) => e.key === "Enter" && handleCommitEdit()}
                            className="w-14 text-right font-mono tabular-nums border border-slate-900 rounded bg-white text-xs outline-none py-0.5 px-1"
                          />
                        ) : (
                          <span className="text-slate-800">{r.labRecordMarks}</span>
                        )}
                      </td>

                      {/* Practical Cell */}
                      <td
                        onClick={() =>
                          handleStartEdit(r.studentId, "practicalMarks", r.practicalMarks)
                        }
                        className="py-2 px-3 text-right font-mono tabular-nums cursor-pointer hover:bg-slate-100/60 transition-colors"
                      >
                        {editingCell?.studentId === r.studentId &&
                        editingCell.field === "practicalMarks" ? (
                          <input
                            autoFocus
                            type="number"
                            value={cellInput}
                            onChange={(e) => setCellInput(e.target.value)}
                            onBlur={handleCommitEdit}
                            onKeyDown={(e) => e.key === "Enter" && handleCommitEdit()}
                            className="w-14 text-right font-mono tabular-nums border border-slate-900 rounded bg-white text-xs outline-none py-0.5 px-1"
                          />
                        ) : (
                          <span className="text-slate-800">{r.practicalMarks}</span>
                        )}
                      </td>

                      {/* Project Cell */}
                      <td
                        onClick={() => handleStartEdit(r.studentId, "projectMarks", r.projectMarks)}
                        className="py-2 px-3 text-right font-mono tabular-nums cursor-pointer hover:bg-slate-100/60 transition-colors"
                      >
                        {editingCell?.studentId === r.studentId &&
                        editingCell.field === "projectMarks" ? (
                          <input
                            autoFocus
                            type="number"
                            value={cellInput}
                            onChange={(e) => setCellInput(e.target.value)}
                            onBlur={handleCommitEdit}
                            onKeyDown={(e) => e.key === "Enter" && handleCommitEdit()}
                            className="w-14 text-right font-mono tabular-nums border border-slate-900 rounded bg-white text-xs outline-none py-0.5 px-1"
                          />
                        ) : (
                          <span className="text-slate-800">{r.projectMarks}</span>
                        )}
                      </td>

                      {/* Total Cell */}
                      <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 bg-slate-50/70 border-l border-r border-slate-200">
                        {r.total}
                      </td>

                      {/* Percentage */}
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-xs text-slate-700">
                        {pct}%
                      </td>

                      {/* Grade Pill */}
                      <td className="py-2 px-4 text-center">
                        <span
                          className={`font-mono text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                            r.grade.startsWith("O")
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : r.grade.startsWith("A+")
                                ? "bg-blue-50 text-blue-700 border-blue-200"
                                : r.grade.startsWith("A")
                                  ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                                  : r.grade.startsWith("B+")
                                    ? "bg-purple-50 text-purple-700 border-purple-200"
                                    : r.grade.startsWith("B")
                                      ? "bg-amber-50 text-amber-700 border-amber-200"
                                      : "bg-rose-50 text-rose-700 border-rose-200"
                          }`}
                        >
                          {r.grade.split(" ")[0]}
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
