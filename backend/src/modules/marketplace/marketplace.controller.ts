import { AuthorizationError, MarketplaceListingIdSchema } from "@handover/shared";
import { MarketplaceService } from "./marketplace.service";
import { logger } from "../../config/logger";
import type { User } from "@handover/shared";

interface ControllerRequest {
  user?: User;
  query?: Record<string, string | undefined>;
  params?: Record<string, string | undefined>;
  body?: unknown;
}

interface ControllerResponse {
  status(code: number): ControllerResponse;
  json(data: unknown): void;
  send?(data: unknown): void;
  setHeader?(name: string, value: string): void;
}

export class MarketplaceController {
  private handleError(err: unknown, res: ControllerResponse, fallback: string) {
    if (err instanceof AuthorizationError) {
      return res.status(err.status).json({ success: false, error: err.message });
    }
    if (err instanceof Error && err.name === "ZodError") {
      return res.status(400).json({ success: false, error: "Invalid marketplace input" });
    }
    const statusCode =
      err instanceof Error &&
      typeof (err as Error & { statusCode?: number }).statusCode === "number"
        ? (err as Error & { statusCode?: number }).statusCode!
        : 500;
    if (statusCode !== 500 && err instanceof Error) {
      return res.status(statusCode).json({ success: false, error: err.message });
    }
    logger.error(fallback, err instanceof Error ? err : new Error(String(err)));
    return res.status(500).json({ success: false, error: fallback });
  }

  async list(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user;
      if (!user) {
        return res.status(401).json({ success: false, error: "Authentication required" });
      }
      const query = (req.query || {}) as Record<string, string | undefined>;
      const listingType =
        query.type === "FOR_SALE" || query.type === "FOR_RENT" || query.type === "WANTED"
          ? query.type
          : undefined;
      const limit = query.limit ? Number(query.limit) : undefined;
      const offset = query.offset ? Number(query.offset) : undefined;

      const listings = await MarketplaceService.listListings(user, {
        listingType,
        category: query.category,
        search: query.search,
        limit: Number.isFinite(limit) ? limit : undefined,
        offset: Number.isFinite(offset) ? offset : undefined,
      });

      return res.status(200).json({ success: true, data: listings });
    } catch (err) {
      return this.handleError(err, res, "Failed to load marketplace listings");
    }
  }

  async create(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user;
      if (!user) {
        return res.status(401).json({ success: false, error: "Authentication required" });
      }
      const created = await MarketplaceService.createListing(user, req.body);
      return res.status(201).json({ success: true, data: created });
    } catch (err) {
      return this.handleError(err, res, "Failed to create marketplace listing");
    }
  }

  async update(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user;
      if (!user) {
        return res.status(401).json({ success: false, error: "Authentication required" });
      }
      const parsedId = MarketplaceListingIdSchema.safeParse(req.params?.id);
      if (!parsedId.success) {
        return res.status(400).json({
          success: false,
          error: parsedId.error.issues[0]?.message || "Invalid marketplace listing ID format",
        });
      }
      const updated = await MarketplaceService.updateListing(user, parsedId.data, req.body);
      if (!updated) {
        return res.status(404).json({ success: false, error: "Listing not found" });
      }
      return res.status(200).json({ success: true, data: updated });
    } catch (err) {
      return this.handleError(err, res, "Failed to update marketplace listing");
    }
  }

  async remove(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user;
      if (!user) {
        return res.status(401).json({ success: false, error: "Authentication required" });
      }
      const parsedId = MarketplaceListingIdSchema.safeParse(req.params?.id);
      if (!parsedId.success) {
        return res.status(400).json({
          success: false,
          error: parsedId.error.issues[0]?.message || "Invalid marketplace listing ID format",
        });
      }
      const deleted = await MarketplaceService.deleteListing(user, parsedId.data);
      if (!deleted) {
        return res.status(404).json({ success: false, error: "Listing not found" });
      }
      return res.status(200).json({ success: true });
    } catch (err) {
      return this.handleError(err, res, "Failed to delete marketplace listing");
    }
  }

  async inquire(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user;
      if (!user) {
        return res.status(401).json({ success: false, error: "Authentication required" });
      }
      const parsedId = MarketplaceListingIdSchema.safeParse(req.params?.id);
      if (!parsedId.success) {
        return res.status(400).json({
          success: false,
          error: parsedId.error.issues[0]?.message || "Invalid marketplace listing ID format",
        });
      }
      const inquiry = await MarketplaceService.createInquiry(user, parsedId.data, req.body);
      if (!inquiry) {
        return res.status(404).json({ success: false, error: "Listing not found" });
      }
      return res.status(201).json({ success: true, data: inquiry });
    } catch (err) {
      return this.handleError(err, res, "Failed to send marketplace inquiry");
    }
  }

  async getInquiries(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user;
      if (!user) {
        return res.status(401).json({ success: false, error: "Authentication required" });
      }
      const parsedId = MarketplaceListingIdSchema.safeParse(req.params?.id);
      if (!parsedId.success) {
        return res.status(400).json({
          success: false,
          error: parsedId.error.issues[0]?.message || "Invalid marketplace listing ID format",
        });
      }
      const inquiries = await MarketplaceService.getInquiriesForListing(user, parsedId.data);
      return res.status(200).json({ success: true, data: inquiries });
    } catch (err) {
      return this.handleError(err, res, "Failed to load marketplace inquiries");
    }
  }

  async getImage(req: ControllerRequest, res: ControllerResponse) {
    try {
      const user = req.user;
      if (!user) {
        return res.status(401).json({ success: false, error: "Authentication required" });
      }
      const parsedId = MarketplaceListingIdSchema.safeParse(req.params?.id);
      if (!parsedId.success) {
        return res.status(400).json({
          success: false,
          error: parsedId.error.issues[0]?.message || "Invalid marketplace listing ID format",
        });
      }
      const img = await MarketplaceService.getListingImage(user, parsedId.data);
      if (!img) {
        return res.status(404).json({ success: false, error: "Listing image not found" });
      }
      res.setHeader?.("Content-Type", img.mimeType);
      res.setHeader?.("Content-Disposition", "inline");
      res.setHeader?.("X-Content-Type-Options", "nosniff");
      res.setHeader?.("Cache-Control", "private, max-age=300");
      return res.status(200).send?.(img.buffer);
    } catch (err) {
      return this.handleError(err, res, "Failed to load listing image");
    }
  }
}

export const marketplaceController = new MarketplaceController();
