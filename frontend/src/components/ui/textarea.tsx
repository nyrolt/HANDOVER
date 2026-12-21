import * as React from "react";

import { cn } from "@/lib/utils";

const Textarea = React.forwardRef<HTMLTextAreaElement, React.ComponentProps<"textarea">>(
  ({ className, ...props }, ref) => {
    return (
      <textarea
        className={cn(
          "flex min-h-[60px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-base text-[#1A2B4C] shadow-2xs transition-colors placeholder:text-slate-400 focus-visible:outline-none focus-visible:border-[#4FC3F7] focus-visible:ring-2 focus-visible:ring-[#29B6F6]/25 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
          className,
        )}
        ref={ref}
        {...props}
      />
    );
  },
);
Textarea.displayName = "Textarea";

export { Textarea };
