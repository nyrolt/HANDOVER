import React, { useState, useEffect, useCallback } from "react";
import { Bell, Calendar, Megaphone, Loader2 } from "lucide-react";
import { academicApi, subscribeData } from "@/services/academicApi";
import type { Announcement, Section, Student } from "@/types";

interface StudentAnnouncementsProps {
  student: Student;
}

export function StudentAnnouncements({ student }: StudentAnnouncementsProps) {
  const [section, setSection] = useState<Section | null>(null);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(true);

  const loadAnnouncements = useCallback(async () => {
    setLoading(true);
    const [annRes, dashRes] = await Promise.all([
      academicApi.getStudentAnnouncements(),
      academicApi.getStudentDashboard(),
    ]);
    if (annRes.success && annRes.data) {
      setAnnouncements(annRes.data);
    } else {
      setAnnouncements([]);
    }
    if (dashRes.success && dashRes.data) {
      setSection(dashRes.data.section);
    } else {
      setSection(null);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadAnnouncements();
    return subscribeData(() => {
      void loadAnnouncements();
    });
  }, [loadAnnouncements]);

  if (loading && announcements.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-amber-600" />
        <span>Loading announcements for {student.rollNumber}...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200/90 border-l-[3px] border-l-[#4FC3F7] rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#E1F0FF] border border-[#4FC3F7]/40 flex items-center justify-center text-[#1E88E5] shrink-0">
            <Bell className="w-4.5 h-4.5" />
          </div>
          <div>
            <h2 className="font-serif text-2xl font-normal text-[#1A2B4C] tracking-tight">
              Teacher Announcements
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Important notices and circulars broadcast to {section?.sectionName || "your section"}.
            </p>
          </div>
        </div>

        <span className="text-xs font-mono font-medium px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-700 self-start sm:self-auto tabular-nums">
          {announcements.length} Official Bulletins
        </span>
      </div>

      <div className="space-y-4">
        {announcements.length === 0 ? (
          <div className="bg-white border border-slate-200/90 rounded-2xl p-12 text-center text-slate-600 shadow-xs">
            <div className="w-12 h-12 rounded-xl bg-[#E1F0FF] border border-[#4FC3F7]/40 flex items-center justify-center mx-auto mb-3 text-[#1E88E5]">
              <Bell className="w-6 h-6" />
            </div>
            <p className="text-sm font-semibold text-[#1A2B4C]">
              No announcements posted for your section.
            </p>
            <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
              Check back later for teacher updates, schedule notifications, and practical syllabus
              announcements.
            </p>
          </div>
        ) : (
          announcements.map((ann) => {
            const date = new Date(ann.createdAt).toLocaleDateString([], {
              month: "long",
              day: "numeric",
              year: "numeric",
            });

            return (
              <div
                key={ann.id}
                className="bg-white border border-slate-200/90 rounded-xl p-5 sm:p-6 space-y-3.5 shadow-xs hover:border-[#4FC3F7] transition-all"
              >
                <div className="flex items-start justify-between">
                  <div>
                    {ann.priority === "important" && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-700 mb-2">
                        <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse" />
                        High Priority Notice
                      </span>
                    )}
                    <h3 className="text-base font-semibold text-slate-900">{ann.title}</h3>
                  </div>

                  <span className="text-xs font-mono text-slate-600">{date}</span>
                </div>

                <p className="text-xs text-slate-600 leading-relaxed bg-slate-50/70 p-3.5 rounded-lg border border-slate-100">
                  {ann.message}
                </p>

                <div className="text-xs text-slate-600 pt-1 font-mono text-[11px]">
                  Instructor:{" "}
                  <strong className="font-sans text-slate-700">{ann.teacherName}</strong>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
