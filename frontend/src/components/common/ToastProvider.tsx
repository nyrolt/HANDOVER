import React, { createContext, useContext, useState, useCallback, useEffect } from "react";
import { CheckCircle2, AlertCircle, Info, AlertTriangle, X } from "lucide-react";

export type ToastVariant = "success" | "error" | "warning" | "info";

export interface ToastItem {
  id: string;
  title: string;
  description?: string | undefined;
  variant: ToastVariant;
}

interface ToastContextValue {
  notify: (item: Omit<ToastItem, "id">) => void;
  dismiss: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

type ToastListener = (item: Omit<ToastItem, "id">) => void;
const imperativeListeners = new Set<ToastListener>();

export const toast = {
  success(title: string, description?: string) {
    imperativeListeners.forEach((fn) => fn({ title, description, variant: "success" }));
  },
  error(title: string, description?: string) {
    imperativeListeners.forEach((fn) => fn({ title, description, variant: "error" }));
  },
  warning(title: string, description?: string) {
    imperativeListeners.forEach((fn) => fn({ title, description, variant: "warning" }));
  },
  info(title: string, description?: string) {
    imperativeListeners.forEach((fn) => fn({ title, description, variant: "info" }));
  },
};

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    return {
      notify: (item) => imperativeListeners.forEach((fn) => fn(item)),
      dismiss: () => {},
    };
  }
  return ctx;
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setItems((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback(
    (item: Omit<ToastItem, "id">) => {
      const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      setItems((prev) => [...prev.slice(-3), { ...item, id }]);
      setTimeout(() => {
        dismiss(id);
      }, 4500);
    },
    [dismiss],
  );

  useEffect(() => {
    imperativeListeners.add(notify);
    return () => {
      imperativeListeners.delete(notify);
    };
  }, [notify]);

  const variantStyles: Record<ToastVariant, string> = {
    success: "bg-emerald-50 border-emerald-200 text-emerald-900",
    error: "bg-rose-50 border-rose-200 text-rose-900",
    warning: "bg-amber-50 border-amber-200 text-amber-900",
    info: "bg-white border-[#4FC3F7]/60 text-[#1A2B4C]",
  };

  const renderIcon = (variant: ToastVariant) => {
    switch (variant) {
      case "success":
        return (
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
        );
      case "error":
        return <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />;
      case "warning":
        return (
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
        );
      default:
        return <Info className="w-4 h-4 text-[#1E88E5] shrink-0 mt-0.5" aria-hidden="true" />;
    }
  };

  return (
    <ToastContext.Provider value={{ notify, dismiss }}>
      {children}
      <div
        aria-label="Notifications"
        className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 w-full max-w-sm pointer-events-none px-4 sm:px-0"
      >
        {items.map((item) => (
          <div
            key={item.id}
            role={item.variant === "error" ? "alert" : "status"}
            aria-live={item.variant === "error" ? "assertive" : "polite"}
            className={`pointer-events-auto rounded-xl border p-3.5 shadow-lg flex items-start gap-2.5 text-xs animate-in fade-in slide-in-from-bottom-2 ${variantStyles[item.variant]}`}
          >
            {renderIcon(item.variant)}
            <div className="flex-1 min-w-0">
              <div className="font-semibold leading-snug">{item.title}</div>
              {item.description && (
                <div className="mt-0.5 opacity-85 leading-relaxed">{item.description}</div>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismiss(item.id)}
              aria-label="Dismiss notification"
              className="p-0.5 rounded hover:bg-black/5 transition-colors shrink-0"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
