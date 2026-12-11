import React, { useState, useEffect } from "react";
import { AlertCircle, UserPlus, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { academicApi, notifyDataChanged } from "@/services/academicApi";
import { api } from "@/services/api";
import type { Section } from "@/types";

interface RegisteredStudentOption {
  id: string;
  name: string;
  email: string;
  rollNumber: string;
  enrolledSectionIds: string[];
}

interface AddStudentModalProps {
  open: boolean;
  onClose: () => void;
  defaultSectionId?: string | undefined;
  onSuccess?: (() => void) | undefined;
}

export function AddStudentModal({
  open,
  onClose,
  defaultSectionId,
  onSuccess,
}: AddStudentModalProps) {
  const [sections, setSections] = useState<Section[]>([]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [rollNumber, setRollNumber] = useState("");
  const [sectionId, setSectionId] = useState(defaultSectionId || "");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [registeredStudents, setRegisteredStudents] = useState<RegisteredStudentOption[]>([]);
  const [selectedUserId, setSelectedUserId] = useState("");

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setSelectedUserId("");
    void academicApi.getSections().then((res) => {
      if (res.success && res.data) {
        setSections(res.data);
        setSectionId((prev) => defaultSectionId || prev || res.data?.[0]?.id || "");
      }
    });
    void api.get<RegisteredStudentOption[]>("/api/teacher/registered-students").then((res) => {
      if (res.success && res.data) {
        setRegisteredStudents(res.data);
      }
    });
  }, [open, defaultSectionId]);

  const handleSelectRegistered = (userId: string) => {
    setSelectedUserId(userId);
    const stu = registeredStudents.find((s) => s.id === userId);
    if (!stu) return;
    setName(stu.name);
    setEmail(stu.email);
    setRollNumber(stu.rollNumber || stu.id.slice(0, 8).toUpperCase());
  };

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.trim() || !rollNumber.trim() || !sectionId) {
      setErrorMsg("Name, institutional email, roll number, and section are required.");
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await academicApi.addStudent({
        name: name.trim(),
        email: email.trim().toLowerCase(),
        rollNumber: rollNumber.trim(),
        sectionId,
      });

      if (!res.success) {
        setErrorMsg(res.error || "Failed to enroll student.");
        return;
      }

      notifyDataChanged();
      setName("");
      setEmail("");
      setRollNumber("");
      onClose();
      if (onSuccess) onSuccess();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-xl shadow-xl border border-slate-200 max-w-md w-full p-6 animate-in fade-in-50 zoom-in-95">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
            <UserPlus className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-800">Add New Student</h3>
            <p className="text-xs text-slate-500">
              Enroll student and initialize academic marks sheet.
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          {errorMsg && (
            <div className="bg-rose-50 border border-rose-200 rounded-lg p-2.5 text-xs text-rose-700 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {registeredStudents.length > 0 && (
            <div className="rounded-lg border border-indigo-100 bg-indigo-50/50 p-2.5">
              <label className="block text-xs font-semibold text-indigo-900 mb-1">
                Sync from Signed-Up Students
              </label>
              <select
                value={selectedUserId}
                onChange={(e) => handleSelectRegistered(e.target.value)}
                className="w-full text-xs h-9 bg-white border border-indigo-200 rounded-md px-2 font-medium"
              >
                <option value="">-- Select a registered student (auto-fills details) --</option>
                {registeredStudents.map((stu) => {
                  const alreadyInSection =
                    Boolean(sectionId) && stu.enrolledSectionIds.includes(sectionId);
                  return (
                    <option key={stu.id} value={stu.id} disabled={alreadyInSection}>
                      {stu.name} ({stu.email}){alreadyInSection ? " — Already in section" : ""}
                    </option>
                  );
                })}
              </select>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Roll Number</label>
              <Input
                value={rollNumber}
                onChange={(e) => setRollNumber(e.target.value)}
                placeholder="e.g. 2026-CS-09"
                required
                className="text-xs h-9"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Target Section
              </label>
              <select
                value={sectionId}
                onChange={(e) => setSectionId(e.target.value)}
                required
                className="w-full text-xs h-9 bg-white border border-slate-200 rounded-md px-2 font-medium"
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
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Full Student Name
            </label>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Vikram Seth"
              required
              className="text-xs h-9"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              College Email Address
            </label>
            <Input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="student@institution.edu"
              required
              className="text-xs h-9"
            />
            <span className="text-[10px] text-slate-400 mt-0.5 block">
              Used to link the student&apos;s verified portal login to this enrollment.
            </span>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
            <Button type="button" variant="outline" size="sm" onClick={onClose} className="text-xs">
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={submitting || sections.length === 0}
              className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />
                  Enrolling...
                </>
              ) : (
                "Enroll Student"
              )}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
