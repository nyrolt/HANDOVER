import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { Sidebar } from "../src/components/layout/Sidebar";
import { StudyNotesVault } from "../src/features/workspace/StudyNotesVault";
import { ProjectsLabRepository } from "../src/features/workspace/ProjectsLabRepository";
import { TeamFinder } from "../src/features/workspace/TeamFinder";
import { workspaceApi } from "../src/services/workspaceApi";
import type { User } from "@handover/shared";

vi.mock("../src/services/workspaceApi", () => ({
  workspaceApi: {
    listResources: vi.fn(),
    createResource: vi.fn(),
    updateResource: vi.fn(),
    deleteResource: vi.fn(),
    resourceDownloadUrl: (id: string) =>
      `http://localhost:5000/api/workspace/resources/${id}/download`,
    listProjects: vi.fn(),
    createProject: vi.fn(),
    updateProject: vi.fn(),
    deleteProject: vi.fn(),
    projectDownloadUrl: (id: string) =>
      `http://localhost:5000/api/workspace/projects/${id}/download`,
    listLabDocuments: vi.fn(),
    createLabDocument: vi.fn(),
    deleteLabDocument: vi.fn(),
    labDocumentDownloadUrl: (id: string) =>
      `http://localhost:5000/api/workspace/lab-documents/${id}/download`,
    listTeamPosts: vi.fn(),
    createTeamPost: vi.fn(),
    updateTeamPost: vi.fn(),
    deleteTeamPost: vi.fn(),
    applyToTeam: vi.fn(),
    listMyApplications: vi.fn(),
    withdrawApplication: vi.fn(),
    listTeamApplications: vi.fn(),
    reviewApplication: vi.fn(),
    removeTeamMember: vi.fn(),
  },
  fileToBase64: vi.fn().mockResolvedValue("data:application/pdf;base64,JVBERi0xLjQK"),
}));

const studentUser: User = {
  id: "user_stud_1",
  email: "student@handover.edu",
  name: "Test Student",
  role: "student",
  institutionId: "inst_1",
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

describe("Academic Workspace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(workspaceApi.listResources).mockResolvedValue({ success: true, data: [] });
    vi.mocked(workspaceApi.listProjects).mockResolvedValue({ success: true, data: [] });
    vi.mocked(workspaceApi.listLabDocuments).mockResolvedValue({ success: true, data: [] });
    vi.mocked(workspaceApi.listTeamPosts).mockResolvedValue({ success: true, data: [] });
    vi.mocked(workspaceApi.listMyApplications).mockResolvedValue({ success: true, data: [] });
  });

  it("renders Academic workspace section in student Sidebar and switches tabs", () => {
    const onTabChange = vi.fn();
    render(<Sidebar role="student" activeTab="overview" onTabChange={onTabChange} />);

    expect(screen.getByText("Academic workspace")).toBeTruthy();
    expect(screen.getByText("Study Notes Vault")).toBeTruthy();
    expect(screen.getByText("Projects & Lab Repository")).toBeTruthy();
    expect(screen.getByText("Team Finder")).toBeTruthy();

    fireEvent.click(screen.getByText("Study Notes Vault"));
    expect(onTabChange).toHaveBeenCalledWith("notes-vault");

    fireEvent.click(screen.getByText("Projects & Lab Repository"));
    expect(onTabChange).toHaveBeenCalledWith("projects-lab");

    fireEvent.click(screen.getByText("Team Finder"));
    expect(onTabChange).toHaveBeenCalledWith("team-finder");
  });

  it("renders StudyNotesVault empty state, creates a resource, and confirms delete", async () => {
    vi.mocked(workspaceApi.createResource).mockResolvedValue({ success: true });
    vi.mocked(workspaceApi.deleteResource).mockResolvedValue({ success: true });

    render(<StudyNotesVault currentUserId={studentUser.id} />);

    await waitFor(() => {
      expect(screen.getByText("No resources found")).toBeTruthy();
    });

    fireEvent.click(screen.getAllByRole("button", { name: /Add Resource/i })[0]!);
    expect(screen.getByText("Add Study Resource")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Resource Title"), {
      target: { value: "DBMS Normalization Notes" },
    });
    fireEvent.change(screen.getByLabelText("Subject / Course"), {
      target: { value: "CS302 DBMS" },
    });
    fireEvent.change(screen.getByLabelText("Tags (comma-separated)"), {
      target: { value: "dbms, sql" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Publish Resource" }));

    await waitFor(() => {
      expect(workspaceApi.createResource).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "DBMS Normalization Notes",
          subject: "CS302 DBMS",
          tags: ["dbms", "sql"],
          visibility: "institution",
        }),
      );
    });
  });

  it("renders owned resource download link and requires confirmation before deletion", async () => {
    vi.mocked(workspaceApi.listResources).mockResolvedValue({
      success: true,
      data: [
        {
          id: "res_11111111",
          institutionId: "inst_1",
          ownerUserId: studentUser.id,
          ownerName: studentUser.name,
          sectionId: "sec_1",
          projectGroupId: null,
          title: "OS Unit 1",
          description: "Process scheduling notes",
          subject: "Operating Systems",
          semester: "Sem 5",
          category: "Lecture Notes",
          tags: ["os"],
          visibility: "private",
          resourceUrl: null,
          hasAttachment: true,
          attachmentFilename: "os.pdf",
          attachmentMimeType: "application/pdf",
          attachmentSize: 2048,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
    });
    vi.mocked(workspaceApi.deleteResource).mockResolvedValue({ success: true });

    render(<StudyNotesVault currentUserId={studentUser.id} />);

    await waitFor(() => {
      expect(screen.getByText("OS Unit 1")).toBeTruthy();
    });

    const dlLink = screen.getByRole("link", { name: /Download/i });
    expect(dlLink.getAttribute("href")).toBe(
      "http://localhost:5000/api/workspace/resources/res_11111111/download",
    );

    fireEvent.click(screen.getByLabelText("Delete OS Unit 1"));
    expect(workspaceApi.deleteResource).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm Delete" }));

    await waitFor(() => {
      expect(workspaceApi.deleteResource).toHaveBeenCalledWith("res_11111111");
    });
  });

  it("switches independently between Projects and Lab Repository tabs", async () => {
    render(<ProjectsLabRepository currentUserId={studentUser.id} />);

    await waitFor(() => {
      expect(screen.getByText("No academic projects yet")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Lab Repository/i }));
    await waitFor(() => {
      expect(screen.getByText("No lab documents yet")).toBeTruthy();
    });
  });

  it("renders TeamFinder empty state, My Applications, and leader review workflow", async () => {
    vi.mocked(workspaceApi.listTeamPosts).mockResolvedValue({
      success: true,
      data: [
        {
          id: "team_11111111",
          institutionId: "inst_1",
          leaderUserId: studentUser.id,
          leaderName: studentUser.name,
          sectionId: "sec_1",
          title: "Distributed File System",
          description: "Building a Raft-backed storage prototype.",
          category: "Academic Project",
          subject: "Distributed Systems",
          requiredSkills: ["TypeScript"],
          technologies: ["Node.js"],
          rolesRecruiting: ["Backend"],
          maxMembers: 4,
          currentMembers: 1,
          availablePositions: 3,
          collaborationPreferences: "",
          applicationInstructions: "",
          deadline: null,
          visibility: "institution",
          status: "open",
          members: [],
          myApplicationStatus: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
    });
    vi.mocked(workspaceApi.listTeamApplications).mockResolvedValue({
      success: true,
      data: [
        {
          id: "tapp_11111111",
          teamPostId: "team_11111111",
          teamTitle: "Distributed File System",
          institutionId: "inst_1",
          applicantUserId: "user_stud_2",
          applicantName: "Peer Student",
          applicantEmail: "peer@handover.edu",
          introduction: "Built Raft consensus in Go.",
          relevantSkills: "Go, TypeScript",
          interestNote: "",
          status: "pending",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
    });
    vi.mocked(workspaceApi.reviewApplication).mockResolvedValue({
      success: true,
      data: { status: "accepted" },
    });

    render(<TeamFinder currentUserId={studentUser.id} />);

    await waitFor(() => {
      expect(screen.getByText("Distributed File System")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Manage Applications" }));
    await waitFor(() => {
      expect(screen.getByText("Peer Student")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Accept/i }));
    await waitFor(() => {
      expect(workspaceApi.reviewApplication).toHaveBeenCalledWith("tapp_11111111", "accepted");
    });
  });
});
