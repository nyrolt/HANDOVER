import crypto from "crypto";
import { z } from "zod";
import { sql } from "../../config/database";
import { FileStorageService } from "../../integrations/fileStorage.service";
import { assertCan } from "@handover/shared";
import { AuditLogService } from "../security/auditLog.service";
import type { User } from "@handover/shared";

const MAX_MARKETPLACE_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MARKETPLACE_IMAGE_MIMES = new Set(["image/png", "image/jpeg"]);

export const createListingSchema = z.object({
  listingType: z.enum(["FOR_SALE", "FOR_RENT", "WANTED"]),
  title: z.string().trim().min(3).max(120),
  description: z.string().trim().min(5).max(2000),
  priceCents: z.number().int().min(0).max(10_000_000),
  category: z.string().trim().min(2).max(40).default("general"),
  condition: z.string().trim().min(2).max(40).default("good"),
  imageBase64: z.string().max(10_000_000).optional(),
  imageFilename: z.string().trim().max(120).optional(),
});

export const updateListingSchema = z.object({
  status: z.enum(["ACTIVE", "RESERVED", "CLOSED"]).optional(),
  title: z.string().trim().min(3).max(120).optional(),
  description: z.string().trim().min(5).max(2000).optional(),
  priceCents: z.number().int().min(0).max(10_000_000).optional(),
});

export const createInquirySchema = z.object({
  message: z.string().trim().min(2).max(1000),
  contactInfo: z.string().trim().min(3).max(200),
});

export interface MarketplaceListingDTO {
  id: string;
  institutionId: string;
  sellerUserId: string;
  sellerName: string;
  listingType: "FOR_SALE" | "FOR_RENT" | "WANTED";
  title: string;
  description: string;
  priceCents: number;
  category: string;
  condition: string;
  status: "ACTIVE" | "RESERVED" | "CLOSED";
  hasImage: boolean;
  createdAt: string;
  updatedAt: string;
}

export class MarketplaceService {
  public static async listListings(
    user: User,
    filters: {
      listingType?: "FOR_SALE" | "FOR_RENT" | "WANTED";
      category?: string;
      search?: string;
      limit?: number;
      offset?: number;
    } = {},
  ): Promise<MarketplaceListingDTO[]> {
    assertCan(user, "read:marketplace", "marketplaceListing", {
      institutionId: user.institutionId,
    });

    const safeLimit = Math.min(Math.max(1, Math.trunc(filters.limit ?? 20)), 50);
    const safeOffset = Math.max(0, Math.trunc(filters.offset ?? 0));
    const escapedSearch = filters.search ? filters.search.trim().replace(/[\\%_]/g, "\\$&") : "";
    const searchLike = escapedSearch ? `%${escapedSearch}%` : null;

    const rows = await sql<
      Array<{
        id: string;
        institution_id: string;
        seller_user_id: string;
        seller_name: string | null;
        listing_type: "FOR_SALE" | "FOR_RENT" | "WANTED";
        title: string;
        description: string;
        price_cents: number;
        category: string;
        condition: string;
        status: "ACTIVE" | "RESERVED" | "CLOSED";
        has_image: boolean;
        created_at: string;
        updated_at: string;
      }>
    >`
      SELECT
        m.id,
        m.institution_id,
        m.seller_user_id,
        u.name AS seller_name,
        m.listing_type,
        m.title,
        m.description,
        m.price_cents,
        m.category,
        m.condition,
        m.status,
        (m.image_storage_path IS NOT NULL) AS has_image,
        m.created_at,
        m.updated_at
      FROM public.marketplace_listings m
      LEFT JOIN public.users u ON u.id = m.seller_user_id
      WHERE m.institution_id = ${user.institutionId}
        AND m.deleted_at IS NULL
        AND m.status != 'CLOSED'
        ${filters.listingType ? sql`AND m.listing_type = ${filters.listingType}` : sql``}
        ${filters.category ? sql`AND m.category = ${filters.category}` : sql``}
        ${searchLike ? sql`AND (m.title ILIKE ${searchLike} ESCAPE '\\' OR m.description ILIKE ${searchLike} ESCAPE '\\')` : sql``}
      ORDER BY m.created_at DESC
      LIMIT ${safeLimit}
      OFFSET ${safeOffset}
    `;

    return rows.map((r) => ({
      id: r.id,
      institutionId: r.institution_id,
      sellerUserId: r.seller_user_id,
      sellerName: r.seller_name || "Student",
      listingType: r.listing_type,
      title: r.title,
      description: r.description,
      priceCents: Number(r.price_cents),
      category: r.category,
      condition: r.condition,
      status: r.status,
      hasImage: Boolean(r.has_image),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  public static async createListing(user: User, rawInput: unknown): Promise<MarketplaceListingDTO> {
    assertCan(user, "create:marketplace", "marketplaceListing", {
      institutionId: user.institutionId,
    });

    const input = createListingSchema.parse(rawInput);
    let imageStoragePath: string | null = null;

    if (input.imageBase64) {
      const cleanBase64 = input.imageBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, "");
      const buffer = Buffer.from(cleanBase64, "base64");
      if (buffer.length === 0 || buffer.length > MAX_MARKETPLACE_IMAGE_BYTES) {
        const err = new Error("Product photo must be between 1 byte and 5 MB.");
        (err as Error & { statusCode?: number }).statusCode = 400;
        throw err;
      }
      const magic = FileStorageService.validateMagicBytes(buffer);
      if (!magic.valid || !ALLOWED_MARKETPLACE_IMAGE_MIMES.has(magic.detectedMime)) {
        const err = new Error(
          "Only valid PNG or JPEG images are allowed for marketplace listings.",
        );
        (err as Error & { statusCode?: number }).statusCode = 400;
        throw err;
      }
      const stored = await FileStorageService.saveBuffer(
        buffer,
        input.imageFilename || "listing.png",
        "marketplace",
      );
      imageStoragePath = stored.storagePath;
    }

    const id = `mkt_${crypto.randomUUID()}`;
    let created:
      | {
          id: string;
          institution_id: string;
          seller_user_id: string;
          listing_type: "FOR_SALE" | "FOR_RENT" | "WANTED";
          title: string;
          description: string;
          price_cents: number;
          category: string;
          condition: string;
          status: "ACTIVE" | "RESERVED" | "CLOSED";
          created_at: string;
          updated_at: string;
        }
      | undefined;

    try {
      const rows = await sql<
        Array<{
          id: string;
          institution_id: string;
          seller_user_id: string;
          listing_type: "FOR_SALE" | "FOR_RENT" | "WANTED";
          title: string;
          description: string;
          price_cents: number;
          category: string;
          condition: string;
          status: "ACTIVE" | "RESERVED" | "CLOSED";
          created_at: string;
          updated_at: string;
        }>
      >`
        INSERT INTO public.marketplace_listings (
          id, institution_id, seller_user_id, listing_type, title, description,
          price_cents, category, condition, status, image_storage_path
        ) VALUES (
          ${id}, ${user.institutionId}, ${user.id}, ${input.listingType}, ${input.title},
          ${input.description}, ${input.priceCents}, ${input.category}, ${input.condition},
          'ACTIVE', ${imageStoragePath}
        )
        RETURNING id, institution_id, seller_user_id, listing_type, title, description,
          price_cents, category, condition, status, created_at, updated_at
      `;
      created = rows[0];
    } catch (err) {
      if (imageStoragePath) {
        await FileStorageService.deleteFile(imageStoragePath).catch(() => {});
      }
      throw err;
    }

    void AuditLogService.record({
      institutionId: user.institutionId,
      actorUserId: user.id,
      actorRole: user.role,
      action: "student.marketplace.created",
      resourceType: "marketplaceListing",
      resourceId: created!.id,
      outcome: "SUCCESS",
      metadata: { listingType: created!.listing_type, hasImage: Boolean(imageStoragePath) },
    });

    return {
      id: created!.id,
      institutionId: created!.institution_id,
      sellerUserId: created!.seller_user_id,
      sellerName: user.name,
      listingType: created!.listing_type,
      title: created!.title,
      description: created!.description,
      priceCents: Number(created!.price_cents),
      category: created!.category,
      condition: created!.condition,
      status: created!.status,
      hasImage: Boolean(imageStoragePath),
      createdAt: created!.created_at,
      updatedAt: created!.updated_at,
    };
  }

  public static async updateListing(
    user: User,
    listingId: string,
    rawInput: unknown,
  ): Promise<MarketplaceListingDTO | null> {
    const [existing] = await sql<
      Array<{
        id: string;
        institution_id: string;
        seller_user_id: string;
        image_storage_path: string | null;
      }>
    >`
      SELECT id, institution_id, seller_user_id, image_storage_path
      FROM public.marketplace_listings
      WHERE id = ${listingId} AND institution_id = ${user.institutionId} AND deleted_at IS NULL
    `;
    if (!existing) return null;

    assertCan(user, "update:marketplace", "marketplaceListing", {
      institutionId: existing.institution_id,
      targetUserId: existing.seller_user_id,
    });

    const input = updateListingSchema.parse(rawInput);
    const [updated] = await sql<
      Array<{
        id: string;
        institution_id: string;
        seller_user_id: string;
        listing_type: "FOR_SALE" | "FOR_RENT" | "WANTED";
        title: string;
        description: string;
        price_cents: number;
        category: string;
        condition: string;
        status: "ACTIVE" | "RESERVED" | "CLOSED";
        created_at: string;
        updated_at: string;
      }>
    >`
      UPDATE public.marketplace_listings
      SET
        status = COALESCE(${input.status ?? null}, status),
        title = COALESCE(${input.title ?? null}, title),
        description = COALESCE(${input.description ?? null}, description),
        price_cents = COALESCE(${input.priceCents ?? null}, price_cents),
        updated_at = NOW()
      WHERE id = ${listingId} AND institution_id = ${user.institutionId} AND deleted_at IS NULL
      RETURNING id, institution_id, seller_user_id, listing_type, title, description,
        price_cents, category, condition, status, created_at, updated_at
    `;

    if (!updated) return null;
    return {
      id: updated.id,
      institutionId: updated.institution_id,
      sellerUserId: updated.seller_user_id,
      sellerName: user.name,
      listingType: updated.listing_type,
      title: updated.title,
      description: updated.description,
      priceCents: Number(updated.price_cents),
      category: updated.category,
      condition: updated.condition,
      status: updated.status,
      hasImage: Boolean(existing.image_storage_path),
      createdAt: updated.created_at,
      updatedAt: updated.updated_at,
    };
  }

  public static async deleteListing(user: User, listingId: string): Promise<boolean> {
    const [existing] = await sql<
      Array<{
        id: string;
        institution_id: string;
        seller_user_id: string;
        image_storage_path: string | null;
      }>
    >`
      SELECT id, institution_id, seller_user_id, image_storage_path
      FROM public.marketplace_listings
      WHERE id = ${listingId} AND institution_id = ${user.institutionId} AND deleted_at IS NULL
    `;
    if (!existing) return false;

    assertCan(user, "delete:marketplace", "marketplaceListing", {
      institutionId: existing.institution_id,
      targetUserId: existing.seller_user_id,
    });

    await sql`
      UPDATE public.marketplace_listings
      SET deleted_at = NOW(), updated_at = NOW()
      WHERE id = ${listingId} AND institution_id = ${user.institutionId}
    `;
    if (existing.image_storage_path) {
      await FileStorageService.deleteFile(existing.image_storage_path).catch(() => {});
    }
    void AuditLogService.record({
      institutionId: user.institutionId,
      actorUserId: user.id,
      actorRole: user.role,
      action: "student.marketplace.deleted",
      resourceType: "marketplaceListing",
      resourceId: listingId,
      outcome: "SUCCESS",
    });
    return true;
  }

  public static async createInquiry(
    user: User,
    listingId: string,
    rawInput: unknown,
  ): Promise<{ id: string; listingId: string; createdAt: string } | null> {
    assertCan(user, "inquire:marketplace", "marketplaceListing", {
      institutionId: user.institutionId,
    });

    const [listing] = await sql<Array<{ id: string; seller_user_id: string; status: string }>>`
      SELECT id, seller_user_id, status
      FROM public.marketplace_listings
      WHERE id = ${listingId}
        AND institution_id = ${user.institutionId}
        AND deleted_at IS NULL
    `;
    if (!listing) return null;

    if (listing.status === "CLOSED") {
      const err = new Error("This listing is closed and no longer accepting inquiries.");
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }

    if (listing.seller_user_id === user.id) {
      const err = new Error("You cannot send an inquiry on your own listing.");
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }

    const input = createInquirySchema.parse(rawInput);
    const id = `inq_${crypto.randomUUID()}`;
    const [created] = await sql<Array<{ id: string; listing_id: string; created_at: string }>>`
      INSERT INTO public.marketplace_inquiries (
        id, listing_id, institution_id, buyer_user_id, message, contact_info
      ) VALUES (
        ${id}, ${listingId}, ${user.institutionId}, ${user.id}, ${input.message}, ${input.contactInfo}
      )
      RETURNING id, listing_id, created_at
    `;

    return {
      id: created!.id,
      listingId: created!.listing_id,
      createdAt: created!.created_at,
    };
  }

  public static async getInquiriesForListing(
    user: User,
    listingId: string,
  ): Promise<
    Array<{
      id: string;
      buyerUserId: string;
      buyerName: string;
      message: string;
      contactInfo: string;
      createdAt: string;
    }>
  > {
    const [listing] = await sql<
      Array<{ id: string; institution_id: string; seller_user_id: string }>
    >`
      SELECT id, institution_id, seller_user_id
      FROM public.marketplace_listings
      WHERE id = ${listingId} AND institution_id = ${user.institutionId} AND deleted_at IS NULL
    `;
    if (!listing) return [];

    assertCan(user, "update:marketplace", "marketplaceListing", {
      institutionId: listing.institution_id,
      targetUserId: listing.seller_user_id,
    });

    const rows = await sql<
      Array<{
        id: string;
        buyer_user_id: string;
        buyer_name: string | null;
        message: string;
        contact_info: string;
        created_at: string;
      }>
    >`
      SELECT
        i.id,
        i.buyer_user_id,
        u.name AS buyer_name,
        i.message,
        i.contact_info,
        i.created_at
      FROM public.marketplace_inquiries i
      LEFT JOIN public.users u ON u.id = i.buyer_user_id
      WHERE i.listing_id = ${listingId}
        AND i.institution_id = ${user.institutionId}
      ORDER BY i.created_at DESC
      LIMIT 50
    `;

    return rows.map((r) => ({
      id: r.id,
      buyerUserId: r.buyer_user_id,
      buyerName: r.buyer_name || "Student",
      message: r.message,
      contactInfo: r.contact_info,
      createdAt: r.created_at,
    }));
  }

  public static async getListingImage(
    user: User,
    listingId: string,
  ): Promise<{ buffer: Buffer; mimeType: string } | null> {
    assertCan(user, "read:marketplace", "marketplaceListing", {
      institutionId: user.institutionId,
    });

    const [row] = await sql<Array<{ image_storage_path: string | null }>>`
      SELECT image_storage_path
      FROM public.marketplace_listings
      WHERE id = ${listingId}
        AND institution_id = ${user.institutionId}
        AND deleted_at IS NULL
      LIMIT 1
    `;
    if (!row?.image_storage_path) return null;

    const buffer = await FileStorageService.readFile(row.image_storage_path);
    const magic = FileStorageService.validateMagicBytes(buffer);
    return {
      buffer,
      mimeType: magic.valid ? magic.detectedMime : "application/octet-stream",
    };
  }
}
