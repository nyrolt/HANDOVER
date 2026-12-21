import React, { useState, useEffect } from "react";
import { AlertCircle, UserPlus, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
    <Dialog open={open} onOpenChange={(nextOpen) => (!nextOpen ? onClose() : undefined)}>
      <DialogContent className="bg-white rounded-2xl shadow-xl border border-slate-200 max-w-md w-full p-6">
        <DialogHeader className="text-left">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#E1F0FF] border border-[#4FC3F7]/40 text-[#1E88E5] flex items-center justify-center">
              <UserPlus className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <DialogTitle className="text-base font-bold text-[#1A2B4C]">
                Add New Student
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-500">
                Enroll student and initialize academic marks sheet.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="mt-2 space-y-3.5">
          {errorMsg && (
            <div
              role="alert"
              className="bg-rose-50 border border-rose-200 rounded-lg p-2.5 text-xs text-rose-700 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          {registeredStudents.length > 0 && (
            <div className="rounded-xl border border-[#4FC3F7]/45 bg-[#F0F6FC] p-3">
              <label
                htmlFor="add-student-sync-select"
                className="block text-xs font-semibold text-[#1A2B4C] mb-1"
              >
                Sync from Signed-Up Students
              </label>
              <select
                id="add-student-sync-select"
                value={selectedUserId}
                onChange={(e) => handleSelectRegistered(e.target.value)}
                className="w-full text-xs h-9 bg-white border border-slate-200 focus:border-[#4FC3F7] rounded-lg px-2.5 font-medium text-[#1A2B4C]"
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
              <label
                htmlFor="add-student-roll"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Roll Number
              </label>
              <Input
                id="add-student-roll"
                value={rollNumber}
                onChange={(e) => setRollNumber(e.target.value)}
                placeholder="e.g. 2026-CS-09"
                required
                className="text-xs h-9"
              />
            </div>

            <div>
              <label
                htmlFor="add-student-section"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Target Section
              </label>
              <select
                id="add-student-section"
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
            <label
              htmlFor="add-student-name"
              className="block text-xs font-semibold text-slate-700 mb-1"
            >
              Full Student Name
            </label>
            <Input
              id="add-student-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Vikram Seth"
              required
              className="text-xs h-9"
            />
          </div>

          <div>
            <label
              htmlFor="add-student-email"
              className="block text-xs font-semibold text-slate-700 mb-1"
            >
              College Email Address
            </label>
            <Input
              id="add-student-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="student@institution.edu"
              required
              aria-describedby="add-student-email-hint"
              className="text-xs h-9"
            />
            <span id="add-student-email-hint" className="text-[10px] text-slate-500 mt-0.5 block">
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
              className="bg-[#1E88E5] hover:bg-[#2196F3] text-white text-xs"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" aria-hidden="true" />
                  Enrolling...
                </>
              ) : (
                "Enroll Student"
              )}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
