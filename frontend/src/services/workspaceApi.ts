import { api, API_BASE_URL } from "./api";
import type {
  LabDocumentDTO,
  TeamApplicationDTO,
  TeamPostDTO,
  WorkspaceProjectDTO,
  WorkspaceResourceDTO,
} from "@handover/shared";

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

export const workspaceApi = {
  // Study Notes Vault
  listResources(params?: {
    search?: string;
    category?: string;
    subject?: string;
    visibility?: string;
    sort?: "newest" | "oldest";
  }) {
    return api.get<WorkspaceResourceDTO[]>("/api/workspace/resources", { params });
  },
  createResource(payload: Record<string, unknown>) {
    return api.post<WorkspaceResourceDTO>("/api/workspace/resources", payload);
  },
  updateResource(id: string, payload: Record<string, unknown>) {
    return api.patch<WorkspaceResourceDTO>(`/api/workspace/resources/${id}`, payload);
  },
  deleteResource(id: string) {
    return api.delete(`/api/workspace/resources/${id}`);
  },
  resourceDownloadUrl(id: string) {
    return `${API_BASE_URL}/api/workspace/resources/${id}/download`;
  },

  // Projects Showcase
  listProjects(params?: {
    search?: string;
    subject?: string;
    technology?: string;
    category?: string;
  }) {
    return api.get<WorkspaceProjectDTO[]>("/api/workspace/projects", { params });
  },
  createProject(payload: Record<string, unknown>) {
    return api.post<WorkspaceProjectDTO>("/api/workspace/projects", payload);
  },
  updateProject(id: string, payload: Record<string, unknown>) {
    return api.patch<WorkspaceProjectDTO>(`/api/workspace/projects/${id}`, payload);
  },
  deleteProject(id: string) {
    return api.delete(`/api/workspace/projects/${id}`);
  },
  projectDownloadUrl(id: string) {
    return `${API_BASE_URL}/api/workspace/projects/${id}/download`;
  },

  // Lab Repository
  listLabDocuments(params?: {
    search?: string;
    category?: string;
    subject?: string;
    sort?: "newest" | "oldest";
  }) {
    return api.get<LabDocumentDTO[]>("/api/workspace/lab-documents", { params });
  },
  createLabDocument(payload: Record<string, unknown>) {
    return api.post<LabDocumentDTO>("/api/workspace/lab-documents", payload);
  },
  deleteLabDocument(id: string) {
    return api.delete(`/api/workspace/lab-documents/${id}`);
  },
  labDocumentDownloadUrl(id: string) {
    return `${API_BASE_URL}/api/workspace/lab-documents/${id}/download`;
  },

  // Team Finder
  listTeamPosts(params?: { search?: string; subject?: string; status?: string }) {
    return api.get<TeamPostDTO[]>("/api/workspace/teams", { params });
  },
  createTeamPost(payload: Record<string, unknown>) {
    return api.post<TeamPostDTO>("/api/workspace/teams", payload);
  },
  updateTeamPost(id: string, payload: Record<string, unknown>) {
    return api.patch<TeamPostDTO>(`/api/workspace/teams/${id}`, payload);
  },
  deleteTeamPost(id: string) {
    return api.delete(`/api/workspace/teams/${id}`);
  },
  applyToTeam(teamId: string, payload: Record<string, unknown>) {
    return api.post<TeamApplicationDTO>(`/api/workspace/teams/${teamId}/apply`, payload);
  },
  listMyApplications() {
    return api.get<TeamApplicationDTO[]>("/api/workspace/teams/applications/me");
  },
  withdrawApplication(applicationId: string) {
    return api.post(`/api/workspace/teams/applications/${applicationId}/withdraw`, {});
  },
  listTeamApplications(teamId: string) {
    return api.get<TeamApplicationDTO[]>(`/api/workspace/teams/${teamId}/applications`);
  },
  reviewApplication(applicationId: string, decision: "accepted" | "rejected") {
    return api.patch<{ status: "accepted" | "rejected" }>(
      `/api/workspace/teams/applications/${applicationId}`,
      { decision },
    );
  },
  removeTeamMember(teamId: string, memberId: string) {
    return api.delete(`/api/workspace/teams/${teamId}/members/${memberId}`);
  },
};
