import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { z } from "zod";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import type { ReactNode } from "react";
import { ToastProvider } from "@/components/common/ToastProvider";

import appCss from "../styles/styles.css?url";

// Ensure Zod v4 never probes `new Function("")` under strict CSP without 'unsafe-eval'
z.config({ jitless: true });

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#EFF3F6] px-4 font-sans">
      <div className="max-w-md bg-white border border-slate-200/90 rounded-2xl p-8 text-center shadow-xs">
        <h1 className="text-7xl font-bold text-[#1A2B4C] font-mono">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-[#1A2B4C]">Page not found</h2>
        <p className="mt-2 text-sm text-slate-600">
          The requested page does not exist or has been relocated.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-lg bg-[#1E88E5] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#2196F3] shadow-xs"
          >
            Return to Handover
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#EFF3F6] px-4 font-sans">
      <div className="max-w-md bg-white border border-slate-200/90 rounded-2xl p-8 text-center shadow-xs">
        <h1 className="text-xl font-semibold tracking-tight text-[#1A2B4C]">
          This page encountered an error
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          Something went wrong while rendering this view. You can try refreshing or head back home.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-lg bg-[#1E88E5] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#2196F3] shadow-xs cursor-pointer"
          >
            Try again
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-[#1A2B4C] transition-colors hover:bg-[#F0F6FC] hover:border-[#4FC3F7]"
          >
            Return home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Handover — College Teacher & Student Management System" },
      {
        name: "description",
        content:
          "Professional spreadsheet-first college management system for teachers and students.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@500;700&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap",
      },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      { rel: "alternate icon", href: "/favicon.png", type: "image/png" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <Outlet />
      </ToastProvider>
    </QueryClientProvider>
  );
}
