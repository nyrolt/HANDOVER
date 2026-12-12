import React, { useEffect, useState, useCallback } from "react";
import { Link } from "@tanstack/react-router";
import {
  ShieldCheck,
  FolderLock,
  Upload,
  FileText,
  Plus,
  Lock,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  ArrowLeft,
} from "lucide-react";
import { api } from "@/services/api";
import "@/styles/executive-theme.css";

interface ScannerSubject {
  id: string;
  name: string;
  description: string;
  documentCount: number;
  createdAt: string;
}

interface ScannerDocument {
  id: string;
  subjectId: string;
  originalFilename: string;
  detectedMime: string;
  fileSize: number;
  checksumSha256: string;
  extractedPreview: string;
  summary: string;
  keyPoints: string[];
  tags: string[];
  forensicsVerdict: string;
  encryptedAtRest: boolean;
  createdAt: string;
}

const PRESET_SUBJECTS = ["Mathematics", "Physics", "History", "Legal", "Finance"];

export function SubjectDocumentScanner() {
  const [subjects, setSubjects] = useState<ScannerSubject[]>([]);
  const [activeSubjectId, setActiveSubjectId] = useState<string>("");
  const [documents, setDocuments] = useState<ScannerDocument[]>([]);
  const [loadingSubjects, setLoadingSubjects] = useState(true);
  const [loadingDocs, setLoadingDocs] = useState(false);

  const [newSubjectName, setNewSubjectName] = useState("");
  const [newSubjectDesc, setNewSubjectDesc] = useState("");
  const [creatingSubject, setCreatingSubject] = useState(false);

  const [selectedFile, setSelectedFile] = useState<{ name: string; base64: string } | null>(null);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const fetchSubjects = useCallback(async () => {
    setLoadingSubjects(true);
    const res = await api.get<ScannerSubject[]>("/api/scanner/subjects");
    if (res.success && res.data) {
      setSubjects(res.data);
      setActiveSubjectId((prev) => prev || res.data?.[0]?.id || "");
    } else if (!res.success) {
      setError(res.error || "Failed to load isolated subject workspaces.");
    }
    setLoadingSubjects(false);
  }, []);

  const fetchDocuments = useCallback(async (subjectId: string) => {
    if (!subjectId) {
      setDocuments([]);
      return;
    }
    setLoadingDocs(true);
    const res = await api.get<ScannerDocument[]>(`/api/scanner/subjects/${subjectId}/documents`);
    if (res.success && res.data) {
      setDocuments(res.data);
    }
    setLoadingDocs(false);
  }, []);

  useEffect(() => {
    void fetchSubjects();
  }, [fetchSubjects]);

  useEffect(() => {
    if (activeSubjectId) {
      void fetchDocuments(activeSubjectId);
    }
  }, [activeSubjectId, fetchDocuments]);

  const handleCreateSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSubjectName.trim()) return;
    setCreatingSubject(true);
    setError(null);
    const res = await api.post<ScannerSubject>("/api/scanner/subjects", {
      name: newSubjectName.trim(),
      description: newSubjectDesc.trim(),
    });
    setCreatingSubject(false);
    if (!res.success || !res.data) {
      setError(res.error || "Unable to create subject workspace.");
      return;
    }
    setNewSubjectName("");
    setNewSubjectDesc("");
    setActiveSubjectId(res.data.id);
    await fetchSubjects();
  };

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setError(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError("Maximum document size is 10 MB.");
      setSelectedFile(null);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setSelectedFile({ name: file.name, base64: reader.result });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleScanUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSubjectId || !selectedFile) return;
    setScanning(true);
    setError(null);
    setStatusMessage(null);
    const res = await api.post<ScannerDocument>(`/api/scanner/subjects/${activeSubjectId}/scan`, {
      filename: selectedFile.name,
      contentBase64: selectedFile.base64,
    });
    setScanning(false);
    if (!res.success || !res.data) {
      setError(res.error || "Document scan rejected by security validation.");
      return;
    }
    setSelectedFile(null);
    setStatusMessage(
      `Scanned "${res.data.originalFilename}" — Verdict: ${res.data.forensicsVerdict} (Encrypted at rest with AES-256-GCM).`,
    );
    await fetchDocuments(activeSubjectId);
    await fetchSubjects();
  };

  const activeSubject = subjects.find((s) => s.id === activeSubjectId) || null;

  return (
    <div className="exec-canvas min-h-screen flex flex-col">
      <header className="exec-header px-6 py-4">
        <div className="mx-auto max-w-7xl flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <ShieldCheck className="h-6 w-6 exec-icon-gold" />
            <div>
              <h1 className="text-lg font-bold tracking-tight">
                AI Subject Document Scanning Agent
              </h1>
              <p className="text-xs opacity-80">
                5-Phase Firewall · AES-256-GCM At-Rest Vault · Strict Subject Isolation
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <Link
              to="/dashboard"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-white/30 text-white hover:bg-white/10 font-semibold transition-colors"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Dashboard
            </Link>
            <span className="exec-badge-plum px-2.5 py-1 rounded font-semibold">RLS Enforced</span>
            <span className="exec-badge-gold px-2.5 py-1 rounded font-semibold">
              {subjects.length} Workspaces
            </span>
          </div>
        </div>
      </header>
      <div className="exec-accent-bar" />

      <main className="mx-auto w-full max-w-7xl flex-1 px-6 py-8 grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Left Subject Isolation Rail */}
        <aside className="lg:col-span-4 space-y-6">
          <section className="exec-card rounded-lg p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold uppercase tracking-wider flex items-center gap-2">
                <FolderLock className="h-4 w-4 exec-icon-plum" />
                Isolated Subjects
              </h2>
            </div>

            {loadingSubjects ? (
              <p role="status" aria-live="polite" className="text-xs opacity-70">
                Loading workspaces...
              </p>
            ) : subjects.length === 0 ? (
              <p className="text-xs opacity-70">
                Create your first subject workspace below to isolate scanned documents.
              </p>
            ) : (
              <div className="space-y-2" role="group" aria-label="Isolated subject workspaces">
                {subjects.map((subj) => {
                  const isActive = subj.id === activeSubjectId;
                  return (
                    <button
                      key={subj.id}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => setActiveSubjectId(subj.id)}
                      className={`w-full text-left px-3.5 py-2.5 rounded-md border transition-all flex items-center justify-between ${
                        isActive
                          ? "exec-nav-active border-transparent"
                          : "bg-transparent border-black/20 hover:border-black"
                      }`}
                    >
                      <span className="text-sm font-semibold truncate">{subj.name}</span>
                      <span
                        className={`text-xs px-2 py-0.5 rounded font-semibold ${
                          isActive ? "exec-badge-gold" : "border border-black/30"
                        }`}
                      >
                        {subj.documentCount}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          <form onSubmit={handleCreateSubject} className="exec-card rounded-lg p-5 space-y-3">
            <h3 className="text-sm font-bold uppercase tracking-wider flex items-center gap-2">
              <Plus className="h-4 w-4 exec-icon-plum" />
              Create Subject Workspace
            </h3>
            <div className="flex flex-wrap gap-1.5">
              {PRESET_SUBJECTS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setNewSubjectName(preset)}
                  className="exec-btn-ghost text-xs px-2 py-0.5 rounded hover:opacity-80"
                >
                  {preset}
                </button>
              ))}
            </div>
            <div className="space-y-1">
              <label htmlFor="scanner-subject-name" className="block text-xs font-semibold">
                Subject Name
              </label>
              <input
                id="scanner-subject-name"
                type="text"
                value={newSubjectName}
                onChange={(e) => setNewSubjectName(e.target.value)}
                placeholder="Subject name (e.g., Legal, Physics)"
                className="exec-input w-full rounded px-3 py-2 text-sm"
                required
                minLength={2}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="scanner-subject-desc" className="block text-xs font-semibold">
                Scope / Notes (optional)
              </label>
              <input
                id="scanner-subject-desc"
                type="text"
                value={newSubjectDesc}
                onChange={(e) => setNewSubjectDesc(e.target.value)}
                placeholder="Scope / notes (optional)"
                className="exec-input w-full rounded px-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={creatingSubject}
              className="exec-btn-secondary w-full rounded px-4 py-2 text-sm disabled:opacity-50"
            >
              {creatingSubject ? "Creating Workspace..." : "Create Isolated Subject"}
            </button>
          </form>
        </aside>

        {/* Right Processing Pipeline & Results */}
        <section className="lg:col-span-8 space-y-6">
          {error && (
            <div
              role="alert"
              className="rounded-lg border-2 border-black bg-white p-4 text-sm flex items-start gap-2.5"
            >
              <AlertTriangle className="h-5 w-5 shrink-0 exec-icon-plum" aria-hidden="true" />
              <span className="font-medium">{error}</span>
            </div>
          )}

          {statusMessage && (
            <div
              role="status"
              aria-live="polite"
              className="exec-badge-gold rounded-lg border-2 border-black p-4 text-sm flex items-start gap-2.5"
            >
              <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
              <span className="font-semibold">{statusMessage}</span>
            </div>
          )}

          <form onSubmit={handleScanUpload} className="exec-card rounded-lg p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold flex items-center gap-2">
                  <Sparkles className="h-5 w-5 exec-icon-plum" />
                  {activeSubject
                    ? `Scan into: ${activeSubject.name}`
                    : "Select or Create a Subject First"}
                </h2>
                <p className="text-xs opacity-75 mt-0.5">
                  Magic-byte validated (PDF, DOCX, PNG, JPEG, TXT · max 10 MB). HTML/SVG & spoofed
                  MIME types are automatically rejected.
                </p>
              </div>
            </div>

            <div className="rounded-md border-2 border-dashed border-black p-5 flex flex-col sm:flex-row items-center justify-between gap-4">
              <label className="flex items-center gap-3 cursor-pointer text-sm font-medium">
                <Upload className="h-5 w-5 exec-icon-plum" />
                <span>{selectedFile ? selectedFile.name : "Choose document to scan..."}</span>
                <input
                  type="file"
                  accept=".pdf,.docx,.png,.jpg,.jpeg,.txt"
                  onChange={handleFilePick}
                  className="sr-only"
                />
              </label>
              <button
                type="submit"
                disabled={!activeSubjectId || !selectedFile || scanning}
                className="exec-btn-primary rounded px-5 py-2 text-sm disabled:opacity-40"
              >
                {scanning ? "Scanning & Encrypting..." : "Scan & Analyze Document"}
              </button>
            </div>
          </form>

          <div className="space-y-4">
            <h3 className="text-sm font-bold uppercase tracking-wider flex items-center gap-2">
              <FileText className="h-4 w-4 exec-icon-plum" />
              Indexed Documents {activeSubject ? `— ${activeSubject.name}` : ""}
            </h3>

            {loadingDocs ? (
              <p role="status" aria-live="polite" className="text-sm opacity-70">
                Decrypting subject documents...
              </p>
            ) : documents.length === 0 ? (
              <div className="exec-card rounded-lg p-8 text-center text-sm opacity-75">
                No documents scanned into this subject workspace yet.
              </div>
            ) : (
              documents.map((doc) => (
                <article key={doc.id} className="exec-card rounded-lg p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-black/15 pb-3">
                    <div>
                      <h4 className="font-bold text-base">{doc.originalFilename}</h4>
                      <p className="text-xs opacity-70">
                        {doc.detectedMime} · {(doc.fileSize / 1024).toFixed(1)} KB · SHA-256:{" "}
                        {doc.checksumSha256.slice(0, 14)}…
                      </p>
                    </div>
                    <div className="flex items-center gap-2 text-xs">
                      <span className="exec-badge-plum px-2 py-0.5 rounded font-semibold inline-flex items-center gap-1">
                        <Lock className="h-3 w-3" /> AES-256-GCM
                      </span>
                      <span className="exec-badge-gold px-2 py-0.5 rounded font-semibold">
                        {doc.forensicsVerdict}
                      </span>
                    </div>
                  </div>

                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider opacity-70 mb-1">
                      Executive Summary
                    </p>
                    <p className="text-sm leading-relaxed">{doc.summary}</p>
                  </div>

                  {doc.keyPoints.length > 0 && (
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider opacity-70 mb-1">
                        Key Points
                      </p>
                      <ul className="list-disc pl-5 text-sm space-y-1">
                        {doc.keyPoints.map((pt, i) => (
                          <li key={i}>{pt}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {doc.tags.map((tag) => (
                      <span
                        key={tag}
                        className="text-xs font-semibold px-2.5 py-0.5 rounded border border-black"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                </article>
              ))
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
