import React from "react";

interface PageHeaderProps {
  icon: React.ReactNode;
  title: string;
  description: React.ReactNode;
  actions?: React.ReactNode;
}

export function PageHeader({ icon, title, description, actions }: PageHeaderProps) {
  return (
    <div className="bg-white border border-slate-200/90 border-l-[3px] border-l-[#4FC3F7] rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
      <div className="flex items-start sm:items-center gap-3.5 min-w-0">
        <div className="w-10 h-10 rounded-xl bg-[#E1F0FF] border border-[#4FC3F7]/40 flex items-center justify-center text-[#1E88E5] shrink-0">
          {icon}
        </div>
        <div className="min-w-0">
          <h2 className="font-serif text-2xl font-normal text-[#1A2B4C] tracking-tight leading-tight">
            {title}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">{description}</p>
        </div>
      </div>
      {actions && <div className="flex items-center gap-2 shrink-0 flex-wrap">{actions}</div>}
    </div>
  );
}
