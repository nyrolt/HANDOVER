import { createFileRoute, Link } from "@tanstack/react-router";
import { AppLayout } from "@/components/layout/AppLayout";
import { useAuth } from "@/services/auth";
import { Button } from "@/components/ui/button";
import { ArrowRight, LogIn, UserCheck, ArrowLeft, AlertCircle, Loader2 } from "lucide-react";
import { HandoverLogo } from "@/components/common/HandoverLogo";

export const Route = createFileRoute("/dashboard")({
  head: () => ({
    meta: [
      { title: "Handover — College Teacher & Student Management System" },
      {
        name: "description",
        content:
          "Professional, spreadsheet-first college management system for teachers and students.",
      },
    ],
  }),
  component: DashboardPage,
});

function DashboardPage() {
  const { user, isLoading, sessionExpiredMessage } = useAuth();

  if (isLoading) {
    return (
      <main className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-4 font-sans">
        <div className="flex items-center gap-2.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 px-4 py-3 rounded-xl shadow-2xs">
          <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
          <span>Verifying active session...</span>
        </div>
      </main>
    );
  }

  // If user is unauthenticated, present a clean entrance modal / card
  if (!user) {
    return (
      <main className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-4 font-sans">
        <div className="bg-white border border-slate-200 rounded-2xl p-7 max-w-md w-full shadow-xs text-center space-y-6">
          <div className="flex justify-center mx-auto">
            <HandoverLogo size="lg" />
          </div>

          <div className="space-y-1">
            <h1 className="text-xl font-bold text-slate-900">Handover Academic OS</h1>
            <p className="text-xs text-slate-500">
              Sign in to access your Faculty or Student portal, or create a student account.
            </p>
          </div>

          {sessionExpiredMessage && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-800 flex items-start gap-2 text-left">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>{sessionExpiredMessage}</span>
            </div>
          )}

          <div className="space-y-2.5">
            <Link to="/auth" search={{ tab: "signin" }} className="w-full block">
              <Button className="w-full bg-[#8FD9FB] hover:bg-[#70CCF7] text-[#0B192C] border border-[#6BC8F5]/70 text-xs h-10 font-semibold justify-between px-4 shadow-xs">
                <div className="flex items-center gap-2">
                  <LogIn className="w-4 h-4" />
                  <span>Sign In to Your Account</span>
                </div>
                <ArrowRight className="w-4 h-4" />
              </Button>
            </Link>

            <Link to="/auth" search={{ tab: "signup", role: "student" }} className="w-full block">
              <Button
                variant="outline"
                className="w-full border-slate-200 text-slate-800 hover:bg-slate-50 text-xs h-10 font-semibold justify-between px-4"
              >
                <div className="flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-emerald-600" />
                  <span>Register as Student</span>
                </div>
                <ArrowRight className="w-4 h-4 text-slate-400" />
              </Button>
            </Link>
          </div>

          <div className="pt-2 border-t border-slate-100">
            <Link
              to="/"
              className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-800 font-medium"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Handover Home</span>
            </Link>
          </div>
        </div>
      </main>
    );
  }

  // Authenticated (Admin, Teacher, or Student): Render the unified role-appropriate workspace
  return <AppLayout />;
}
