import React, { useEffect, useState, useCallback } from "react";
import {
  FolderLock,
  Upload,
  FileText,
  Plus,
  Lock,
  ScanText,
  CheckCircle2,
  AlertTriangle,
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
      `Scanned "${res.data.originalFilename}" — verdict ${res.data.forensicsVerdict}, encrypted at rest with AES-256-GCM.`,
    );
    await fetchDocuments(activeSubjectId);
    await fetchSubjects();
  };

  const activeSubject = subjects.find((s) => s.id === activeSubjectId) || null;

  return (
    <div className="exec-canvas min-h-screen flex flex-col">
      <header className="exec-header px-6 h-14 flex items-center">
        <div className="mx-auto w-full max-w-[1440px] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <ScanText className="h-4 w-4 text-[#525252]" strokeWidth={1.5} />
            <h1 className="text-sm font-medium text-[#171717]">Subject document scanner</h1>
          </div>
          <div className="flex items-center gap-4 text-xs text-[#737373] font-mono tabular-nums">
            <span>AES-256-GCM</span>
            <span>{subjects.length} subjects</span>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1440px] flex-1 px-6 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Subject Isolation Rail */}
        <aside className="lg:col-span-4 space-y-6">
          <section className="exec-card p-5 space-y-4">
            <div className="flex items-center gap-2">
              <FolderLock className="h-4 w-4 text-[#737373]" strokeWidth={1.5} />
              <h2 className="text-sm font-medium text-[#171717]">Isolated subjects</h2>
            </div>

            {loadingSubjects ? (
              <p className="text-xs text-[#737373]">Loading workspaces</p>
            ) : subjects.length === 0 ? (
              <p className="text-xs text-[#737373]">
                Create a subject workspace below to isolate scanned documents.
              </p>
            ) : (
              <div className="space-y-1">
                {subjects.map((subj) => {
                  const isActive = subj.id === activeSubjectId;
                  return (
                    <button
                      key={subj.id}
                      type="button"
                      onClick={() => setActiveSubjectId(subj.id)}
                      className={`w-full h-9 text-left px-3 rounded-lg transition-colors flex items-center justify-between text-sm ${
                        isActive
                          ? "exec-nav-active"
                          : "bg-transparent text-[#525252] hover:text-[#171717] hover:bg-[#fafafa]"
                      }`}
                    >
                      <span className="truncate">{subj.name}</span>
                      <span className="text-xs font-mono text-[#737373] tabular-nums">
                        {subj.documentCount}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          <form onSubmit={handleCreateSubject} className="exec-card p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Plus className="h-4 w-4 text-[#737373]" strokeWidth={1.5} />
              <h3 className="text-sm font-medium text-[#171717]">New subject</h3>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {PRESET_SUBJECTS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setNewSubjectName(preset)}
                  className="exec-btn-ghost text-xs px-2 py-1"
                >
                  {preset}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={newSubjectName}
              onChange={(e) => setNewSubjectName(e.target.value)}
              placeholder="Subject name"
              className="exec-input w-full h-9 px-3 text-sm"
              required
              minLength={2}
            />
            <input
              type="text"
              value={newSubjectDesc}
              onChange={(e) => setNewSubjectDesc(e.target.value)}
              placeholder="Notes (optional)"
              className="exec-input w-full h-9 px-3 text-sm"
            />
            <button
              type="submit"
              disabled={creatingSubject}
              className="exec-btn-secondary w-full h-9 px-4 text-sm disabled:opacity-50"
            >
              {creatingSubject ? "Creating" : "Create subject"}
            </button>
          </form>
        </aside>

        {/* Right Processing Pipeline & Results */}
        <section className="lg:col-span-8 space-y-6">
          {error && (
            <div className="exec-card p-4 text-sm text-[#dc2626] flex items-start gap-2.5">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" strokeWidth={1.5} />
              <span>{error}</span>
            </div>
          )}

          {statusMessage && (
            <div className="exec-card p-4 text-sm text-[#171717] flex items-start gap-2.5">
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-[#6f3f75]" strokeWidth={1.5} />
              <span>{statusMessage}</span>
            </div>
          )}

          <form onSubmit={handleScanUpload} className="exec-card p-6 space-y-4">
            <div>
              <h2 className="text-base font-medium text-[#171717]">
                {activeSubject ? `Scan into ${activeSubject.name}` : "Select or create a subject"}
              </h2>
              <p className="text-xs text-[#737373] mt-1">
                Magic-byte validated PDF, DOCX, PNG, JPEG, or TXT up to 10 MB.
              </p>
            </div>

            <div className="rounded-lg border border-dashed border-[#171717]/20 p-5 flex flex-col sm:flex-row items-center justify-between gap-4 bg-[#fafafa]">
              <label className="flex items-center gap-2.5 cursor-pointer text-sm text-[#525252] hover:text-[#171717]">
                <Upload className="h-4 w-4 text-[#737373]" strokeWidth={1.5} />
                <span>{selectedFile ? selectedFile.name : "Choose document"}</span>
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
                className="exec-btn-primary h-9 px-4 text-sm disabled:opacity-40"
              >
                {scanning ? "Scanning" : "Scan document"}
              </button>
            </div>
          </form>

          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-[#737373]" strokeWidth={1.5} />
              <h3 className="text-sm font-medium text-[#171717]">
                Indexed documents{activeSubject ? ` · ${activeSubject.name}` : ""}
              </h3>
            </div>

            {loadingDocs ? (
              <p className="text-sm text-[#737373]">Loading documents</p>
            ) : documents.length === 0 ? (
              <div className="exec-card p-8 text-center text-sm text-[#737373]">
                No documents scanned into this subject yet.
              </div>
            ) : (
              documents.map((doc) => (
                <article key={doc.id} className="exec-card p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#171717]/8 pb-3">
                    <div>
                      <h4 className="font-medium text-sm text-[#171717]">{doc.originalFilename}</h4>
                      <p className="text-xs text-[#737373] font-mono tabular-nums mt-0.5">
                        {doc.detectedMime} · {(doc.fileSize / 1024).toFixed(1)} KB ·{" "}
                        {doc.checksumSha256.slice(0, 12)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 text-xs">
                      <span className="exec-badge-plum px-2 py-0.5 rounded font-medium inline-flex items-center gap-1">
                        <Lock className="h-3 w-3" strokeWidth={1.5} /> Encrypted
                      </span>
                      <span className="exec-badge-gold px-2 py-0.5 rounded font-mono font-medium">
                        {doc.forensicsVerdict}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <p className="text-xs text-[#737373]">Summary</p>
                    <p className="text-sm text-[#171717] leading-6">{doc.summary}</p>
                  </div>

                  {doc.keyPoints.length > 0 && (
                    <div className="space-y-1">
                      <p className="text-xs text-[#737373]">Key points</p>
                      <ul className="list-disc pl-5 text-sm text-[#525252] space-y-1">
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
                        className="text-xs font-mono text-[#525252] px-2 py-0.5 rounded border border-[#171717]/10 bg-[#fafafa]"
                      >
                        {tag}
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
