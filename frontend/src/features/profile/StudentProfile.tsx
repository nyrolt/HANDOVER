import React, { useState, useEffect, useCallback } from "react";
import { UserCheck, ShieldCheck } from "lucide-react";
import { academicApi, subscribeData } from "@/services/academicApi";
import { AccountSessionsPanel } from "@/components/common/AccountSessionsPanel";
import type { ProjectGroup, Section, Student } from "@/types";

interface StudentProfileProps {
  student: Student;
}

export function StudentProfile({ student }: StudentProfileProps) {
  const [section, setSection] = useState<Section | null>(null);
  const [group, setGroup] = useState<ProjectGroup | null>(null);

  const loadProfileData = useCallback(async () => {
    const res = await academicApi.getStudentDashboard();
    if (res.success && res.data) {
      setSection(res.data.section);
      setGroup(res.data.approvedGroup);
    } else {
      setSection(null);
      setGroup(null);
    }
  }, []);

  useEffect(() => {
    void loadProfileData();
    return subscribeData(() => {
      void loadProfileData();
    });
  }, [loadProfileData]);

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200/90 border-l-[3px] border-l-[#4FC3F7] rounded-2xl p-5 sm:p-6 shadow-xs">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-[#E1F0FF] border border-[#4FC3F7]/40 flex items-center justify-center text-[#1E88E5] shrink-0">
            <UserCheck className="w-4.5 h-4.5" />
          </div>
          <div>
            <h2 className="font-serif text-2xl font-normal text-[#1A2B4C] tracking-tight">
              Student Profile
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Official college institutional record and enrolled batch details.
            </p>
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200/90 rounded-2xl p-6 space-y-6 max-w-2xl shadow-xs">
        <div className="flex items-center gap-4 pb-5 border-b border-slate-100">
          <div className="w-14 h-14 rounded-xl bg-[#E1F0FF] border border-[#4FC3F7]/40 text-[#1E88E5] flex items-center justify-center text-xl font-bold shrink-0">
            {student.name.charAt(0)}
          </div>
          <div>
            <h3 className="text-base font-semibold text-[#1A2B4C]">{student.name}</h3>
            <p className="text-xs text-slate-500 font-mono mt-0.5">{student.email}</p>
            <span className="inline-block mt-2 px-2 py-0.5 rounded text-[11px] font-mono font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
              Active Student
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="p-3.5 bg-[#F0F6FC] rounded-xl border border-slate-200/80">
            <div className="text-slate-500 font-medium">Roll Number</div>
            <div className="text-sm font-semibold text-[#1A2B4C] font-mono tabular-nums mt-1">
              {student.rollNumber}
            </div>
          </div>

          <div className="p-3.5 bg-[#F0F6FC] rounded-xl border border-slate-200/80">
            <div className="text-slate-500 font-medium">Assigned Section</div>
            <div className="text-sm font-semibold text-[#1A2B4C] mt-1">
              {section?.sectionName || "N/A"}
            </div>
          </div>

          <div className="p-3.5 bg-[#F0F6FC] rounded-xl border border-slate-200/80">
            <div className="text-slate-500 font-medium">Department / Degree</div>
            <div className="text-sm font-semibold text-[#1A2B4C] mt-1">
              {section?.courseName || "Engineering"}
            </div>
          </div>

          <div className="p-3.5 bg-[#F0F6FC] rounded-xl border border-slate-200/80">
            <div className="text-slate-500 font-medium">Academic Year</div>
            <div className="text-sm font-semibold text-[#1A2B4C] font-mono tabular-nums mt-1">
              {section?.academicYear || "2026-2027"}
            </div>
          </div>

          <div className="p-3.5 bg-[#F0F6FC] rounded-xl border border-slate-200/80 sm:col-span-2">
            <div className="text-slate-500 font-medium">Official Project Group</div>
            <div className="text-sm font-semibold text-[#1A2B4C] mt-1">
              {group
                ? `${group.groupName} — "${group.projectTitle}"`
                : "Not yet assigned to an official group"}
            </div>
          </div>
        </div>

        <div className="bg-[#F0F6FC] p-3.5 rounded-xl border border-[#4FC3F7]/40 flex items-start gap-2.5 text-xs text-slate-600">
          <ShieldCheck className="w-4 h-4 text-[#1E88E5] shrink-0 mt-0.5" />
          <span>
            Profile records are managed by the academic administration office. Contact your
            department advisor for corrections.
          </span>
        </div>
      </div>

      <div className="max-w-2xl">
        <AccountSessionsPanel />
      </div>
    </div>
  );
}
