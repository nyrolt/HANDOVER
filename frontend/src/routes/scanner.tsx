import { createFileRoute, Link } from "@tanstack/react-router";
import { ShieldCheck } from "lucide-react";
import { useAuth } from "@/services/auth";
import { SubjectDocumentScanner } from "@/components/scanner/SubjectDocumentScanner";
import "@/styles/executive-theme.css";

export const Route = createFileRoute("/scanner")({
  component: ScannerRoutePage,
});

function ScannerRoutePage() {
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return <div className="exec-canvas p-8 text-sm">Verifying secure session...</div>;
  }

  if (!user) {
    return (
      <div className="exec-canvas min-h-screen flex items-center justify-center p-6">
        <div className="exec-card max-w-md w-full rounded-lg p-8 text-center space-y-4">
          <ShieldCheck className="mx-auto h-10 w-10" style={{ color: "rgb(134, 83, 140)" }} />
          <h1 className="text-xl font-bold">Authentication Required</h1>
          <p className="text-sm opacity-80">
            Sign in to access your subject-isolated AI Document Scanning workspaces.
          </p>
          <Link to="/auth" className="exec-btn-primary inline-block rounded px-5 py-2 text-sm">
            Sign In
          </Link>
        </div>
      </div>
    );
  }

  return <SubjectDocumentScanner />;
}
