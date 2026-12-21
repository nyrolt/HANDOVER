import React from "react";
import { AlertCircle, CheckCircle2, Info, Loader2 } from "lucide-react";

export function LoadingState({ message = "Loading..." }: { message?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-600 flex items-center justify-center gap-2.5"
    >
      <Loader2 className="w-4 h-4 animate-spin text-[#1E88E5] shrink-0" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
      <p className="text-sm font-semibold text-[#1A2B4C]">{title}</p>
      {description && <p className="text-xs text-slate-500 max-w-md mx-auto">{description}</p>}
      {action && <div className="pt-2">{action}</div>}
    </div>
  );
}

export function StatusBanner({
  variant,
  message,
}: {
  variant: "error" | "success" | "info";
  message: string;
}) {
  const styles =
    variant === "error"
      ? "bg-rose-50 border-rose-200 text-rose-800"
      : variant === "success"
        ? "bg-emerald-50 border-emerald-200 text-emerald-800"
        : "bg-[#F0F6FC] border-[#4FC3F7]/50 text-[#1A2B4C]";

  return (
    <div
      role={variant === "error" ? "alert" : "status"}
      aria-live={variant === "error" ? "assertive" : "polite"}
      className={`border rounded-xl p-3 text-xs flex items-start gap-2 ${styles}`}
    >
      {variant === "error" ? (
        <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
      ) : variant === "success" ? (
        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
      ) : (
        <Info className="w-4 h-4 text-[#1E88E5] shrink-0 mt-0.5" aria-hidden="true" />
      )}
      <span className="leading-relaxed">{message}</span>
    </div>
  );
}
