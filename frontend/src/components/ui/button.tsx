import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 disabled:cursor-not-allowed [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-[#1E88E5] text-white font-semibold border border-[#1E88E5] shadow-2xs hover:bg-[#2196F3] hover:border-[#2196F3]",
        glass:
          "border border-slate-200/90 bg-white/90 text-[#1A2B4C] backdrop-blur-xl shadow-2xs hover:bg-[#F0F6FC] hover:border-[#4FC3F7]",
        violet:
          "bg-[#1E88E5] text-white font-semibold border border-[#1E88E5] shadow-2xs hover:bg-[#2196F3] hover:border-[#2196F3]",
        destructive: "bg-destructive text-destructive-foreground shadow-sm hover:bg-destructive/90",
        outline:
          "border border-slate-200 bg-white text-[#1A2B4C] shadow-2xs hover:bg-[#F0F6FC] hover:border-[#4FC3F7] hover:text-[#1E88E5]",
        secondary:
          "bg-[#E1F0FF] text-[#1E88E5] font-semibold border border-[#4FC3F7]/40 shadow-2xs hover:bg-[#D9F2FF]",
        ghost: "text-[#1A2B4C] hover:bg-[#F0F6FC] hover:text-[#1E88E5]",
        link: "text-[#1E88E5] underline-offset-4 hover:underline hover:text-[#2196F3]",
      },
      size: {
        default: "h-9 px-4 py-2",
        sm: "h-8 rounded-md px-3 text-xs",
        lg: "h-10 rounded-md px-8",
        icon: "h-9 w-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />
    );
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
