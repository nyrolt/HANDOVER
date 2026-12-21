import crypto from "node:crypto";
import { sql } from "../../config/database";
import { FileStorageService } from "../../integrations/fileStorage.service";
import { AuditLogService } from "../security/auditLog.service";
import {
  assertCan,
  AuthorizationError,
  CreateLabDocumentSchema,
  CreateTeamApplicationSchema,
  CreateTeamPostSchema,
  CreateWorkspaceProjectSchema,
  CreateWorkspaceResourceSchema,
  ReviewTeamApplicationSchema,
  UpdateTeamPostSchema,
  UpdateWorkspaceProjectSchema,
  UpdateWorkspaceResourceSchema,
  type LabDocumentCategory,
  type LabDocumentDTO,
  type TeamApplicationDTO,
  type TeamMemberDTO,
  type TeamPostDTO,
  type User,
  type WorkspaceProjectContributorDTO,
  type WorkspaceProjectDTO,
  type WorkspaceResourceCategory,
  type WorkspaceResourceDTO,
  type WorkspaceVisibility,
} from "@handover/shared";

const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;
const MAX_COVER_BYTES = 5 * 1024 * 1024;
const ALLOWED_IMAGE_MIMES = new Set(["image/png", "image/jpeg"]);

class HttpError extends Error {
  public statusCode: number;
  constructor(message: string, statusCode: number) {
    super(message);
    this.statusCode = statusCode;
  }
}

function parseJsonArray(val: unknown): string[] {
  if (Array.isArray(val)) return val.map((v) => String(v));
  if (typeof val === "string") {
    try {
      const parsed: unknown = JSON.parse(val);
      return Array.isArray(parsed) ? parsed.map((v) => String(v)) : [];
    } catch {
      return [];
    }
  }
  return [];
}

interface UserScope {
  sectionId: string | null;
  courseName: string | null;
  projectGroupId: string | null;
}

const SCOPE_CACHE_TTL_MS = 30_000;
const SCOPE_CACHE_MAX_ENTRIES = 1_000;
const userScopeCache = new Map<string, { scope: UserScope; expiresAt: number }>();

async function resolveUserScope(user: User): Promise<UserScope> {
  if (user.role !== "student") {
    return { sectionId: null, courseName: null, projectGroupId: null };
  }
  const useCache = process.env["VITEST"] !== "true";
  const cacheKey = `${user.institutionId}:${user.id}`;
  if (useCache) {
    const cached = userScopeCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.scope;
    }
  }
  const rows = await sql<
    Array<{
      section_id: string | null;
      project_group_id: string | null;
      course_name: string | null;
    }>
  >`
    SELECT st.section_id, st.project_group_id, sec.course_name
    FROM public.students st
    LEFT JOIN public.sections sec ON sec.id = st.section_id AND sec.deleted_at IS NULL
    WHERE st.institution_id = ${user.institutionId}
      AND st.user_id = ${user.id}
      AND st.deleted_at IS NULL
    LIMIT 1
  `;
  const row = rows[0];
  const scope: UserScope = {
    sectionId: row?.section_id ?? null,
    courseName: row?.course_name ?? null,
    projectGroupId: row?.project_group_id ?? null,
  };
  if (useCache) {
    if (userScopeCache.size >= SCOPE_CACHE_MAX_ENTRIES) {
      const oldest = userScopeCache.keys().next().value;
      if (oldest !== undefined) userScopeCache.delete(oldest);
    }
    userScopeCache.set(cacheKey, { scope, expiresAt: Date.now() + SCOPE_CACHE_TTL_MS });
  }
  return scope;
}

async function saveUploadedFile(
  base64: string,
  rawFilename: string,
  folder: string,
  maxBytes: number,
  imagesOnly = false,
): Promise<{ storagePath: string; originalFilename: string; mimeType: string; size: number }> {
  const cleaned = base64.replace(/^data:.*?;base64,/, "");
  const buffer = Buffer.from(cleaned, "base64");
  if (buffer.length === 0 || buffer.length > maxBytes) {
    throw new HttpError(
      `File must be between 1 byte and ${Math.round(maxBytes / (1024 * 1024))} MB.`,
      400,
    );
  }
  const magic = FileStorageService.validateMagicBytes(buffer);
  if (!magic.valid) {
    throw new HttpError("Unsupported or invalid file signature.", 400);
  }
  if (imagesOnly && !ALLOWED_IMAGE_MIMES.has(magic.detectedMime)) {
    throw new HttpError("Only valid PNG or JPEG images are allowed.", 400);
  }
  const safeName = FileStorageService.sanitizeFilename(rawFilename || "file");
  const saved = await FileStorageService.saveBuffer(buffer, safeName, folder);
  return {
    storagePath: saved.storagePath,
    originalFilename: safeName,
    mimeType: magic.detectedMime,
    size: saved.fileSize,
  };
}

function canViewVisibility(
  visibility: string,
  ownerUserId: string,
  rowSectionId: string | null,
  rowCourseName: string | null,
  rowGroupId: string | null,
  user: User,
  scope: UserScope,
): boolean {
  if (ownerUserId === user.id || user.role === "admin") return true;
  if (visibility === "institution") return true;
  if (visibility === "private") return false;
  if (visibility === "section") {
    return Boolean(scope.sectionId && rowSectionId && scope.sectionId === rowSectionId);
  }
  if (visibility === "course") {
    return Boolean(
      scope.courseName &&
      rowCourseName &&
      scope.courseName.toLowerCase() === rowCourseName.toLowerCase(),
    );
  }
  if (visibility === "group") {
    return Boolean(scope.projectGroupId && rowGroupId && scope.projectGroupId === rowGroupId);
  }
  return false;
}

export class WorkspaceService {
  // =========================================================================
  // MODULE 1: STUDY NOTES VAULT
  // =========================================================================
  public static async listResources(
    user: User,
    filters: {
      search?: string;
      category?: string;
      subject?: string;
      visibility?: string;
      sort?: "newest" | "oldest";
      limit?: number;
      offset?: number;
    },
  ): Promise<WorkspaceResourceDTO[]> {
    assertCan(user, "read:workspace", "workspaceResource", { institutionId: user.institutionId });
    const limit = Math.min(Math.max(filters.limit ?? 50, 1), 100);
    const offset = Math.max(filters.offset ?? 0, 0);

    const [scope, rows] = await Promise.all([
      resolveUserScope(user),
      sql<
        Array<{
          id: string;
          institution_id: string;
          owner_user_id: string;
          owner_name: string | null;
          section_id: string | null;
          project_group_id: string | null;
          section_course_name: string | null;
          title: string;
          description: string;
          subject: string;
          semester: string;
          category: WorkspaceResourceCategory;
          tags: unknown;
          visibility: WorkspaceVisibility;
          resource_url: string | null;
          attachment_filename: string | null;
          attachment_storage_path: string | null;
          attachment_mime_type: string | null;
          attachment_size: number | null;
          created_at: Date | string;
          updated_at: Date | string;
        }>
      >`
        SELECT
          r.*,
          u.name AS owner_name,
          sec.course_name AS section_course_name
        FROM public.workspace_resources r
        LEFT JOIN public.users u ON u.id = r.owner_user_id
        LEFT JOIN public.sections sec ON sec.id = r.section_id
        WHERE r.institution_id = ${user.institutionId}
          AND r.deleted_at IS NULL
          ${filters.category ? sql`AND r.category = ${filters.category}` : sql``}
          ${filters.subject ? sql`AND LOWER(r.subject) = LOWER(${filters.subject})` : sql``}
          ${filters.visibility ? sql`AND r.visibility = ${filters.visibility}` : sql``}
          ${
            filters.search
              ? sql`AND (r.title ILIKE ${`%${filters.search}%`} OR r.description ILIKE ${`%${filters.search}%`} OR r.subject ILIKE ${`%${filters.search}%`})`
              : sql``
          }
        ORDER BY r.created_at ${filters.sort === "oldest" ? sql`ASC` : sql`DESC`}
        LIMIT ${limit} OFFSET ${offset}
      `,
    ]);

    return rows
      .filter((r) =>
        canViewVisibility(
          r.visibility,
          r.owner_user_id,
          r.section_id,
          r.section_course_name,
          r.project_group_id,
          user,
          scope,
        ),
      )
      .map((r) => ({
        id: r.id,
        institutionId: r.institution_id,
        ownerUserId: r.owner_user_id,
        ownerName: r.owner_name || "Student",
        sectionId: r.section_id,
        projectGroupId: r.project_group_id,
        title: r.title,
        description: r.description,
        subject: r.subject,
        semester: r.semester,
        category: r.category,
        tags: parseJsonArray(r.tags),
        visibility: r.visibility,
        resourceUrl: r.resource_url,
        hasAttachment: Boolean(r.attachment_storage_path),
        attachmentFilename: r.attachment_filename,
        attachmentMimeType: r.attachment_mime_type,
        attachmentSize: r.attachment_size,
        createdAt: new Date(r.created_at).toISOString(),
        updatedAt: new Date(r.updated_at).toISOString(),
      }));
  }

  public static async createResource(user: User, rawInput: unknown): Promise<WorkspaceResourceDTO> {
    assertCan(user, "create:workspace", "workspaceResource", { institutionId: user.institutionId });
    const parsed = CreateWorkspaceResourceSchema.parse(rawInput);
    const scope = await resolveUserScope(user);

    let savedFile: Awaited<ReturnType<typeof saveUploadedFile>> | null = null;
    if (parsed.attachmentBase64) {
      savedFile = await saveUploadedFile(
        parsed.attachmentBase64,
        parsed.attachmentFilename || "resource.pdf",
        "workspace-resources",
        MAX_ATTACHMENT_BYTES,
      );
    }

    const id = `res_${crypto.randomUUID()}`;
    try {
      const [row] = await sql<
        Array<{ id: string; created_at: Date | string; updated_at: Date | string }>
      >`
        INSERT INTO public.workspace_resources (
          id, institution_id, owner_user_id, section_id, project_group_id,
          title, description, subject, semester, category, tags, visibility,
          resource_url, attachment_filename, attachment_storage_path, attachment_mime_type, attachment_size
        ) VALUES (
          ${id}, ${user.institutionId}, ${user.id}, ${scope.sectionId}, ${scope.projectGroupId},
          ${parsed.title}, ${parsed.description}, ${parsed.subject}, ${parsed.semester},
          ${parsed.category}, ${JSON.stringify(parsed.tags)}::jsonb, ${parsed.visibility},
          ${parsed.resourceUrl || null},
          ${savedFile?.originalFilename ?? null},
          ${savedFile?.storagePath ?? null},
          ${savedFile?.mimeType ?? null},
          ${savedFile?.size ?? null}
        )
        RETURNING id, created_at, updated_at
      `;

      await AuditLogService.record({
        institutionId: user.institutionId,
        actorUserId: user.id,
        actorRole: user.role,
        action: "workspace.resource.create",
        resourceType: "workspaceResource",
        resourceId: id,
        outcome: "SUCCESS",
      });

      return {
        id,
        institutionId: user.institutionId,
        ownerUserId: user.id,
        ownerName: user.name,
        sectionId: scope.sectionId,
        projectGroupId: scope.projectGroupId,
        title: parsed.title,
        description: parsed.description,
        subject: parsed.subject,
        semester: parsed.semester,
        category: parsed.category,
        tags: parsed.tags,
        visibility: parsed.visibility,
        resourceUrl: parsed.resourceUrl || null,
        hasAttachment: Boolean(savedFile),
        attachmentFilename: savedFile?.originalFilename ?? null,
        attachmentMimeType: savedFile?.mimeType ?? null,
        attachmentSize: savedFile?.size ?? null,
        createdAt: new Date(row?.created_at ?? Date.now()).toISOString(),
        updatedAt: new Date(row?.updated_at ?? Date.now()).toISOString(),
      };
    } catch (err) {
      if (savedFile) {
        await FileStorageService.deleteFile(savedFile.storagePath).catch(() => {});
      }
      throw err;
    }
  }

  public static async updateResource(
    user: User,
    id: string,
    rawInput: unknown,
  ): Promise<WorkspaceResourceDTO | null> {
    const parsed = UpdateWorkspaceResourceSchema.parse(rawInput);
    const [existing] = await sql<
      Array<{
        id: string;
        owner_user_id: string;
        attachment_storage_path: string | null;
      }>
    >`
      SELECT id, owner_user_id, attachment_storage_path
      FROM public.workspace_resources
      WHERE id = ${id} AND institution_id = ${user.institutionId} AND deleted_at IS NULL
      LIMIT 1
    `;
    if (!existing) return null;

    assertCan(user, "update:workspace", "workspaceResource", {
      institutionId: user.institutionId,
      targetUserId: existing.owner_user_id,
    });

    let newFile: Awaited<ReturnType<typeof saveUploadedFile>> | null = null;
    if (parsed.attachmentBase64) {
      newFile = await saveUploadedFile(
        parsed.attachmentBase64,
        parsed.attachmentFilename || "resource.pdf",
        "workspace-resources",
        MAX_ATTACHMENT_BYTES,
      );
    }

    await sql`
      UPDATE public.workspace_resources
      SET
        title = COALESCE(${parsed.title ?? null}, title),
        description = COALESCE(${parsed.description ?? null}, description),
        subject = COALESCE(${parsed.subject ?? null}, subject),
        semester = COALESCE(${parsed.semester ?? null}, semester),
        category = COALESCE(${parsed.category ?? null}, category),
        tags = COALESCE(${parsed.tags ? JSON.stringify(parsed.tags) : null}::jsonb, tags),
        visibility = COALESCE(${parsed.visibility ?? null}, visibility),
        resource_url = COALESCE(${parsed.resourceUrl ?? null}, resource_url),
        attachment_filename = COALESCE(${newFile?.originalFilename ?? null}, attachment_filename),
        attachment_storage_path = COALESCE(${newFile?.storagePath ?? null}, attachment_storage_path),
        attachment_mime_type = COALESCE(${newFile?.mimeType ?? null}, attachment_mime_type),
        attachment_size = COALESCE(${newFile?.size ?? null}, attachment_size),
        updated_at = NOW()
      WHERE id = ${id} AND institution_id = ${user.institutionId} AND deleted_at IS NULL
    `;

    if (newFile && existing.attachment_storage_path) {
      await FileStorageService.deleteFile(existing.attachment_storage_path).catch(() => {});
    }

    const updatedList = await this.listResources(user, { limit: 100 });
    return updatedList.find((r) => r.id === id) ?? null;
  }

  public static async deleteResource(user: User, id: string): Promise<boolean> {
    const [existing] = await sql<
      Array<{ id: string; owner_user_id: string; attachment_storage_path: string | null }>
    >`
      SELECT id, owner_user_id, attachment_storage_path
      FROM public.workspace_resources
      WHERE id = ${id} AND institution_id = ${user.institutionId} AND deleted_at IS NULL
      LIMIT 1
    `;
    if (!existing) return false;

    assertCan(user, "delete:workspace", "workspaceResource", {
      institutionId: user.institutionId,
      targetUserId: existing.owner_user_id,
    });

    await sql`
      UPDATE public.workspace_resources
      SET deleted_at = NOW(), updated_at = NOW()
      WHERE id = ${id} AND institution_id = ${user.institutionId}
    `;
    if (existing.attachment_storage_path) {
      await FileStorageService.deleteFile(existing.attachment_storage_path).catch(() => {});
    }
    return true;
  }

  public static async getResourceAttachment(
    user: User,
    id: string,
  ): Promise<{ buffer: Buffer; filename: string; mimeType: string } | null> {
    assertCan(user, "read:workspace", "workspaceResource", { institutionId: user.institutionId });
    const [scope, resourceRows] = await Promise.all([
      resolveUserScope(user),
      sql<
        Array<{
          owner_user_id: string;
          section_id: string | null;
          project_group_id: string | null;
          section_course_name: string | null;
          visibility: string;
          attachment_filename: string | null;
          attachment_storage_path: string | null;
          attachment_mime_type: string | null;
        }>
      >`
        SELECT r.owner_user_id, r.section_id, r.project_group_id, r.visibility,
               r.attachment_filename, r.attachment_storage_path, r.attachment_mime_type,
               sec.course_name AS section_course_name
        FROM public.workspace_resources r
        LEFT JOIN public.sections sec ON sec.id = r.section_id
        WHERE r.id = ${id} AND r.institution_id = ${user.institutionId} AND r.deleted_at IS NULL
        LIMIT 1
      `,
    ]);
    const [row] = resourceRows;
    if (!row || !row.attachment_storage_path) return null;
    if (
      !canViewVisibility(
        row.visibility,
        row.owner_user_id,
        row.section_id,
        row.section_course_name,
        row.project_group_id,
        user,
        scope,
      )
    ) {
      throw new AuthorizationError("You do not have access to this resource.", "FORBIDDEN");
    }
    const buffer = await FileStorageService.readFile(row.attachment_storage_path);
    return {
      buffer,
      filename: row.attachment_filename || "resource",
      mimeType: row.attachment_mime_type || "application/octet-stream",
    };
  }

  // =========================================================================
  // MODULE 2A: PROJECTS SHOWCASE
  // =========================================================================
  public static async listProjects(
    user: User,
    filters: { search?: string; subject?: string; technology?: string; category?: string },
  ): Promise<WorkspaceProjectDTO[]> {
    assertCan(user, "read:workspace", "workspaceProject", { institutionId: user.institutionId });
    const [scope, rows] = await Promise.all([
      resolveUserScope(user),
      sql<
        Array<{
          id: string;
          institution_id: string;
          owner_user_id: string;
          owner_name: string | null;
          section_id: string | null;
          section_course_name: string | null;
          title: string;
          short_description: string;
          detailed_description: string;
          category: string;
          subject: string;
          semester: string;
          technologies: unknown;
          skills: unknown;
          github_url: string | null;
          live_url: string | null;
          cover_storage_path: string | null;
          attachment_filename: string | null;
          attachment_storage_path: string | null;
          attachment_mime_type: string | null;
          attachment_size: number | null;
          visibility: "private" | "section" | "course" | "institution";
          status: "active" | "archived";
          created_at: Date | string;
          updated_at: Date | string;
        }>
      >`
        SELECT p.*, u.name AS owner_name, sec.course_name AS section_course_name
        FROM public.workspace_projects p
        LEFT JOIN public.users u ON u.id = p.owner_user_id
        LEFT JOIN public.sections sec ON sec.id = p.section_id
        WHERE p.institution_id = ${user.institutionId}
          AND p.deleted_at IS NULL
          ${filters.category ? sql`AND LOWER(p.category) = LOWER(${filters.category})` : sql``}
          ${filters.subject ? sql`AND LOWER(p.subject) = LOWER(${filters.subject})` : sql``}
          ${
            filters.search
              ? sql`AND (p.title ILIKE ${`%${filters.search}%`} OR p.short_description ILIKE ${`%${filters.search}%`} OR p.subject ILIKE ${`%${filters.search}%`})`
              : sql``
          }
        ORDER BY p.created_at DESC
        LIMIT 100
      `,
    ]);

    const visibleRows = rows.filter((p) => {
      if (
        !canViewVisibility(
          p.visibility,
          p.owner_user_id,
          p.section_id,
          p.section_course_name,
          null,
          user,
          scope,
        )
      ) {
        return false;
      }
      if (filters.technology) {
        const techs = parseJsonArray(p.technologies).map((t) => t.toLowerCase());
        if (!techs.some((t) => t.includes(filters.technology!.toLowerCase()))) return false;
      }
      return true;
    });

    const projectIds = visibleRows.map((p) => p.id);
    const contribMap = new Map<string, WorkspaceProjectContributorDTO[]>();
    if (projectIds.length > 0) {
      const contribs = await sql<
        Array<{
          id: string;
          project_id: string;
          user_id: string | null;
          display_name: string;
          role: string;
        }>
      >`
        SELECT id, project_id, user_id, display_name, role
        FROM public.workspace_project_contributors
        WHERE institution_id = ${user.institutionId}
          AND project_id = ANY(${projectIds})
        ORDER BY created_at ASC
      `;
      for (const c of contribs) {
        const list = contribMap.get(c.project_id) ?? [];
        list.push({ id: c.id, userId: c.user_id, displayName: c.display_name, role: c.role });
        contribMap.set(c.project_id, list);
      }
    }

    return visibleRows.map((p) => ({
      id: p.id,
      institutionId: p.institution_id,
      ownerUserId: p.owner_user_id,
      ownerName: p.owner_name || "Student",
      sectionId: p.section_id,
      title: p.title,
      shortDescription: p.short_description,
      detailedDescription: p.detailed_description,
      category: p.category,
      subject: p.subject,
      semester: p.semester,
      technologies: parseJsonArray(p.technologies),
      skills: parseJsonArray(p.skills),
      githubUrl: p.github_url,
      liveUrl: p.live_url,
      hasCover: Boolean(p.cover_storage_path),
      hasAttachment: Boolean(p.attachment_storage_path),
      attachmentFilename: p.attachment_filename,
      attachmentMimeType: p.attachment_mime_type,
      attachmentSize: p.attachment_size,
      visibility: p.visibility,
      status: p.status,
      contributors: contribMap.get(p.id) ?? [],
      createdAt: new Date(p.created_at).toISOString(),
      updatedAt: new Date(p.updated_at).toISOString(),
    }));
  }

  public static async createProject(user: User, rawInput: unknown): Promise<WorkspaceProjectDTO> {
    assertCan(user, "create:workspace", "workspaceProject", { institutionId: user.institutionId });
    const parsed = CreateWorkspaceProjectSchema.parse(rawInput);
    const scope = await resolveUserScope(user);

    let savedAttachment: Awaited<ReturnType<typeof saveUploadedFile>> | null = null;
    let savedCover: Awaited<ReturnType<typeof saveUploadedFile>> | null = null;
    if (parsed.attachmentBase64) {
      savedAttachment = await saveUploadedFile(
        parsed.attachmentBase64,
        parsed.attachmentFilename || "project-doc.pdf",
        "workspace-projects",
        MAX_ATTACHMENT_BYTES,
      );
    }
    if (parsed.coverBase64) {
      savedCover = await saveUploadedFile(
        parsed.coverBase64,
        "cover.png",
        "workspace-project-covers",
        MAX_COVER_BYTES,
        true,
      );
    }

    const id = `wprj_${crypto.randomUUID()}`;
    try {
      await sql`
        INSERT INTO public.workspace_projects (
          id, institution_id, owner_user_id, section_id, title, short_description,
          detailed_description, category, subject, semester, technologies, skills,
          github_url, live_url, cover_storage_path, cover_mime_type,
          attachment_filename, attachment_storage_path, attachment_mime_type, attachment_size,
          visibility, status
        ) VALUES (
          ${id}, ${user.institutionId}, ${user.id}, ${scope.sectionId}, ${parsed.title},
          ${parsed.shortDescription}, ${parsed.detailedDescription}, ${parsed.category},
          ${parsed.subject}, ${parsed.semester},
          ${JSON.stringify(parsed.technologies)}::jsonb,
          ${JSON.stringify(parsed.skills)}::jsonb,
          ${parsed.githubUrl || null}, ${parsed.liveUrl || null},
          ${savedCover?.storagePath ?? null}, ${savedCover?.mimeType ?? null},
          ${savedAttachment?.originalFilename ?? null}, ${savedAttachment?.storagePath ?? null},
          ${savedAttachment?.mimeType ?? null}, ${savedAttachment?.size ?? null},
          ${parsed.visibility}, ${parsed.status}
        )
      `;

      const contributorsList: WorkspaceProjectContributorDTO[] = [];
      const ownerContribId = `wpc_${crypto.randomUUID()}`;
      await sql`
        INSERT INTO public.workspace_project_contributors (id, project_id, institution_id, user_id, display_name, role)
        VALUES (${ownerContribId}, ${id}, ${user.institutionId}, ${user.id}, ${user.name}, 'Owner')
        ON CONFLICT (project_id, user_id) DO NOTHING
      `;
      contributorsList.push({
        id: ownerContribId,
        userId: user.id,
        displayName: user.name,
        role: "Owner",
      });

      for (const c of parsed.contributors) {
        if (c.userId === user.id) continue;
        const cid = `wpc_${crypto.randomUUID()}`;
        await sql`
          INSERT INTO public.workspace_project_contributors (id, project_id, institution_id, user_id, display_name, role)
          VALUES (${cid}, ${id}, ${user.institutionId}, ${c.userId || null}, ${c.displayName}, ${c.role || "Contributor"})
          ON CONFLICT (project_id, user_id) DO NOTHING
        `;
        contributorsList.push({
          id: cid,
          userId: c.userId || null,
          displayName: c.displayName,
          role: c.role || "Contributor",
        });
      }

      const now = new Date().toISOString();
      return {
        id,
        institutionId: user.institutionId,
        ownerUserId: user.id,
        ownerName: user.name,
        sectionId: scope.sectionId,
        title: parsed.title,
        shortDescription: parsed.shortDescription,
        detailedDescription: parsed.detailedDescription,
        category: parsed.category,
        subject: parsed.subject,
        semester: parsed.semester,
        technologies: parsed.technologies,
        skills: parsed.skills,
        githubUrl: parsed.githubUrl || null,
        liveUrl: parsed.liveUrl || null,
        hasCover: Boolean(savedCover),
        hasAttachment: Boolean(savedAttachment),
        attachmentFilename: savedAttachment?.originalFilename ?? null,
        attachmentMimeType: savedAttachment?.mimeType ?? null,
        attachmentSize: savedAttachment?.size ?? null,
        visibility: parsed.visibility,
        status: parsed.status,
        contributors: contributorsList,
        createdAt: now,
        updatedAt: now,
      };
    } catch (err) {
      if (savedAttachment)
        await FileStorageService.deleteFile(savedAttachment.storagePath).catch(() => {});
      if (savedCover) await FileStorageService.deleteFile(savedCover.storagePath).catch(() => {});
      throw err;
    }
  }

  public static async updateProject(
    user: User,
    id: string,
    rawInput: unknown,
  ): Promise<WorkspaceProjectDTO | null> {
    const parsed = UpdateWorkspaceProjectSchema.parse(rawInput);
    const [existing] = await sql<
      Array<{ id: string; owner_user_id: string; attachment_storage_path: string | null }>
    >`
      SELECT id, owner_user_id, attachment_storage_path
      FROM public.workspace_projects
      WHERE id = ${id} AND institution_id = ${user.institutionId} AND deleted_at IS NULL
      LIMIT 1
    `;
    if (!existing) return null;

    assertCan(user, "update:workspace", "workspaceProject", {
      institutionId: user.institutionId,
      targetUserId: existing.owner_user_id,
    });

    await sql`
      UPDATE public.workspace_projects
      SET
        title = COALESCE(${parsed.title ?? null}, title),
        short_description = COALESCE(${parsed.shortDescription ?? null}, short_description),
        detailed_description = COALESCE(${parsed.detailedDescription ?? null}, detailed_description),
        category = COALESCE(${parsed.category ?? null}, category),
        subject = COALESCE(${parsed.subject ?? null}, subject),
        semester = COALESCE(${parsed.semester ?? null}, semester),
        technologies = COALESCE(${parsed.technologies ? JSON.stringify(parsed.technologies) : null}::jsonb, technologies),
        skills = COALESCE(${parsed.skills ? JSON.stringify(parsed.skills) : null}::jsonb, skills),
        github_url = COALESCE(${parsed.githubUrl ?? null}, github_url),
        live_url = COALESCE(${parsed.liveUrl ?? null}, live_url),
        visibility = COALESCE(${parsed.visibility ?? null}, visibility),
        status = COALESCE(${parsed.status ?? null}, status),
        updated_at = NOW()
      WHERE id = ${id} AND institution_id = ${user.institutionId} AND deleted_at IS NULL
    `;

    const all = await this.listProjects(user, {});
    return all.find((p) => p.id === id) ?? null;
  }

  public static async deleteProject(user: User, id: string): Promise<boolean> {
    const [existing] = await sql<
      Array<{
        id: string;
        owner_user_id: string;
        attachment_storage_path: string | null;
        cover_storage_path: string | null;
      }>
    >`
      SELECT id, owner_user_id, attachment_storage_path, cover_storage_path
      FROM public.workspace_projects
      WHERE id = ${id} AND institution_id = ${user.institutionId} AND deleted_at IS NULL
      LIMIT 1
    `;
    if (!existing) return false;

    assertCan(user, "delete:workspace", "workspaceProject", {
      institutionId: user.institutionId,
      targetUserId: existing.owner_user_id,
    });

    await sql`
      UPDATE public.workspace_projects
      SET deleted_at = NOW(), updated_at = NOW()
      WHERE id = ${id} AND institution_id = ${user.institutionId}
    `;
    if (existing.attachment_storage_path) {
      await FileStorageService.deleteFile(existing.attachment_storage_path).catch(() => {});
    }
    if (existing.cover_storage_path) {
      await FileStorageService.deleteFile(existing.cover_storage_path).catch(() => {});
    }
    return true;
  }

  public static async getProjectAttachment(
    user: User,
    id: string,
  ): Promise<{ buffer: Buffer; filename: string; mimeType: string } | null> {
    assertCan(user, "read:workspace", "workspaceProject", { institutionId: user.institutionId });
    const [scope, projectRows] = await Promise.all([
      resolveUserScope(user),
      sql<
        Array<{
          owner_user_id: string;
          section_id: string | null;
          section_course_name: string | null;
          visibility: string;
          attachment_filename: string | null;
          attachment_storage_path: string | null;
          attachment_mime_type: string | null;
        }>
      >`
        SELECT p.owner_user_id, p.section_id, p.visibility,
               p.attachment_filename, p.attachment_storage_path, p.attachment_mime_type,
               sec.course_name AS section_course_name
        FROM public.workspace_projects p
        LEFT JOIN public.sections sec ON sec.id = p.section_id
        WHERE p.id = ${id} AND p.institution_id = ${user.institutionId} AND p.deleted_at IS NULL
        LIMIT 1
      `,
    ]);
    const [row] = projectRows;
    if (!row || !row.attachment_storage_path) return null;
    if (
      !canViewVisibility(
        row.visibility,
        row.owner_user_id,
        row.section_id,
        row.section_course_name,
        null,
        user,
        scope,
      )
    ) {
      throw new AuthorizationError(
        "You do not have access to this project attachment.",
        "FORBIDDEN",
      );
    }
    const buffer = await FileStorageService.readFile(row.attachment_storage_path);
    return {
      buffer,
      filename: row.attachment_filename || "project-attachment",
      mimeType: row.attachment_mime_type || "application/octet-stream",
    };
  }

  // =========================================================================
  // MODULE 2B: LAB REPOSITORY
  // =========================================================================
  public static async listLabDocuments(
    user: User,
    filters: { search?: string; category?: string; subject?: string; sort?: "newest" | "oldest" },
  ): Promise<LabDocumentDTO[]> {
    assertCan(user, "read:workspace", "labDocument", { institutionId: user.institutionId });
    const [scope, rows] = await Promise.all([
      resolveUserScope(user),
      sql<
        Array<{
          id: string;
          institution_id: string;
          owner_user_id: string;
          owner_name: string | null;
          section_id: string | null;
          section_course_name: string | null;
          title: string;
          description: string;
          subject: string;
          semester: string;
          experiment_number: string | null;
          category: LabDocumentCategory;
          visibility: "private" | "section" | "course" | "institution";
          original_filename: string;
          file_mime_type: string;
          file_size: number;
          created_at: Date | string;
          updated_at: Date | string;
        }>
      >`
        SELECT d.*, u.name AS owner_name, sec.course_name AS section_course_name
        FROM public.workspace_lab_documents d
        LEFT JOIN public.users u ON u.id = d.owner_user_id
        LEFT JOIN public.sections sec ON sec.id = d.section_id
        WHERE d.institution_id = ${user.institutionId}
          AND d.deleted_at IS NULL
          ${filters.category ? sql`AND d.category = ${filters.category}` : sql``}
          ${filters.subject ? sql`AND LOWER(d.subject) = LOWER(${filters.subject})` : sql``}
          ${
            filters.search
              ? sql`AND (d.title ILIKE ${`%${filters.search}%`} OR d.description ILIKE ${`%${filters.search}%`} OR d.subject ILIKE ${`%${filters.search}%`})`
              : sql``
          }
        ORDER BY d.created_at ${filters.sort === "oldest" ? sql`ASC` : sql`DESC`}
        LIMIT 100
      `,
    ]);

    return rows
      .filter((d) =>
        canViewVisibility(
          d.visibility,
          d.owner_user_id,
          d.section_id,
          d.section_course_name,
          null,
          user,
          scope,
        ),
      )
      .map((d) => ({
        id: d.id,
        institutionId: d.institution_id,
        ownerUserId: d.owner_user_id,
        ownerName: d.owner_name || "Student",
        sectionId: d.section_id,
        title: d.title,
        description: d.description,
        subject: d.subject,
        semester: d.semester,
        experimentNumber: d.experiment_number,
        category: d.category,
        visibility: d.visibility,
        originalFilename: d.original_filename,
        fileMimeType: d.file_mime_type,
        fileSize: d.file_size,
        createdAt: new Date(d.created_at).toISOString(),
        updatedAt: new Date(d.updated_at).toISOString(),
      }));
  }

  public static async createLabDocument(user: User, rawInput: unknown): Promise<LabDocumentDTO> {
    assertCan(user, "create:workspace", "labDocument", { institutionId: user.institutionId });
    const parsed = CreateLabDocumentSchema.parse(rawInput);
    const scope = await resolveUserScope(user);
    const saved = await saveUploadedFile(
      parsed.fileBase64,
      parsed.filename,
      "workspace-lab-docs",
      MAX_ATTACHMENT_BYTES,
    );

    const id = `lab_${crypto.randomUUID()}`;
    try {
      await sql`
        INSERT INTO public.workspace_lab_documents (
          id, institution_id, owner_user_id, section_id, title, description,
          subject, semester, experiment_number, category, visibility,
          original_filename, storage_path, file_mime_type, file_size
        ) VALUES (
          ${id}, ${user.institutionId}, ${user.id}, ${scope.sectionId},
          ${parsed.title}, ${parsed.description}, ${parsed.subject}, ${parsed.semester},
          ${parsed.experimentNumber || null}, ${parsed.category}, ${parsed.visibility},
          ${saved.originalFilename}, ${saved.storagePath}, ${saved.mimeType}, ${saved.size}
        )
      `;
      const now = new Date().toISOString();
      return {
        id,
        institutionId: user.institutionId,
        ownerUserId: user.id,
        ownerName: user.name,
        sectionId: scope.sectionId,
        title: parsed.title,
        description: parsed.description,
        subject: parsed.subject,
        semester: parsed.semester,
        experimentNumber: parsed.experimentNumber || null,
        category: parsed.category,
        visibility: parsed.visibility,
        originalFilename: saved.originalFilename,
        fileMimeType: saved.mimeType,
        fileSize: saved.size,
        createdAt: now,
        updatedAt: now,
      };
    } catch (err) {
      await FileStorageService.deleteFile(saved.storagePath).catch(() => {});
      throw err;
    }
  }

  public static async deleteLabDocument(user: User, id: string): Promise<boolean> {
    const [existing] = await sql<
      Array<{ id: string; owner_user_id: string; storage_path: string }>
    >`
      SELECT id, owner_user_id, storage_path
      FROM public.workspace_lab_documents
      WHERE id = ${id} AND institution_id = ${user.institutionId} AND deleted_at IS NULL
      LIMIT 1
    `;
    if (!existing) return false;

    assertCan(user, "delete:workspace", "labDocument", {
      institutionId: user.institutionId,
      targetUserId: existing.owner_user_id,
    });

    await sql`
      UPDATE public.workspace_lab_documents
      SET deleted_at = NOW(), updated_at = NOW()
      WHERE id = ${id} AND institution_id = ${user.institutionId}
    `;
    await FileStorageService.deleteFile(existing.storage_path).catch(() => {});
    return true;
  }

  public static async getLabDocumentFile(
    user: User,
    id: string,
  ): Promise<{ buffer: Buffer; filename: string; mimeType: string } | null> {
    assertCan(user, "read:workspace", "labDocument", { institutionId: user.institutionId });
    const [scope, docRows] = await Promise.all([
      resolveUserScope(user),
      sql<
        Array<{
          owner_user_id: string;
          section_id: string | null;
          section_course_name: string | null;
          visibility: string;
          original_filename: string;
          storage_path: string;
          file_mime_type: string;
        }>
      >`
        SELECT d.owner_user_id, d.section_id, d.visibility,
               d.original_filename, d.storage_path, d.file_mime_type,
               sec.course_name AS section_course_name
        FROM public.workspace_lab_documents d
        LEFT JOIN public.sections sec ON sec.id = d.section_id
        WHERE d.id = ${id} AND d.institution_id = ${user.institutionId} AND d.deleted_at IS NULL
        LIMIT 1
      `,
    ]);
    const [row] = docRows;
    if (!row) return null;
    if (
      !canViewVisibility(
        row.visibility,
        row.owner_user_id,
        row.section_id,
        row.section_course_name,
        null,
        user,
        scope,
      )
    ) {
      throw new AuthorizationError("You do not have access to this lab document.", "FORBIDDEN");
    }
    const buffer = await FileStorageService.readFile(row.storage_path);
    return { buffer, filename: row.original_filename, mimeType: row.file_mime_type };
  }

  // =========================================================================
  // MODULE 3: TEAM FINDER
  // =========================================================================
  public static async listTeamPosts(
    user: User,
    filters: { search?: string; subject?: string; status?: string },
  ): Promise<TeamPostDTO[]> {
    assertCan(user, "read:workspace", "teamPost", { institutionId: user.institutionId });
    const [scope, rows] = await Promise.all([
      resolveUserScope(user),
      sql<
        Array<{
          id: string;
          institution_id: string;
          leader_user_id: string;
          leader_name: string | null;
          section_id: string | null;
          section_course_name: string | null;
          title: string;
          description: string;
          category: string;
          subject: string;
          required_skills: unknown;
          technologies: unknown;
          roles_recruiting: unknown;
          max_members: number;
          current_members: number;
          collaboration_preferences: string;
          application_instructions: string;
          deadline: Date | string | null;
          visibility: "section" | "course" | "institution";
          status: "open" | "closed";
          created_at: Date | string;
          updated_at: Date | string;
        }>
      >`
        SELECT t.*, u.name AS leader_name, sec.course_name AS section_course_name
        FROM public.workspace_team_posts t
        LEFT JOIN public.users u ON u.id = t.leader_user_id
        LEFT JOIN public.sections sec ON sec.id = t.section_id
        WHERE t.institution_id = ${user.institutionId}
          AND t.deleted_at IS NULL
          ${filters.status ? sql`AND t.status = ${filters.status}` : sql``}
          ${filters.subject ? sql`AND LOWER(t.subject) = LOWER(${filters.subject})` : sql``}
          ${
            filters.search
              ? sql`AND (t.title ILIKE ${`%${filters.search}%`} OR t.description ILIKE ${`%${filters.search}%`} OR t.subject ILIKE ${`%${filters.search}%`})`
              : sql``
          }
        ORDER BY t.created_at DESC
        LIMIT 100
      `,
    ]);

    const visible = rows.filter((t) =>
      canViewVisibility(
        t.visibility,
        t.leader_user_id,
        t.section_id,
        t.section_course_name,
        null,
        user,
        scope,
      ),
    );

    const postIds = visible.map((t) => t.id);
    const membersMap = new Map<string, TeamMemberDTO[]>();
    const myAppMap = new Map<string, "pending" | "accepted" | "rejected" | "withdrawn">();

    if (postIds.length > 0) {
      const [members, myApps] = await Promise.all([
        sql<
          Array<{
            id: string;
            team_post_id: string;
            user_id: string;
            display_name: string | null;
            role: string;
            created_at: Date | string;
          }>
        >`
          SELECT m.id, m.team_post_id, m.user_id, u.name AS display_name, m.role, m.created_at
          FROM public.workspace_team_members m
          LEFT JOIN public.users u ON u.id = m.user_id
          WHERE m.institution_id = ${user.institutionId}
            AND m.team_post_id = ANY(${postIds})
          ORDER BY m.created_at ASC
        `,
        sql<
          Array<{ team_post_id: string; status: "pending" | "accepted" | "rejected" | "withdrawn" }>
        >`
          SELECT team_post_id, status
          FROM public.workspace_team_applications
          WHERE institution_id = ${user.institutionId}
            AND applicant_user_id = ${user.id}
            AND team_post_id = ANY(${postIds})
        `,
      ]);
      for (const m of members) {
        const list = membersMap.get(m.team_post_id) ?? [];
        list.push({
          id: m.id,
          userId: m.user_id,
          displayName: m.display_name || "Member",
          role: m.role,
          createdAt: new Date(m.created_at).toISOString(),
        });
        membersMap.set(m.team_post_id, list);
      }
      for (const a of myApps) {
        myAppMap.set(a.team_post_id, a.status);
      }
    }

    return visible.map((t) => ({
      id: t.id,
      institutionId: t.institution_id,
      leaderUserId: t.leader_user_id,
      leaderName: t.leader_name || "Student",
      sectionId: t.section_id,
      title: t.title,
      description: t.description,
      category: t.category,
      subject: t.subject,
      requiredSkills: parseJsonArray(t.required_skills),
      technologies: parseJsonArray(t.technologies),
      rolesRecruiting: parseJsonArray(t.roles_recruiting),
      maxMembers: t.max_members,
      currentMembers: t.current_members,
      availablePositions: Math.max(0, t.max_members - t.current_members),
      collaborationPreferences: t.collaboration_preferences,
      applicationInstructions: t.application_instructions,
      deadline: t.deadline ? new Date(t.deadline).toISOString().slice(0, 10) : null,
      visibility: t.visibility,
      status: t.status,
      members: membersMap.get(t.id) ?? [],
      myApplicationStatus: myAppMap.get(t.id) ?? null,
      createdAt: new Date(t.created_at).toISOString(),
      updatedAt: new Date(t.updated_at).toISOString(),
    }));
  }

  public static async createTeamPost(user: User, rawInput: unknown): Promise<TeamPostDTO> {
    assertCan(user, "create:workspace", "teamPost", { institutionId: user.institutionId });
    const parsed = CreateTeamPostSchema.parse(rawInput);
    if (parsed.currentMembers > parsed.maxMembers) {
      throw new HttpError("Current team size cannot exceed maximum capacity.", 400);
    }
    const scope = await resolveUserScope(user);
    const id = `team_${crypto.randomUUID()}`;
    const memberId = `tmem_${crypto.randomUUID()}`;

    await sql`
      INSERT INTO public.workspace_team_posts (
        id, institution_id, leader_user_id, section_id, title, description,
        category, subject, required_skills, technologies, roles_recruiting,
        max_members, current_members, collaboration_preferences, application_instructions,
        deadline, visibility, status
      ) VALUES (
        ${id}, ${user.institutionId}, ${user.id}, ${scope.sectionId},
        ${parsed.title}, ${parsed.description}, ${parsed.category}, ${parsed.subject},
        ${JSON.stringify(parsed.requiredSkills)}::jsonb,
        ${JSON.stringify(parsed.technologies)}::jsonb,
        ${JSON.stringify(parsed.rolesRecruiting)}::jsonb,
        ${parsed.maxMembers}, ${parsed.currentMembers},
        ${parsed.collaborationPreferences}, ${parsed.applicationInstructions},
        ${parsed.deadline || null}, ${parsed.visibility}, 'open'
      )
    `;

    await sql`
      INSERT INTO public.workspace_team_members (id, team_post_id, institution_id, user_id, role)
      VALUES (${memberId}, ${id}, ${user.institutionId}, ${user.id}, 'Leader')
    `;

    const now = new Date().toISOString();
    return {
      id,
      institutionId: user.institutionId,
      leaderUserId: user.id,
      leaderName: user.name,
      sectionId: scope.sectionId,
      title: parsed.title,
      description: parsed.description,
      category: parsed.category,
      subject: parsed.subject,
      requiredSkills: parsed.requiredSkills,
      technologies: parsed.technologies,
      rolesRecruiting: parsed.rolesRecruiting,
      maxMembers: parsed.maxMembers,
      currentMembers: parsed.currentMembers,
      availablePositions: Math.max(0, parsed.maxMembers - parsed.currentMembers),
      collaborationPreferences: parsed.collaborationPreferences,
      applicationInstructions: parsed.applicationInstructions,
      deadline: parsed.deadline || null,
      visibility: parsed.visibility,
      status: "open",
      members: [
        { id: memberId, userId: user.id, displayName: user.name, role: "Leader", createdAt: now },
      ],
      myApplicationStatus: null,
      createdAt: now,
      updatedAt: now,
    };
  }

  public static async updateTeamPost(
    user: User,
    id: string,
    rawInput: unknown,
  ): Promise<TeamPostDTO | null> {
    const parsed = UpdateTeamPostSchema.parse(rawInput);
    const [existing] = await sql<
      Array<{ id: string; leader_user_id: string; current_members: number; max_members: number }>
    >`
      SELECT id, leader_user_id, current_members, max_members
      FROM public.workspace_team_posts
      WHERE id = ${id} AND institution_id = ${user.institutionId} AND deleted_at IS NULL
      LIMIT 1
    `;
    if (!existing) return null;

    assertCan(user, "manage:team", "teamPost", {
      institutionId: user.institutionId,
      targetUserId: existing.leader_user_id,
    });

    if (parsed.maxMembers !== undefined && parsed.maxMembers < existing.current_members) {
      throw new HttpError("Maximum capacity cannot be less than current team size.", 400);
    }

    await sql`
      UPDATE public.workspace_team_posts
      SET
        title = COALESCE(${parsed.title ?? null}, title),
        description = COALESCE(${parsed.description ?? null}, description),
        category = COALESCE(${parsed.category ?? null}, category),
        subject = COALESCE(${parsed.subject ?? null}, subject),
        required_skills = COALESCE(${parsed.requiredSkills ? JSON.stringify(parsed.requiredSkills) : null}::jsonb, required_skills),
        technologies = COALESCE(${parsed.technologies ? JSON.stringify(parsed.technologies) : null}::jsonb, technologies),
        roles_recruiting = COALESCE(${parsed.rolesRecruiting ? JSON.stringify(parsed.rolesRecruiting) : null}::jsonb, roles_recruiting),
        max_members = COALESCE(${parsed.maxMembers ?? null}, max_members),
        collaboration_preferences = COALESCE(${parsed.collaborationPreferences ?? null}, collaboration_preferences),
        application_instructions = COALESCE(${parsed.applicationInstructions ?? null}, application_instructions),
        deadline = COALESCE(${parsed.deadline ?? null}, deadline),
        visibility = COALESCE(${parsed.visibility ?? null}, visibility),
        status = COALESCE(${parsed.status ?? null}, status),
        updated_at = NOW()
      WHERE id = ${id} AND institution_id = ${user.institutionId} AND deleted_at IS NULL
    `;

    const all = await this.listTeamPosts(user, {});
    return all.find((t) => t.id === id) ?? null;
  }

  public static async deleteTeamPost(user: User, id: string): Promise<boolean> {
    const [existing] = await sql<Array<{ id: string; leader_user_id: string }>>`
      SELECT id, leader_user_id
      FROM public.workspace_team_posts
      WHERE id = ${id} AND institution_id = ${user.institutionId} AND deleted_at IS NULL
      LIMIT 1
    `;
    if (!existing) return false;

    assertCan(user, "manage:team", "teamPost", {
      institutionId: user.institutionId,
      targetUserId: existing.leader_user_id,
    });

    await sql`
      UPDATE public.workspace_team_posts
      SET deleted_at = NOW(), updated_at = NOW()
      WHERE id = ${id} AND institution_id = ${user.institutionId}
    `;
    return true;
  }

  public static async applyToTeam(
    user: User,
    teamPostId: string,
    rawInput: unknown,
  ): Promise<TeamApplicationDTO> {
    assertCan(user, "apply:team", "teamApplication", { institutionId: user.institutionId });
    const parsed = CreateTeamApplicationSchema.parse(rawInput);

    const [post] = await sql<
      Array<{
        id: string;
        title: string;
        leader_user_id: string;
        status: string;
        current_members: number;
        max_members: number;
      }>
    >`
      SELECT id, title, leader_user_id, status, current_members, max_members
      FROM public.workspace_team_posts
      WHERE id = ${teamPostId} AND institution_id = ${user.institutionId} AND deleted_at IS NULL
      LIMIT 1
    `;
    if (!post) throw new HttpError("Team opportunity not found.", 404);
    if (post.leader_user_id === user.id) {
      throw new HttpError("Team leaders cannot apply to their own opportunity.", 400);
    }
    if (post.status !== "open") {
      throw new HttpError("This team opportunity is no longer accepting applications.", 400);
    }
    if (post.current_members >= post.max_members) {
      throw new HttpError("This team has already reached maximum capacity.", 409);
    }

    const [existingApp] = await sql<Array<{ id: string; status: string }>>`
      SELECT id, status
      FROM public.workspace_team_applications
      WHERE team_post_id = ${teamPostId}
        AND applicant_user_id = ${user.id}
        AND institution_id = ${user.institutionId}
      LIMIT 1
    `;
    if (existingApp) {
      throw new HttpError("You have already applied to this team opportunity.", 409);
    }

    const id = `tapp_${crypto.randomUUID()}`;
    await sql`
      INSERT INTO public.workspace_team_applications (
        id, team_post_id, institution_id, applicant_user_id,
        introduction, relevant_skills, interest_note, status
      ) VALUES (
        ${id}, ${teamPostId}, ${user.institutionId}, ${user.id},
        ${parsed.introduction}, ${parsed.relevantSkills}, ${parsed.interestNote}, 'pending'
      )
    `;

    const now = new Date().toISOString();
    return {
      id,
      teamPostId,
      teamTitle: post.title,
      institutionId: user.institutionId,
      applicantUserId: user.id,
      applicantName: user.name,
      applicantEmail: user.email,
      introduction: parsed.introduction,
      relevantSkills: parsed.relevantSkills,
      interestNote: parsed.interestNote,
      status: "pending",
      createdAt: now,
      updatedAt: now,
    };
  }

  public static async listMyApplications(user: User): Promise<TeamApplicationDTO[]> {
    assertCan(user, "read:workspace", "teamApplication", { institutionId: user.institutionId });
    const rows = await sql<
      Array<{
        id: string;
        team_post_id: string;
        team_title: string;
        institution_id: string;
        applicant_user_id: string;
        introduction: string;
        relevant_skills: string;
        interest_note: string;
        status: "pending" | "accepted" | "rejected" | "withdrawn";
        created_at: Date | string;
        updated_at: Date | string;
      }>
    >`
      SELECT a.*, t.title AS team_title
      FROM public.workspace_team_applications a
      JOIN public.workspace_team_posts t ON t.id = a.team_post_id
      WHERE a.institution_id = ${user.institutionId}
        AND a.applicant_user_id = ${user.id}
      ORDER BY a.created_at DESC
    `;
    return rows.map((r) => ({
      id: r.id,
      teamPostId: r.team_post_id,
      teamTitle: r.team_title,
      institutionId: r.institution_id,
      applicantUserId: r.applicant_user_id,
      applicantName: user.name,
      applicantEmail: user.email,
      introduction: r.introduction,
      relevantSkills: r.relevant_skills,
      interestNote: r.interest_note,
      status: r.status,
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    }));
  }

  public static async withdrawApplication(user: User, applicationId: string): Promise<boolean> {
    const [existing] = await sql<Array<{ id: string; applicant_user_id: string; status: string }>>`
      SELECT id, applicant_user_id, status
      FROM public.workspace_team_applications
      WHERE id = ${applicationId} AND institution_id = ${user.institutionId}
      LIMIT 1
    `;
    if (!existing) return false;
    if (existing.applicant_user_id !== user.id) {
      throw new AuthorizationError(
        "Only the applicant can withdraw this application.",
        "FORBIDDEN",
      );
    }
    if (existing.status !== "pending") {
      throw new HttpError("Only pending applications can be withdrawn.", 400);
    }

    await sql`
      UPDATE public.workspace_team_applications
      SET status = 'withdrawn', updated_at = NOW()
      WHERE id = ${applicationId} AND institution_id = ${user.institutionId}
    `;
    return true;
  }

  public static async listTeamApplications(
    user: User,
    teamPostId: string,
  ): Promise<TeamApplicationDTO[]> {
    const [post] = await sql<Array<{ id: string; title: string; leader_user_id: string }>>`
      SELECT id, title, leader_user_id
      FROM public.workspace_team_posts
      WHERE id = ${teamPostId} AND institution_id = ${user.institutionId} AND deleted_at IS NULL
      LIMIT 1
    `;
    if (!post) throw new HttpError("Team opportunity not found.", 404);

    assertCan(user, "manage:team", "teamApplication", {
      institutionId: user.institutionId,
      targetUserId: post.leader_user_id,
    });

    const rows = await sql<
      Array<{
        id: string;
        team_post_id: string;
        institution_id: string;
        applicant_user_id: string;
        applicant_name: string | null;
        applicant_email: string | null;
        introduction: string;
        relevant_skills: string;
        interest_note: string;
        status: "pending" | "accepted" | "rejected" | "withdrawn";
        created_at: Date | string;
        updated_at: Date | string;
      }>
    >`
      SELECT a.*, u.name AS applicant_name, u.email AS applicant_email
      FROM public.workspace_team_applications a
      LEFT JOIN public.users u ON u.id = a.applicant_user_id
      WHERE a.team_post_id = ${teamPostId} AND a.institution_id = ${user.institutionId}
      ORDER BY a.created_at DESC
    `;

    return rows.map((r) => ({
      id: r.id,
      teamPostId: r.team_post_id,
      teamTitle: post.title,
      institutionId: r.institution_id,
      applicantUserId: r.applicant_user_id,
      applicantName: r.applicant_name || "Student",
      applicantEmail: r.applicant_email || "",
      introduction: r.introduction,
      relevantSkills: r.relevant_skills,
      interestNote: r.interest_note,
      status: r.status,
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    }));
  }

  public static async reviewApplication(
    user: User,
    applicationId: string,
    rawInput: unknown,
  ): Promise<{ status: "accepted" | "rejected" }> {
    const { decision } = ReviewTeamApplicationSchema.parse(rawInput);

    const [app] = await sql<
      Array<{
        id: string;
        team_post_id: string;
        applicant_user_id: string;
        status: string;
        leader_user_id: string;
        current_members: number;
        max_members: number;
      }>
    >`
      SELECT a.id, a.team_post_id, a.applicant_user_id, a.status,
             t.leader_user_id, t.current_members, t.max_members
      FROM public.workspace_team_applications a
      JOIN public.workspace_team_posts t ON t.id = a.team_post_id
      WHERE a.id = ${applicationId}
        AND a.institution_id = ${user.institutionId}
        AND t.deleted_at IS NULL
      LIMIT 1
    `;
    if (!app) throw new HttpError("Application not found.", 404);

    assertCan(user, "manage:team", "teamApplication", {
      institutionId: user.institutionId,
      targetUserId: app.leader_user_id,
    });

    if (app.applicant_user_id === user.id) {
      throw new AuthorizationError("Students cannot approve their own applications.", "FORBIDDEN");
    }
    if (app.status !== "pending") {
      throw new HttpError("This application has already been processed.", 409);
    }

    if (decision === "accepted") {
      if (app.current_members >= app.max_members) {
        throw new HttpError("Team has already reached maximum capacity.", 409);
      }
      const memberId = `tmem_${crypto.randomUUID()}`;
      await sql.begin(async (tx) => {
        const txSql = tx as unknown as typeof sql;
        const [locked] = await txSql<Array<{ current_members: number; max_members: number }>>`
          SELECT current_members, max_members
          FROM public.workspace_team_posts
          WHERE id = ${app.team_post_id} AND institution_id = ${user.institutionId}
          FOR UPDATE
        `;
        if (!locked || locked.current_members >= locked.max_members) {
          throw new HttpError("Team has already reached maximum capacity.", 409);
        }
        await txSql`
          UPDATE public.workspace_team_applications
          SET status = 'accepted', updated_at = NOW()
          WHERE id = ${applicationId} AND institution_id = ${user.institutionId}
        `;
        await txSql`
          INSERT INTO public.workspace_team_members (id, team_post_id, institution_id, user_id, role)
          VALUES (${memberId}, ${app.team_post_id}, ${user.institutionId}, ${app.applicant_user_id}, 'Member')
          ON CONFLICT (team_post_id, user_id) DO NOTHING
        `;
        await txSql`
          UPDATE public.workspace_team_posts
          SET current_members = current_members + 1, updated_at = NOW()
          WHERE id = ${app.team_post_id} AND institution_id = ${user.institutionId}
        `;
      });
    } else {
      await sql`
        UPDATE public.workspace_team_applications
        SET status = 'rejected', updated_at = NOW()
        WHERE id = ${applicationId} AND institution_id = ${user.institutionId}
      `;
    }

    return { status: decision };
  }

  public static async removeTeamMember(
    user: User,
    teamPostId: string,
    memberId: string,
  ): Promise<boolean> {
    const [post] = await sql<Array<{ id: string; leader_user_id: string }>>`
      SELECT id, leader_user_id
      FROM public.workspace_team_posts
      WHERE id = ${teamPostId} AND institution_id = ${user.institutionId} AND deleted_at IS NULL
      LIMIT 1
    `;
    if (!post) return false;

    assertCan(user, "manage:team", "teamPost", {
      institutionId: user.institutionId,
      targetUserId: post.leader_user_id,
    });

    const [member] = await sql<Array<{ id: string; user_id: string }>>`
      SELECT id, user_id
      FROM public.workspace_team_members
      WHERE id = ${memberId} AND team_post_id = ${teamPostId} AND institution_id = ${user.institutionId}
      LIMIT 1
    `;
    if (!member) return false;
    if (member.user_id === post.leader_user_id) {
      throw new HttpError("Cannot remove the team leader.", 400);
    }

    await sql`
      DELETE FROM public.workspace_team_members
      WHERE id = ${memberId} AND team_post_id = ${teamPostId} AND institution_id = ${user.institutionId}
    `;
    await sql`
      UPDATE public.workspace_team_posts
      SET current_members = GREATEST(1, current_members - 1), updated_at = NOW()
      WHERE id = ${teamPostId} AND institution_id = ${user.institutionId}
    `;
    return true;
  }
}
