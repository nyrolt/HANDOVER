import React, { useCallback, useEffect, useState } from "react";
import {
  Library,
  Plus,
  Search,
  Download,
  ExternalLink,
  Pencil,
  Trash2,
  FileText,
  AlertCircle,
  CheckCircle2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PageHeader } from "@/components/common/PageHeader";
import { fileToBase64, workspaceApi } from "@/services/workspaceApi";
import type {
  WorkspaceResourceCategory,
  WorkspaceResourceDTO,
  WorkspaceVisibility,
} from "@handover/shared";

const CATEGORIES: WorkspaceResourceCategory[] = [
  "Lecture Notes",
  "Study Guides",
  "Question Banks",
  "Practical Materials",
  "Reference Documents",
  "Other",
];

const VISIBILITIES: Array<{ value: WorkspaceVisibility; label: string }> = [
  { value: "institution", label: "Institution-wide" },
  { value: "course", label: "Course only" },
  { value: "section", label: "Section only" },
  { value: "group", label: "Project group only" },
  { value: "private", label: "Private (only me)" },
];

interface StudyNotesVaultProps {
  currentUserId: string;
}

export function StudyNotesVault({ currentUserId }: StudyNotesVaultProps) {
  const [resources, setResources] = useState<WorkspaceResourceDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [visibilityFilter, setVisibilityFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [sort, setSort] = useState<"newest" | "oldest">("newest");

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search.trim());
    }, 250);
    return () => clearTimeout(t);
  }, [search]);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<WorkspaceResourceDTO | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [subject, setSubject] = useState("");
  const [semester, setSemester] = useState("");
  const [category, setCategory] = useState<WorkspaceResourceCategory>("Lecture Notes");
  const [tagsText, setTagsText] = useState("");
  const [visibility, setVisibility] = useState<WorkspaceVisibility>("institution");
  const [resourceUrl, setResourceUrl] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);

  const loadResources = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await workspaceApi.listResources({
        search: debouncedSearch || undefined,
        visibility: visibilityFilter || undefined,
        category: categoryFilter || undefined,
        sort,
      });
      if (!res.success || !res.data) {
        throw new Error(res.error || "Failed to load study resources");
      }
      setResources(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load study resources");
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, visibilityFilter, categoryFilter, sort]);

  useEffect(() => {
    void loadResources();
  }, [loadResources]);

  const resetForm = () => {
    setEditing(null);
    setTitle("");
    setDescription("");
    setSubject("");
    setSemester("");
    setCategory("Lecture Notes");
    setTagsText("");
    setVisibility("institution");
    setResourceUrl("");
    setSelectedFile(null);
  };

  const openCreate = () => {
    resetForm();
    setFormOpen(true);
  };

  const openEdit = (item: WorkspaceResourceDTO) => {
    setEditing(item);
    setTitle(item.title);
    setDescription(item.description);
    setSubject(item.subject);
    setSemester(item.semester);
    setCategory(item.category);
    setTagsText(item.tags.join(", "));
    setVisibility(item.visibility);
    setResourceUrl(item.resourceUrl || "");
    setSelectedFile(null);
    setFormOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const tags = tagsText
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const payload: Record<string, unknown> = {
        title: title.trim(),
        description: description.trim(),
        subject: subject.trim(),
        semester: semester.trim(),
        category,
        tags,
        visibility,
        resourceUrl: resourceUrl.trim() || undefined,
      };
      if (selectedFile) {
        payload.attachmentFilename = selectedFile.name;
        payload.attachmentBase64 = await fileToBase64(selectedFile);
      }
      const res = editing
        ? await workspaceApi.updateResource(editing.id, payload)
        : await workspaceApi.createResource(payload);
      if (!res.success) {
        throw new Error(res.error || "Could not save resource");
      }
      setFormOpen(false);
      resetForm();
      setNotice(editing ? "Resource updated." : "Resource added to Study Notes Vault.");
      await loadResources();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save resource");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    const res = await workspaceApi.deleteResource(id);
    if (!res.success) {
      setError(res.error || "Failed to delete resource");
      return;
    }
    setConfirmDeleteId(null);
    setNotice("Resource removed.");
    await loadResources();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        icon={<Library className="w-5 h-5" />}
        title="Study Notes & Resources Vault"
        description="Discover notes, guides, and academic resources shared across your institution."
        actions={
          <Button
            onClick={openCreate}
            className="bg-[#1E88E5] hover:bg-[#2196F3] text-white text-xs font-semibold h-9 px-4 rounded-lg"
          >
            <Plus className="w-4 h-4 mr-1.5" />
            Add Resource
          </Button>
        }
      />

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
            onClick={() => void loadResources()}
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

      <div className="bg-white border border-slate-200/90 rounded-2xl p-4 shadow-xs grid grid-cols-1 md:grid-cols-12 gap-2.5">
        <div className="md:col-span-5 relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="search"
            aria-label="Search study resources"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search resources by title, subject, or description..."
            className="w-full h-9 pl-9 pr-3 text-xs bg-[#F0F6FC] border border-slate-200 rounded-lg text-[#1A2B4C] placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-[#4FC3F7] focus:ring-2 focus:ring-[#29B6F6]/25"
          />
        </div>
        <select
          aria-label="Filter by category"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="md:col-span-3 h-9 px-2.5 text-xs bg-[#F0F6FC] border border-slate-200 rounded-lg text-[#1A2B4C] focus:bg-white focus:outline-none focus:border-[#4FC3F7]"
        >
          <option value="">All categories</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by visibility"
          value={visibilityFilter}
          onChange={(e) => setVisibilityFilter(e.target.value)}
          className="md:col-span-2 h-9 px-2.5 text-xs bg-[#F0F6FC] border border-slate-200 rounded-lg text-[#1A2B4C] focus:bg-white focus:outline-none focus:border-[#4FC3F7]"
        >
          <option value="">All visible</option>
          {VISIBILITIES.map((v) => (
            <option key={v.value} value={v.value}>
              {v.label}
            </option>
          ))}
        </select>
        <select
          aria-label="Sort resources"
          value={sort}
          onChange={(e) => setSort(e.target.value as "newest" | "oldest")}
          className="md:col-span-2 h-9 px-2.5 text-xs bg-[#F0F6FC] border border-slate-200 rounded-lg text-[#1A2B4C] focus:bg-white focus:outline-none focus:border-[#4FC3F7]"
        >
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
        </select>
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
      ) : resources.length === 0 ? (
        <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-10 text-center space-y-3 shadow-xs">
          <div className="w-11 h-11 rounded-xl bg-[#E1F0FF] border border-[#4FC3F7]/40 flex items-center justify-center mx-auto text-[#1E88E5]">
            <Library className="w-5 h-5" />
          </div>
          <h3 className="text-sm font-semibold text-[#1A2B4C]">No resources found</h3>
          <p className="text-xs text-slate-500 max-w-sm mx-auto">
            Try a different visibility filter or add the first resource.
          </p>
          <Button
            onClick={openCreate}
            className="bg-[#1E88E5] hover:bg-[#2196F3] text-white text-xs font-semibold h-9 px-4 rounded-lg"
          >
            <Plus className="w-4 h-4 mr-1.5" />
            Add resource
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {resources.map((item) => {
            const isOwner = item.ownerUserId === currentUserId;
            return (
              <div
                key={item.id}
                className="bg-white border border-slate-200/90 hover:border-[#4FC3F7] rounded-xl p-5 shadow-xs transition-colors flex flex-col justify-between gap-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#E1F0FF] text-[#1E88E5] border border-[#4FC3F7]/40">
                          {item.category}
                        </span>
                        <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-[#F0F6FC] text-[#1A2B4C] border border-slate-200/80">
                          {item.subject}
                        </span>
                        <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-slate-50 text-slate-600 border border-slate-200 capitalize">
                          {item.visibility}
                        </span>
                      </div>
                      <h3 className="text-sm font-bold text-[#1A2B4C]">{item.title}</h3>
                    </div>
                    {isOwner && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEdit(item)}
                          aria-label={`Edit ${item.title}`}
                          className="p-1.5 rounded-lg text-slate-500 hover:bg-[#F0F6FC] hover:text-[#1E88E5] cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(item.id)}
                          aria-label={`Delete ${item.title}`}
                          className="p-1.5 rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>

                  {item.description && (
                    <p className="text-xs text-slate-600 leading-relaxed">{item.description}</p>
                  )}

                  {item.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {item.tags.map((tag) => (
                        <span
                          key={tag}
                          className="text-[10px] px-2 py-0.5 rounded bg-[#F0F6FC] text-slate-600 border border-slate-200/60"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                  <span>
                    Shared by <strong className="text-[#1A2B4C]">{item.ownerName}</strong>
                    {item.semester ? ` · ${item.semester}` : ""}
                  </span>
                  <div className="flex items-center gap-2">
                    {item.resourceUrl && (
                      <a
                        href={item.resourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[#1E88E5] hover:text-[#2196F3] hover:underline font-medium"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Open link
                      </a>
                    )}
                    {item.hasAttachment && (
                      <a
                        href={workspaceApi.resourceDownloadUrl(item.id)}
                        className="inline-flex items-center gap-1 text-[#1E88E5] bg-[#E1F0FF] hover:bg-[#D9F2FF] border border-[#4FC3F7]/50 px-2.5 py-1 rounded-lg font-semibold transition-colors"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download
                      </a>
                    )}
                  </div>
                </div>

                {confirmDeleteId === item.id && (
                  <div className="bg-rose-50 border border-rose-200 rounded-lg p-3 flex items-center justify-between gap-2 text-xs">
                    <span className="text-rose-700 font-medium">Delete this resource?</span>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setConfirmDeleteId(null)}
                        className="h-7 text-xs"
                      >
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => void handleDelete(item.id)}
                        className="h-7 text-xs bg-rose-600 hover:bg-rose-700 text-white"
                      >
                        Confirm Delete
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-6 max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-[#1A2B4C]">
              {editing ? "Edit Resource" : "Add Study Resource"}
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Share lecture notes, guides, or reference links with your chosen academic audience.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmit} className="space-y-4 mt-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label
                  className="block text-xs font-semibold text-[#1A2B4C] mb-1"
                  htmlFor="res-title"
                >
                  Resource Title
                </label>
                <input
                  id="res-title"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full h-9 px-3 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7] focus:ring-2 focus:ring-[#29B6F6]/25"
                />
              </div>
              <div>
                <label
                  className="block text-xs font-semibold text-[#1A2B4C] mb-1"
                  htmlFor="res-subject"
                >
                  Subject / Course
                </label>
                <input
                  id="res-subject"
                  required
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="e.g. CS301 Operating Systems"
                  className="w-full h-9 px-3 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7] focus:ring-2 focus:ring-[#29B6F6]/25"
                />
              </div>
              <div>
                <label
                  className="block text-xs font-semibold text-[#1A2B4C] mb-1"
                  htmlFor="res-semester"
                >
                  Semester
                </label>
                <input
                  id="res-semester"
                  value={semester}
                  onChange={(e) => setSemester(e.target.value)}
                  placeholder="e.g. Sem 5"
                  className="w-full h-9 px-3 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7] focus:ring-2 focus:ring-[#29B6F6]/25"
                />
              </div>
              <div>
                <label
                  className="block text-xs font-semibold text-[#1A2B4C] mb-1"
                  htmlFor="res-category"
                >
                  Category
                </label>
                <select
                  id="res-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as WorkspaceResourceCategory)}
                  className="w-full h-9 px-2.5 text-xs border border-slate-200 rounded-lg bg-white text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  className="block text-xs font-semibold text-[#1A2B4C] mb-1"
                  htmlFor="res-visibility"
                >
                  Visibility
                </label>
                <select
                  id="res-visibility"
                  value={visibility}
                  onChange={(e) => setVisibility(e.target.value as WorkspaceVisibility)}
                  className="w-full h-9 px-2.5 text-xs border border-slate-200 rounded-lg bg-white text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
                >
                  {VISIBILITIES.map((v) => (
                    <option key={v.value} value={v.value}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label
                  className="block text-xs font-semibold text-[#1A2B4C] mb-1"
                  htmlFor="res-desc"
                >
                  Description
                </label>
                <textarea
                  id="res-desc"
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full p-2.5 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7] focus:ring-2 focus:ring-[#29B6F6]/25"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  className="block text-xs font-semibold text-[#1A2B4C] mb-1"
                  htmlFor="res-tags"
                >
                  Tags (comma-separated)
                </label>
                <input
                  id="res-tags"
                  value={tagsText}
                  onChange={(e) => setTagsText(e.target.value)}
                  placeholder="midterm, algorithms, slides"
                  className="w-full h-9 px-3 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7] focus:ring-2 focus:ring-[#29B6F6]/25"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  className="block text-xs font-semibold text-[#1A2B4C] mb-1"
                  htmlFor="res-url"
                >
                  Resource URL (optional)
                </label>
                <input
                  id="res-url"
                  type="url"
                  value={resourceUrl}
                  onChange={(e) => setResourceUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full h-9 px-3 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7] focus:ring-2 focus:ring-[#29B6F6]/25"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  className="block text-xs font-semibold text-[#1A2B4C] mb-1"
                  htmlFor="res-file"
                >
                  File Attachment (optional, max 15 MB)
                </label>
                <input
                  id="res-file"
                  type="file"
                  onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                  className="w-full text-xs text-slate-600"
                />
                {selectedFile && (
                  <p className="mt-1 text-[11px] text-slate-500 flex items-center gap-1">
                    <FileText className="w-3.5 h-3.5 text-[#1E88E5]" /> {selectedFile.name}
                  </p>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <Button
                type="button"
                variant="outline"
                onClick={() => setFormOpen(false)}
                className="h-9 text-xs"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={saving}
                className="bg-[#1E88E5] hover:bg-[#2196F3] text-white h-9 text-xs font-semibold"
              >
                {saving ? "Saving..." : editing ? "Save Changes" : "Publish Resource"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
