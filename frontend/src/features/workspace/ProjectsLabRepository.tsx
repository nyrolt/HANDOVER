import React, { useCallback, useEffect, useState } from "react";
import {
  FolderKanban,
  FileCode2,
  Plus,
  Search,
  ExternalLink,
  Download,
  Trash2,
  AlertCircle,
  CheckCircle2,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { PageHeader } from "@/components/common/PageHeader";
import { fileToBase64, workspaceApi } from "@/services/workspaceApi";
import type { LabDocumentCategory, LabDocumentDTO, WorkspaceProjectDTO } from "@handover/shared";

const LAB_CATEGORIES: LabDocumentCategory[] = [
  "Lab Manual",
  "Practical Assignment",
  "Lab Record",
  "Reference PDF",
  "Programming Exercise",
  "Source Code",
  "Experiment Documentation",
  "Course Document",
];

interface ProjectsLabRepositoryProps {
  currentUserId: string;
}

export function ProjectsLabRepository({ currentUserId }: ProjectsLabRepositoryProps) {
  const [activeTab, setActiveTab] = useState<"projects" | "lab">("projects");
  const [projects, setProjects] = useState<WorkspaceProjectDTO[]>([]);
  const [labDocs, setLabDocs] = useState<LabDocumentDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [projSearch, setProjSearch] = useState("");
  const [projTech, setProjTech] = useState("");
  const [labSearch, setLabSearch] = useState("");
  const [labCategory, setLabCategory] = useState("");

  const [debouncedProjSearch, setDebouncedProjSearch] = useState("");
  const [debouncedProjTech, setDebouncedProjTech] = useState("");
  const [debouncedLabSearch, setDebouncedLabSearch] = useState("");

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedProjSearch(projSearch.trim());
      setDebouncedProjTech(projTech.trim());
    }, 250);
    return () => clearTimeout(t);
  }, [projSearch, projTech]);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedLabSearch(labSearch.trim());
    }, 250);
    return () => clearTimeout(t);
  }, [labSearch]);

  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [labModalOpen, setLabModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{
    type: "project" | "lab";
    id: string;
    title: string;
  } | null>(null);

  // Project form state
  const [pTitle, setPTitle] = useState("");
  const [pShort, setPShort] = useState("");
  const [pDetailed, setPDetailed] = useState("");
  const [pCategory, setPCategory] = useState("Software");
  const [pSubject, setPSubject] = useState("");
  const [pSemester, setPSemester] = useState("");
  const [pTechs, setPTechs] = useState("");
  const [pSkills, setPSkills] = useState("");
  const [pGithub, setPGithub] = useState("");
  const [pLive, setPLive] = useState("");
  const [pVisibility, setPVisibility] = useState<"private" | "section" | "course" | "institution">(
    "institution",
  );
  const [pFile, setPFile] = useState<File | null>(null);

  // Lab doc form state
  const [lTitle, setLTitle] = useState("");
  const [lDesc, setLDesc] = useState("");
  const [lSubject, setLSubject] = useState("");
  const [lSemester, setLSemester] = useState("");
  const [lExpNo, setLExpNo] = useState("");
  const [lCat, setLCat] = useState<LabDocumentCategory>("Lab Manual");
  const [lVisibility, setLVisibility] = useState<"private" | "section" | "course" | "institution">(
    "institution",
  );
  const [lFile, setLFile] = useState<File | null>(null);

  const loadProjects = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const pRes = await workspaceApi.listProjects({
        search: debouncedProjSearch || undefined,
        technology: debouncedProjTech || undefined,
      });
      if (!pRes.success || !pRes.data) throw new Error(pRes.error || "Failed to load projects");
      setProjects(pRes.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load projects");
    } finally {
      setLoading(false);
    }
  }, [debouncedProjSearch, debouncedProjTech]);

  const loadLabDocs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const lRes = await workspaceApi.listLabDocuments({
        search: debouncedLabSearch || undefined,
        category: labCategory || undefined,
      });
      if (!lRes.success || !lRes.data)
        throw new Error(lRes.error || "Failed to load lab repository");
      setLabDocs(lRes.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load lab repository");
    } finally {
      setLoading(false);
    }
  }, [debouncedLabSearch, labCategory]);

  const loadAll = useCallback(async () => {
    await Promise.all([loadProjects(), loadLabDocs()]);
  }, [loadProjects, loadLabDocs]);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  useEffect(() => {
    void loadLabDocs();
  }, [loadLabDocs]);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const payload: Record<string, unknown> = {
        title: pTitle.trim(),
        shortDescription: pShort.trim(),
        detailedDescription: pDetailed.trim(),
        category: pCategory.trim() || "Software",
        subject: pSubject.trim(),
        semester: pSemester.trim(),
        technologies: pTechs
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
        skills: pSkills
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        githubUrl: pGithub.trim() || undefined,
        liveUrl: pLive.trim() || undefined,
        visibility: pVisibility,
      };
      if (pFile) {
        payload.attachmentFilename = pFile.name;
        payload.attachmentBase64 = await fileToBase64(pFile);
      }
      const res = await workspaceApi.createProject(payload);
      if (!res.success) throw new Error(res.error || "Could not publish project");
      setProjectModalOpen(false);
      setPTitle("");
      setPShort("");
      setPDetailed("");
      setPSubject("");
      setPSemester("");
      setPTechs("");
      setPSkills("");
      setPGithub("");
      setPLive("");
      setPFile(null);
      setNotice("Academic project published.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not publish project");
    } finally {
      setSaving(false);
    }
  };

  const handleCreateLabDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lFile) {
      setError("Please select a file to upload.");
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await workspaceApi.createLabDocument({
        title: lTitle.trim(),
        description: lDesc.trim(),
        subject: lSubject.trim(),
        semester: lSemester.trim(),
        experimentNumber: lExpNo.trim() || undefined,
        category: lCat,
        visibility: lVisibility,
        filename: lFile.name,
        fileBase64: await fileToBase64(lFile),
      });
      if (!res.success) throw new Error(res.error || "Could not upload lab document");
      setLabModalOpen(false);
      setLTitle("");
      setLDesc("");
      setLSubject("");
      setLSemester("");
      setLExpNo("");
      setLFile(null);
      setNotice("Lab document uploaded to repository.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not upload lab document");
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setSaving(true);
    try {
      const res =
        pendingDelete.type === "project"
          ? await workspaceApi.deleteProject(pendingDelete.id)
          : await workspaceApi.deleteLabDocument(pendingDelete.id);
      if (!res.success) {
        setError(res.error || "Failed to delete item");
        return;
      }
      setNotice(pendingDelete.type === "project" ? "Project removed." : "Lab document removed.");
      setPendingDelete(null);
      await loadAll();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        icon={<FolderKanban className="w-5 h-5" />}
        title="Projects & Lab Repository"
        description="Document and showcase your software projects and share course documents in the Lab Repository."
        actions={
          <Button
            onClick={() =>
              activeTab === "projects" ? setProjectModalOpen(true) : setLabModalOpen(true)
            }
            className="bg-[#1E88E5] hover:bg-[#2196F3] text-white text-xs font-semibold h-9 px-4 rounded-lg"
          >
            <Plus className="w-4 h-4 mr-1.5" />
            {activeTab === "projects" ? "Add Project" : "Upload Lab Document"}
          </Button>
        }
      />

      <div className="flex items-center gap-2 border-b border-slate-200 pb-2.5">
        <button
          type="button"
          onClick={() => setActiveTab("projects")}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            activeTab === "projects"
              ? "bg-[#D9F2FF] text-[#1E88E5] border border-[#4FC3F7]/60"
              : "text-[#1A2B4C] hover:bg-white border border-transparent"
          }`}
        >
          <FolderKanban className="w-3.5 h-3.5" />
          Projects ({projects.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("lab")}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
            activeTab === "lab"
              ? "bg-[#D9F2FF] text-[#1E88E5] border border-[#4FC3F7]/60"
              : "text-[#1A2B4C] hover:bg-white border border-transparent"
          }`}
        >
          <FileCode2 className="w-3.5 h-3.5" />
          Lab Repository ({labDocs.length})
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3 text-xs text-rose-700 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{error}</span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadAll()}
            className="h-7 px-2.5 text-xs border-rose-300 text-rose-700 hover:bg-rose-100 shrink-0"
          >
            Retry
          </Button>
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 text-xs text-emerald-700 flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {activeTab === "projects" ? (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200/90 rounded-2xl p-4 shadow-xs grid grid-cols-1 md:grid-cols-2 gap-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="search"
                aria-label="Search projects"
                value={projSearch}
                onChange={(e) => setProjSearch(e.target.value)}
                placeholder="Search projects by title or course..."
                className="w-full h-9 pl-9 pr-3 text-xs bg-[#F0F6FC] border border-slate-200 rounded-lg text-[#1A2B4C] focus:bg-white focus:outline-none focus:border-[#4FC3F7] focus:ring-2 focus:ring-[#29B6F6]/25"
              />
            </div>
            <input
              type="text"
              aria-label="Filter by technology"
              value={projTech}
              onChange={(e) => setProjTech(e.target.value)}
              placeholder="Filter by technology (e.g. React, Python)..."
              className="w-full h-9 px-3 text-xs bg-[#F0F6FC] border border-slate-200 rounded-lg text-[#1A2B4C] focus:bg-white focus:outline-none focus:border-[#4FC3F7] focus:ring-2 focus:ring-[#29B6F6]/25"
            />
          </div>

          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[1, 2].map((i) => (
                <div
                  key={i}
                  className="bg-white border border-slate-200/90 rounded-xl p-5 animate-pulse space-y-3"
                >
                  <div className="h-4 bg-[#E1F0FF] rounded w-2/3" />
                  <div className="h-3 bg-[#F0F6FC] rounded w-full" />
                  <div className="h-3 bg-[#F0F6FC] rounded w-1/2" />
                </div>
              ))}
            </div>
          ) : projects.length === 0 ? (
            <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-10 text-center space-y-3 shadow-xs">
              <div className="w-11 h-11 rounded-xl bg-[#E1F0FF] border border-[#4FC3F7]/40 flex items-center justify-center mx-auto text-[#1E88E5]">
                <FolderKanban className="w-5 h-5" />
              </div>
              <h3 className="text-sm font-semibold text-[#1A2B4C]">No academic projects yet</h3>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                Publish course projects, capstone prototypes, or research software to build your
                portfolio.
              </p>
              <Button
                onClick={() => setProjectModalOpen(true)}
                className="bg-[#1E88E5] hover:bg-[#2196F3] text-white text-xs font-semibold h-9 px-4 rounded-lg"
              >
                <Plus className="w-4 h-4 mr-1.5" />
                Add project
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {projects.map((p) => (
                <div
                  key={p.id}
                  className="bg-white border border-slate-200/90 hover:border-[#4FC3F7] rounded-xl p-5 shadow-xs transition-colors flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap gap-1.5 mb-1.5">
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#E1F0FF] text-[#1E88E5] border border-[#4FC3F7]/40">
                            {p.category}
                          </span>
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#F0F6FC] text-[#1A2B4C] border border-slate-200/80">
                            {p.subject}
                          </span>
                        </div>
                        <h3 className="text-sm font-bold text-[#1A2B4C]">{p.title}</h3>
                      </div>
                      {p.ownerUserId === currentUserId && (
                        <button
                          type="button"
                          aria-label={`Delete ${p.title}`}
                          onClick={() =>
                            setPendingDelete({ type: "project", id: p.id, title: p.title })
                          }
                          className="p-1.5 rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">{p.shortDescription}</p>
                    {p.technologies.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {p.technologies.map((tech) => (
                          <span
                            key={tech}
                            className="text-[10px] px-2 py-0.5 rounded bg-[#F0F6FC] text-[#1A2B4C] border border-slate-200/60 font-medium"
                          >
                            {tech}
                          </span>
                        ))}
                      </div>
                    )}
                    {p.contributors.length > 0 && (
                      <p className="text-[11px] text-slate-500 flex items-center gap-1">
                        <Users className="w-3.5 h-3.5 text-[#1E88E5]" />
                        {p.contributors.map((c) => c.displayName).join(", ")}
                      </p>
                    )}
                  </div>
                  <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-[11px]">
                    <span className="text-slate-500">By {p.ownerName}</span>
                    <div className="flex items-center gap-3">
                      {p.githubUrl && (
                        <a
                          href={p.githubUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[#1E88E5] hover:text-[#2196F3] hover:underline font-medium"
                        >
                          <ExternalLink className="w-3.5 h-3.5" /> GitHub
                        </a>
                      )}
                      {p.liveUrl && (
                        <a
                          href={p.liveUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-emerald-700 hover:underline font-medium"
                        >
                          <ExternalLink className="w-3.5 h-3.5" /> Demo
                        </a>
                      )}
                      {p.hasAttachment && (
                        <a
                          href={workspaceApi.projectDownloadUrl(p.id)}
                          className="inline-flex items-center gap-1 text-[#1E88E5] bg-[#E1F0FF] hover:bg-[#D9F2FF] border border-[#4FC3F7]/50 px-2.5 py-1 rounded-lg font-semibold"
                        >
                          <Download className="w-3.5 h-3.5" /> File
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200/90 rounded-2xl p-4 shadow-xs grid grid-cols-1 md:grid-cols-2 gap-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="search"
                aria-label="Search lab documents"
                value={labSearch}
                onChange={(e) => setLabSearch(e.target.value)}
                placeholder="Search lab manuals, records, or experiments..."
                className="w-full h-9 pl-9 pr-3 text-xs bg-[#F0F6FC] border border-slate-200 rounded-lg text-[#1A2B4C] focus:bg-white focus:outline-none focus:border-[#4FC3F7] focus:ring-2 focus:ring-[#29B6F6]/25"
              />
            </div>
            <select
              aria-label="Filter lab documents by category"
              value={labCategory}
              onChange={(e) => setLabCategory(e.target.value)}
              className="w-full h-9 px-2.5 text-xs bg-[#F0F6FC] border border-slate-200 rounded-lg text-[#1A2B4C] focus:bg-white focus:outline-none focus:border-[#4FC3F7]"
            >
              <option value="">All lab categories</option>
              {LAB_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          {loading ? (
            <div className="space-y-2.5">
              {[1, 2].map((i) => (
                <div
                  key={i}
                  className="bg-white border border-slate-200/90 rounded-xl p-4 animate-pulse space-y-2"
                >
                  <div className="h-4 bg-[#E1F0FF] rounded w-1/2" />
                  <div className="h-3 bg-[#F0F6FC] rounded w-3/4" />
                </div>
              ))}
            </div>
          ) : labDocs.length === 0 ? (
            <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-10 text-center space-y-3 shadow-xs">
              <div className="w-11 h-11 rounded-xl bg-[#E1F0FF] border border-[#4FC3F7]/40 flex items-center justify-center mx-auto text-[#1E88E5]">
                <FileCode2 className="w-5 h-5" />
              </div>
              <h3 className="text-sm font-semibold text-[#1A2B4C]">No lab documents yet</h3>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                Upload lab manuals, practical assignments, records, or reference PDFs for your
                course.
              </p>
              <Button
                onClick={() => setLabModalOpen(true)}
                className="bg-[#1E88E5] hover:bg-[#2196F3] text-white text-xs font-semibold h-9 px-4 rounded-lg"
              >
                <Plus className="w-4 h-4 mr-1.5" />
                Upload Lab Document
              </Button>
            </div>
          ) : (
            <div className="space-y-2.5">
              {labDocs.map((doc) => (
                <div
                  key={doc.id}
                  className="bg-white border border-slate-200/90 hover:border-[#4FC3F7] rounded-xl p-4 shadow-xs transition-colors flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#E1F0FF] text-[#1E88E5] border border-[#4FC3F7]/40">
                        {doc.category}
                      </span>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#F0F6FC] text-[#1A2B4C] border border-slate-200/80">
                        {doc.subject}
                      </span>
                      {doc.experimentNumber && (
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                          Exp #{doc.experimentNumber}
                        </span>
                      )}
                    </div>
                    <h4 className="text-sm font-bold text-[#1A2B4C]">{doc.title}</h4>
                    {doc.description && <p className="text-xs text-slate-600">{doc.description}</p>}
                    <p className="text-[11px] text-slate-400">
                      {doc.originalFilename} · {(doc.fileSize / 1024).toFixed(1)} KB · Uploaded by{" "}
                      {doc.ownerName}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <a
                      href={workspaceApi.labDocumentDownloadUrl(doc.id)}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1E88E5] bg-[#E1F0FF] hover:bg-[#D9F2FF] border border-[#4FC3F7]/50 px-3 py-1.5 rounded-lg transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download
                    </a>
                    {doc.ownerUserId === currentUserId && (
                      <button
                        type="button"
                        aria-label={`Delete ${doc.title}`}
                        onClick={() =>
                          setPendingDelete({ type: "lab", id: doc.id, title: doc.title })
                        }
                        className="p-2 rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <Dialog open={projectModalOpen} onOpenChange={setProjectModalOpen}>
        <DialogContent className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-6 max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-[#1A2B4C]">
              Add Academic Project
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Document your coursework project, technologies, repository links, and deliverables.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateProject} className="space-y-3 mt-2">
            <div>
              <label
                htmlFor="proj-title"
                className="block text-xs font-semibold text-[#1A2B4C] mb-1"
              >
                Project Title
              </label>
              <input
                id="proj-title"
                required
                placeholder="Project title"
                value={pTitle}
                onChange={(e) => setPTitle(e.target.value)}
                className="w-full h-9 px-3 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
              />
            </div>
            <div>
              <label
                htmlFor="proj-short"
                className="block text-xs font-semibold text-[#1A2B4C] mb-1"
              >
                Short Summary
              </label>
              <input
                id="proj-short"
                required
                placeholder="Short summary"
                value={pShort}
                onChange={(e) => setPShort(e.target.value)}
                className="w-full h-9 px-3 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
              />
            </div>
            <div>
              <label
                htmlFor="proj-detailed"
                className="block text-xs font-semibold text-[#1A2B4C] mb-1"
              >
                Detailed Description
              </label>
              <textarea
                id="proj-detailed"
                rows={3}
                placeholder="Detailed description"
                value={pDetailed}
                onChange={(e) => setPDetailed(e.target.value)}
                className="w-full p-2.5 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label
                  htmlFor="proj-subject"
                  className="block text-xs font-semibold text-[#1A2B4C] mb-1"
                >
                  Course / Subject
                </label>
                <input
                  id="proj-subject"
                  required
                  placeholder="Course / subject"
                  value={pSubject}
                  onChange={(e) => setPSubject(e.target.value)}
                  className="w-full h-9 px-3 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
                />
              </div>
              <div>
                <label
                  htmlFor="proj-category"
                  className="block text-xs font-semibold text-[#1A2B4C] mb-1"
                >
                  Category
                </label>
                <input
                  id="proj-category"
                  placeholder="e.g. Software, ML"
                  value={pCategory}
                  onChange={(e) => setPCategory(e.target.value)}
                  className="w-full h-9 px-3 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
                />
              </div>
              <div>
                <label
                  htmlFor="proj-semester"
                  className="block text-xs font-semibold text-[#1A2B4C] mb-1"
                >
                  Semester
                </label>
                <input
                  id="proj-semester"
                  placeholder="Semester"
                  value={pSemester}
                  onChange={(e) => setPSemester(e.target.value)}
                  className="w-full h-9 px-3 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
                />
              </div>
              <div>
                <label
                  htmlFor="proj-visibility"
                  className="block text-xs font-semibold text-[#1A2B4C] mb-1"
                >
                  Visibility
                </label>
                <select
                  id="proj-visibility"
                  value={pVisibility}
                  onChange={(e) =>
                    setPVisibility(
                      e.target.value as "private" | "section" | "course" | "institution",
                    )
                  }
                  className="w-full h-9 px-2.5 text-xs border border-slate-200 rounded-lg bg-white text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
                >
                  <option value="institution">Institution-wide</option>
                  <option value="course">Course only</option>
                  <option value="section">Section only</option>
                  <option value="private">Private</option>
                </select>
              </div>
            </div>
            <div>
              <label
                htmlFor="proj-techs"
                className="block text-xs font-semibold text-[#1A2B4C] mb-1"
              >
                Technologies (comma-separated)
              </label>
              <input
                id="proj-techs"
                placeholder="React, TypeScript, PostgreSQL"
                value={pTechs}
                onChange={(e) => setPTechs(e.target.value)}
                className="w-full h-9 px-3 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
              />
            </div>
            <div>
              <label
                htmlFor="proj-skills"
                className="block text-xs font-semibold text-[#1A2B4C] mb-1"
              >
                Skills Demonstrated (comma-separated)
              </label>
              <input
                id="proj-skills"
                placeholder="System Design, API Testing"
                value={pSkills}
                onChange={(e) => setPSkills(e.target.value)}
                className="w-full h-9 px-3 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label
                  htmlFor="proj-github"
                  className="block text-xs font-semibold text-[#1A2B4C] mb-1"
                >
                  GitHub URL (optional)
                </label>
                <input
                  id="proj-github"
                  type="url"
                  placeholder="https://github.com/..."
                  value={pGithub}
                  onChange={(e) => setPGithub(e.target.value)}
                  className="w-full h-9 px-3 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
                />
              </div>
              <div>
                <label
                  htmlFor="proj-live"
                  className="block text-xs font-semibold text-[#1A2B4C] mb-1"
                >
                  Live Demo URL (optional)
                </label>
                <input
                  id="proj-live"
                  type="url"
                  placeholder="https://..."
                  value={pLive}
                  onChange={(e) => setPLive(e.target.value)}
                  className="w-full h-9 px-3 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
                />
              </div>
            </div>
            <div>
              <label
                htmlFor="proj-file"
                className="block text-xs font-semibold text-[#1A2B4C] mb-1"
              >
                Project Attachment (optional, max 15 MB)
              </label>
              <input
                id="proj-file"
                type="file"
                onChange={(e) => setPFile(e.target.files?.[0] ?? null)}
                className="w-full text-xs text-slate-600"
              />
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <Button
                type="button"
                variant="outline"
                onClick={() => setProjectModalOpen(false)}
                className="h-9 text-xs"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={saving}
                className="bg-[#1E88E5] hover:bg-[#2196F3] text-white h-9 text-xs font-semibold"
              >
                {saving ? "Publishing..." : "Publish Project"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={labModalOpen} onOpenChange={setLabModalOpen}>
        <DialogContent className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-6 max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-[#1A2B4C]">
              Upload Lab Document
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Upload a lab manual, record, practical assignment, or reference PDF.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateLabDoc} className="space-y-3 mt-2">
            <div>
              <label
                htmlFor="lab-title"
                className="block text-xs font-semibold text-[#1A2B4C] mb-1"
              >
                Document Title
              </label>
              <input
                id="lab-title"
                required
                placeholder="Document title"
                value={lTitle}
                onChange={(e) => setLTitle(e.target.value)}
                className="w-full h-9 px-3 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
              />
            </div>
            <div>
              <label htmlFor="lab-desc" className="block text-xs font-semibold text-[#1A2B4C] mb-1">
                Description
              </label>
              <textarea
                id="lab-desc"
                rows={2}
                placeholder="Description"
                value={lDesc}
                onChange={(e) => setLDesc(e.target.value)}
                className="w-full p-2.5 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label
                  htmlFor="lab-subject"
                  className="block text-xs font-semibold text-[#1A2B4C] mb-1"
                >
                  Subject / Course
                </label>
                <input
                  id="lab-subject"
                  required
                  placeholder="Subject / course"
                  value={lSubject}
                  onChange={(e) => setLSubject(e.target.value)}
                  className="w-full h-9 px-3 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
                />
              </div>
              <div>
                <label
                  htmlFor="lab-exp"
                  className="block text-xs font-semibold text-[#1A2B4C] mb-1"
                >
                  Experiment # (optional)
                </label>
                <input
                  id="lab-exp"
                  placeholder="e.g. 04"
                  value={lExpNo}
                  onChange={(e) => setLExpNo(e.target.value)}
                  className="w-full h-9 px-3 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
                />
              </div>
              <div>
                <label
                  htmlFor="lab-cat"
                  className="block text-xs font-semibold text-[#1A2B4C] mb-1"
                >
                  Category
                </label>
                <select
                  id="lab-cat"
                  value={lCat}
                  onChange={(e) => setLCat(e.target.value as LabDocumentCategory)}
                  className="w-full h-9 px-2.5 text-xs border border-slate-200 rounded-lg bg-white text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
                >
                  {LAB_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="lab-visibility"
                  className="block text-xs font-semibold text-[#1A2B4C] mb-1"
                >
                  Visibility
                </label>
                <select
                  id="lab-visibility"
                  value={lVisibility}
                  onChange={(e) =>
                    setLVisibility(
                      e.target.value as "private" | "section" | "course" | "institution",
                    )
                  }
                  className="w-full h-9 px-2.5 text-xs border border-slate-200 rounded-lg bg-white text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
                >
                  <option value="institution">Institution-wide</option>
                  <option value="course">Course only</option>
                  <option value="section">Section only</option>
                  <option value="private">Private</option>
                </select>
              </div>
            </div>
            <div>
              <label htmlFor="lab-sem" className="block text-xs font-semibold text-[#1A2B4C] mb-1">
                Semester
              </label>
              <input
                id="lab-sem"
                placeholder="Semester"
                value={lSemester}
                onChange={(e) => setLSemester(e.target.value)}
                className="w-full h-9 px-3 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
              />
            </div>
            <div>
              <label htmlFor="lab-file" className="block text-xs font-semibold text-[#1A2B4C] mb-1">
                Lab File (max 15 MB)
              </label>
              <input
                id="lab-file"
                required
                type="file"
                onChange={(e) => setLFile(e.target.files?.[0] ?? null)}
                className="w-full text-xs text-slate-600"
              />
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <Button
                type="button"
                variant="outline"
                onClick={() => setLabModalOpen(false)}
                className="h-9 text-xs"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={saving}
                className="bg-[#1E88E5] hover:bg-[#2196F3] text-white h-9 text-xs font-semibold"
              >
                {saving ? "Uploading..." : "Upload Document"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={
          pendingDelete?.type === "project" ? "Delete academic project?" : "Delete lab document?"
        }
        description={`Are you sure you want to permanently remove "${pendingDelete?.title ?? ""}"?`}
        confirmLabel="Confirm Delete"
        busy={saving}
        onConfirm={handleConfirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}
