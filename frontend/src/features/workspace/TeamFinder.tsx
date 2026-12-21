import React, { useCallback, useEffect, useState } from "react";
import {
  UsersRound,
  Plus,
  ClipboardList,
  AlertCircle,
  CheckCircle2,
  Calendar,
  UserCheck,
  UserX,
  Lock,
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
import { workspaceApi } from "@/services/workspaceApi";
import type { TeamApplicationDTO, TeamPostDTO } from "@handover/shared";

interface TeamFinderProps {
  currentUserId: string;
}

export function TeamFinder({ currentUserId }: TeamFinderProps) {
  const [posts, setPosts] = useState<TeamPostDTO[]>([]);
  const [myApps, setMyApps] = useState<TeamApplicationDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [myAppsOpen, setMyAppsOpen] = useState(false);
  const [applyTarget, setApplyTarget] = useState<TeamPostDTO | null>(null);
  const [manageTarget, setManageTarget] = useState<TeamPostDTO | null>(null);
  const [teamApps, setTeamApps] = useState<TeamApplicationDTO[]>([]);
  const [saving, setSaving] = useState(false);

  // Create form
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [subject, setSubject] = useState("");
  const [category, setCategory] = useState("Academic Project");
  const [skills, setSkills] = useState("");
  const [techs, setTechs] = useState("");
  const [roles, setRoles] = useState("");
  const [maxMembers, setMaxMembers] = useState(4);
  const [deadline, setDeadline] = useState("");
  const [visibility, setVisibility] = useState<"section" | "course" | "institution">("institution");

  // Apply form
  const [intro, setIntro] = useState("");
  const [relevantSkills, setRelevantSkills] = useState("");
  const [interestNote, setInterestNote] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [pRes, aRes] = await Promise.all([
        workspaceApi.listTeamPosts({}),
        workspaceApi.listMyApplications(),
      ]);
      if (!pRes.success || !pRes.data)
        throw new Error(pRes.error || "Failed to load opportunities");
      if (!aRes.success || !aRes.data) throw new Error(aRes.error || "Failed to load applications");
      setPosts(pRes.data);
      setMyApps(aRes.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load team finder");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreatePost = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await workspaceApi.createTeamPost({
        title: title.trim(),
        description: description.trim(),
        subject: subject.trim(),
        category: category.trim() || "Academic Project",
        requiredSkills: skills
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        technologies: techs
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
        rolesRecruiting: roles
          .split(",")
          .map((r) => r.trim())
          .filter(Boolean),
        maxMembers: Number(maxMembers),
        currentMembers: 1,
        deadline: deadline || undefined,
        visibility,
      });
      if (!res.success) throw new Error(res.error || "Could not create team post");
      setCreateOpen(false);
      setTitle("");
      setDescription("");
      setSubject("");
      setSkills("");
      setTechs("");
      setRoles("");
      setNotice("Team opportunity published.");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create team post");
    } finally {
      setSaving(false);
    }
  };

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!applyTarget) return;
    setSaving(true);
    setError(null);
    try {
      const res = await workspaceApi.applyToTeam(applyTarget.id, {
        introduction: intro.trim(),
        relevantSkills: relevantSkills.trim(),
        interestNote: interestNote.trim(),
      });
      if (!res.success) throw new Error(res.error || "Could not submit application");
      setApplyTarget(null);
      setIntro("");
      setRelevantSkills("");
      setInterestNote("");
      setNotice("Application submitted.");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit application");
    } finally {
      setSaving(false);
    }
  };

  const openManage = async (post: TeamPostDTO) => {
    setTeamApps([]);
    setManageTarget(post);
    const res = await workspaceApi.listTeamApplications(post.id);
    if (res.success && res.data) {
      setTeamApps(res.data);
    } else if (!res.success) {
      setError(res.error || "Failed to load team applications");
    }
  };

  const handleReview = async (appId: string, decision: "accepted" | "rejected") => {
    const res = await workspaceApi.reviewApplication(appId, decision);
    if (!res.success) {
      setError(res.error || "Failed to review application");
      return;
    }
    setNotice(`Application ${decision}.`);
    await loadData();
    if (manageTarget) {
      const refreshed = await workspaceApi.listTeamApplications(manageTarget.id);
      if (refreshed.success && refreshed.data) setTeamApps(refreshed.data);
    }
  };

  const handleWithdraw = async (appId: string) => {
    const res = await workspaceApi.withdrawApplication(appId);
    if (!res.success) {
      setError(res.error || "Failed to withdraw application");
      return;
    }
    setNotice("Application withdrawn.");
    await loadData();
  };

  const handleClosePost = async (post: TeamPostDTO) => {
    const nextStatus = post.status === "open" ? "closed" : "open";
    const res = await workspaceApi.updateTeamPost(post.id, { status: nextStatus });
    if (!res.success) {
      setError(res.error || "Failed to update recruitment status");
      return;
    }
    setNotice(nextStatus === "closed" ? "Recruitment closed." : "Recruitment reopened.");
    await loadData();
  };

  const openWithSpace = posts.filter((p) => p.status === "open" && p.availablePositions > 0).length;

  return (
    <div className="space-y-6">
      <PageHeader
        icon={<UsersRound className="w-5 h-5" />}
        title="Team Finder"
        description="Find thoughtful collaborators, or lead your own academic project team."
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => setMyAppsOpen(true)}
              className="text-xs font-semibold h-9 px-3.5 rounded-lg"
            >
              <ClipboardList className="w-4 h-4 mr-1.5" />
              My Applications ({myApps.length})
            </Button>
            <Button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="bg-[#1E88E5] hover:bg-[#2196F3] text-white text-xs font-semibold h-9 px-4 rounded-lg"
            >
              <Plus className="w-4 h-4 mr-1.5" />
              Create Team Post
            </Button>
          </>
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
            onClick={() => void loadData()}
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

      <div className="flex items-center justify-between">
        <h3 className="text-sm font-bold text-[#1A2B4C]">Open Opportunities</h3>
        <span className="text-xs font-mono text-slate-500">{openWithSpace} with space</span>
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
      ) : posts.length === 0 ? (
        <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-10 text-center space-y-3 shadow-xs">
          <div className="w-11 h-11 rounded-xl bg-[#E1F0FF] border border-[#4FC3F7]/40 flex items-center justify-center mx-auto text-[#1E88E5]">
            <UsersRound className="w-5 h-5" />
          </div>
          <h3 className="text-sm font-semibold text-[#1A2B4C]">No team opportunities yet</h3>
          <p className="text-xs text-slate-500 max-w-sm mx-auto">
            Be the first leader to create an academic collaboration post.
          </p>
          <Button
            onClick={() => setCreateOpen(true)}
            className="bg-[#1E88E5] hover:bg-[#2196F3] text-white text-xs font-semibold h-9 px-4 rounded-lg"
          >
            <Plus className="w-4 h-4 mr-1.5" />
            Create team post
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {posts.map((post) => {
            const isLeader = post.leaderUserId === currentUserId;
            const canApply =
              !isLeader &&
              post.status === "open" &&
              post.availablePositions > 0 &&
              !post.myApplicationStatus;

            return (
              <div
                key={post.id}
                className="bg-white border border-slate-200/90 hover:border-[#4FC3F7] rounded-xl p-5 shadow-xs transition-colors flex flex-col justify-between gap-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                            post.status === "open"
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : "bg-slate-100 text-slate-600 border-slate-200"
                          }`}
                        >
                          {post.status === "open" ? "Open" : "Closed"}
                        </span>
                        <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-[#E1F0FF] text-[#1E88E5] border border-[#4FC3F7]/40">
                          {post.subject}
                        </span>
                      </div>
                      <h4 className="text-sm font-bold text-[#1A2B4C]">{post.title}</h4>
                    </div>
                    <span className="text-[11px] font-mono font-semibold text-[#1A2B4C] bg-[#F0F6FC] border border-slate-200/80 px-2.5 py-1 rounded-lg shrink-0">
                      {post.currentMembers}/{post.maxMembers} members
                    </span>
                  </div>

                  <p className="text-xs text-slate-600 leading-relaxed">{post.description}</p>

                  {post.requiredSkills.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {post.requiredSkills.map((sk) => (
                        <span
                          key={sk}
                          className="text-[10px] px-2 py-0.5 rounded bg-[#F0F6FC] text-[#1A2B4C] border border-slate-200/60"
                        >
                          {sk}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                    <span>
                      Leader: <strong className="text-[#1A2B4C]">{post.leaderName}</strong>
                    </span>
                    <span>{post.availablePositions} spot(s) left</span>
                    {post.deadline && (
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3 h-3 text-[#1E88E5]" /> Due {post.deadline}
                      </span>
                    )}
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                  {isLeader ? (
                    <div className="flex items-center gap-2 w-full justify-end">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void handleClosePost(post)}
                        className="h-8 text-xs"
                      >
                        <Lock className="w-3.5 h-3.5 mr-1" />
                        {post.status === "open" ? "Close" : "Reopen"}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => void openManage(post)}
                        className="h-8 text-xs bg-[#1E88E5] hover:bg-[#2196F3] text-white font-semibold"
                      >
                        Manage Applications
                      </Button>
                    </div>
                  ) : post.myApplicationStatus ? (
                    <span className="text-xs font-semibold text-[#1E88E5] capitalize">
                      Application: {post.myApplicationStatus}
                    </span>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      disabled={!canApply}
                      onClick={() => setApplyTarget(post)}
                      className="h-8 text-xs bg-[#1E88E5] hover:bg-[#2196F3] text-white font-semibold ml-auto"
                    >
                      {canApply ? "Apply to Join" : "Full / Closed"}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-6 max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-[#1A2B4C]">
              Create Team Post
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Recruit teammates for a course project, lab collaboration, or capstone prototype.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreatePost} className="space-y-3 mt-2">
            <div>
              <label
                htmlFor="team-title"
                className="block text-xs font-semibold text-[#1A2B4C] mb-1"
              >
                Team / Project Title
              </label>
              <input
                id="team-title"
                required
                placeholder="Team / project title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full h-9 px-3 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
              />
            </div>
            <div>
              <label
                htmlFor="team-desc"
                className="block text-xs font-semibold text-[#1A2B4C] mb-1"
              >
                Project Description &amp; Goals
              </label>
              <textarea
                id="team-desc"
                required
                rows={3}
                placeholder="Project description & goals"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full p-2.5 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label
                  htmlFor="team-subject"
                  className="block text-xs font-semibold text-[#1A2B4C] mb-1"
                >
                  Course / Subject
                </label>
                <input
                  id="team-subject"
                  required
                  placeholder="Course / subject"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="w-full h-9 px-3 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
                />
              </div>
              <div>
                <label
                  htmlFor="team-category"
                  className="block text-xs font-semibold text-[#1A2B4C] mb-1"
                >
                  Category
                </label>
                <input
                  id="team-category"
                  placeholder="Category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full h-9 px-3 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
                />
              </div>
              <div>
                <label
                  htmlFor="team-max"
                  className="block text-xs font-semibold text-[#1A2B4C] mb-1"
                >
                  Max Team Size
                </label>
                <input
                  id="team-max"
                  type="number"
                  min={2}
                  max={20}
                  value={maxMembers}
                  onChange={(e) => setMaxMembers(Number(e.target.value))}
                  className="w-full h-9 px-3 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
                />
              </div>
              <div>
                <label
                  htmlFor="team-deadline"
                  className="block text-xs font-semibold text-[#1A2B4C] mb-1"
                >
                  Application Deadline
                </label>
                <input
                  id="team-deadline"
                  type="date"
                  value={deadline}
                  onChange={(e) => setDeadline(e.target.value)}
                  className="w-full h-9 px-3 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
                />
              </div>
            </div>
            <div>
              <label
                htmlFor="team-skills"
                className="block text-xs font-semibold text-[#1A2B4C] mb-1"
              >
                Required Skills (comma-separated)
              </label>
              <input
                id="team-skills"
                placeholder="TypeScript, Machine Learning, UI Design"
                value={skills}
                onChange={(e) => setSkills(e.target.value)}
                className="w-full h-9 px-3 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
              />
            </div>
            <div>
              <label
                htmlFor="team-techs"
                className="block text-xs font-semibold text-[#1A2B4C] mb-1"
              >
                Preferred Technologies (comma-separated)
              </label>
              <input
                id="team-techs"
                placeholder="React, FastAPI, PostgreSQL"
                value={techs}
                onChange={(e) => setTechs(e.target.value)}
                className="w-full h-9 px-3 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
              />
            </div>
            <div>
              <label
                htmlFor="team-roles"
                className="block text-xs font-semibold text-[#1A2B4C] mb-1"
              >
                Roles Recruiting (comma-separated)
              </label>
              <input
                id="team-roles"
                placeholder="Backend Developer, QA Lead"
                value={roles}
                onChange={(e) => setRoles(e.target.value)}
                className="w-full h-9 px-3 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
              />
            </div>
            <div>
              <label
                htmlFor="team-visibility"
                className="block text-xs font-semibold text-[#1A2B4C] mb-1"
              >
                Visibility
              </label>
              <select
                id="team-visibility"
                value={visibility}
                onChange={(e) =>
                  setVisibility(e.target.value as "section" | "course" | "institution")
                }
                className="w-full h-9 px-2.5 text-xs border border-slate-200 rounded-lg bg-white text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
              >
                <option value="institution">Institution-wide</option>
                <option value="course">Course only</option>
                <option value="section">Section only</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
                className="h-9 text-xs"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={saving}
                className="bg-[#1E88E5] hover:bg-[#2196F3] text-white h-9 text-xs font-semibold"
              >
                {saving ? "Publishing..." : "Publish Team Post"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(applyTarget)} onOpenChange={(open) => !open && setApplyTarget(null)}>
        <DialogContent className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-[#1A2B4C]">
              Apply: {applyTarget?.title}
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Introduce yourself and share the skills you can bring to this team.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleApply} className="space-y-3 mt-2">
            <div>
              <label
                htmlFor="apply-intro"
                className="block text-xs font-semibold text-[#1A2B4C] mb-1"
              >
                Short Introduction
              </label>
              <textarea
                id="apply-intro"
                required
                rows={3}
                placeholder="Short introduction"
                value={intro}
                onChange={(e) => setIntro(e.target.value)}
                className="w-full p-2.5 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
              />
            </div>
            <div>
              <label
                htmlFor="apply-skills"
                className="block text-xs font-semibold text-[#1A2B4C] mb-1"
              >
                Relevant Skills
              </label>
              <input
                id="apply-skills"
                required
                placeholder="Relevant skills"
                value={relevantSkills}
                onChange={(e) => setRelevantSkills(e.target.value)}
                className="w-full h-9 px-3 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
              />
            </div>
            <div>
              <label
                htmlFor="apply-interest"
                className="block text-xs font-semibold text-[#1A2B4C] mb-1"
              >
                Why Are You Interested? (optional)
              </label>
              <textarea
                id="apply-interest"
                rows={2}
                placeholder="Why are you interested? (optional)"
                value={interestNote}
                onChange={(e) => setInterestNote(e.target.value)}
                className="w-full p-2.5 text-xs border border-slate-200 rounded-lg text-[#1A2B4C] focus:outline-none focus:border-[#4FC3F7]"
              />
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <Button
                type="button"
                variant="outline"
                onClick={() => setApplyTarget(null)}
                className="h-9 text-xs"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={saving}
                className="bg-[#1E88E5] hover:bg-[#2196F3] text-white h-9 text-xs font-semibold"
              >
                {saving ? "Submitting..." : "Submit Application"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={myAppsOpen} onOpenChange={setMyAppsOpen}>
        <DialogContent className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-6 max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-[#1A2B4C]">
              My Team Applications
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Track the status of your pending and reviewed team applications.
            </DialogDescription>
          </DialogHeader>
          {myApps.length === 0 ? (
            <p className="text-xs text-slate-500 text-center py-6">
              You have not submitted any applications yet.
            </p>
          ) : (
            <div className="space-y-2.5 mt-2">
              {myApps.map((app) => (
                <div
                  key={app.id}
                  className="border border-slate-200 rounded-xl p-3.5 bg-[#F0F6FC]/50 flex items-center justify-between gap-3"
                >
                  <div>
                    <p className="text-xs font-bold text-[#1A2B4C]">{app.teamTitle}</p>
                    <p className="text-[11px] text-slate-500 capitalize">Status: {app.status}</p>
                  </div>
                  {app.status === "pending" && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void handleWithdraw(app.id)}
                      className="h-7 text-xs"
                    >
                      Withdraw
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(manageTarget)} onOpenChange={(open) => !open && setManageTarget(null)}>
        <DialogContent className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-6 max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-[#1A2B4C]">
              Applications — {manageTarget?.title}
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500">
              Review applicants and accept or decline requests to join your team.
            </DialogDescription>
          </DialogHeader>
          {teamApps.length === 0 ? (
            <p className="text-xs text-slate-500 text-center py-6">No applications received yet.</p>
          ) : (
            <div className="space-y-2.5 mt-2">
              {teamApps.map((app) => (
                <div
                  key={app.id}
                  className="border border-slate-200 rounded-xl p-3.5 bg-[#F0F6FC]/40 space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-xs font-bold text-[#1A2B4C]">{app.applicantName}</p>
                      <p className="text-[11px] text-slate-500">{app.relevantSkills}</p>
                    </div>
                    <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full bg-[#E1F0FF] text-[#1E88E5]">
                      {app.status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600">{app.introduction}</p>
                  {app.status === "pending" && (
                    <div className="flex items-center justify-end gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void handleReview(app.id, "rejected")}
                        className="h-7 text-xs"
                      >
                        <UserX className="w-3.5 h-3.5 mr-1" /> Reject
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => void handleReview(app.id, "accepted")}
                        className="h-7 text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
                      >
                        <UserCheck className="w-3.5 h-3.5 mr-1" /> Accept
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
