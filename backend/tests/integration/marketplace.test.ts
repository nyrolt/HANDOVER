import fs from "node:fs";
import crypto from "node:crypto";
import { describe, it, expect, vi, afterEach } from "vitest";
import { can } from "@handover/shared";
import { marketplaceController } from "../../src/modules/marketplace/marketplace.controller";
import { MarketplaceService } from "../../src/modules/marketplace/marketplace.service";
import { FileStorageService } from "../../src/integrations/fileStorage.service";
import { sql } from "../../src/config/database";
import type { User } from "@handover/shared";

interface ControllerRequest {
  user?: User;
  query?: Record<string, string | undefined>;
  params?: Record<string, string | undefined>;
  body?: unknown;
}

interface ControllerResponse {
  status(code: number): ControllerResponse;
  json(data: unknown): ControllerResponse;
  send(data: unknown): ControllerResponse;
  setHeader(name: string, value: string): ControllerResponse;
}

const instA = "inst_a";
const instB = "inst_b";

const studentA: User = {
  id: "stu_a",
  institutionId: instA,
  email: "student.a@college.edu",
  name: "Student A",
  role: "student",
  createdAt: new Date().toISOString(),
};

const studentA2: User = {
  id: "stu_a2",
  institutionId: instA,
  email: "student.a2@college.edu",
  name: "Student A2",
  role: "student",
  createdAt: new Date().toISOString(),
};

const studentB: User = {
  id: "stu_b",
  institutionId: instB,
  email: "student.b@college.edu",
  name: "Student B",
  role: "student",
  createdAt: new Date().toISOString(),
};

const teacherA: User = {
  id: "tea_a",
  institutionId: instA,
  email: "teacher.a@college.edu",
  name: "Teacher A",
  role: "teacher",
  createdAt: new Date().toISOString(),
};

function createMockRes() {
  const state: { statusCode: number; body: unknown } = { statusCode: 200, body: null };
  const res: ControllerResponse = {
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    json(data: unknown) {
      state.body = data;
      return res;
    },
    send(data: unknown) {
      state.body = data;
      return res;
    },
    setHeader() {
      return res;
    },
  };
  return { res, state };
}

describe("Student Marketplace RBAC & Isolation", () => {
  it("allows students in the same institution to read, create, and inquire", () => {
    expect(can(studentA, "read:marketplace", "marketplaceListing", { institutionId: instA })).toBe(
      true,
    );
    expect(
      can(studentA, "create:marketplace", "marketplaceListing", { institutionId: instA }),
    ).toBe(true);
    expect(
      can(studentA, "inquire:marketplace", "marketplaceListing", { institutionId: instA }),
    ).toBe(true);
  });

  it("forbids teachers from all marketplace actions", () => {
    expect(can(teacherA, "read:marketplace", "marketplaceListing", { institutionId: instA })).toBe(
      false,
    );
    expect(
      can(teacherA, "create:marketplace", "marketplaceListing", { institutionId: instA }),
    ).toBe(false);
    expect(
      can(teacherA, "update:marketplace", "marketplaceListing", {
        institutionId: instA,
        targetUserId: teacherA.id,
      }),
    ).toBe(false);
    expect(
      can(teacherA, "delete:marketplace", "marketplaceListing", {
        institutionId: instA,
        targetUserId: teacherA.id,
      }),
    ).toBe(false);
    expect(
      can(teacherA, "inquire:marketplace", "marketplaceListing", { institutionId: instA }),
    ).toBe(false);
  });

  it("blocks cross-institution access and non-owner edits/deletes", () => {
    expect(can(studentB, "read:marketplace", "marketplaceListing", { institutionId: instA })).toBe(
      false,
    );
    expect(
      can(studentA2, "update:marketplace", "marketplaceListing", {
        institutionId: instA,
        targetUserId: studentA.id,
      }),
    ).toBe(false);
    expect(
      can(studentA, "update:marketplace", "marketplaceListing", {
        institutionId: instA,
        targetUserId: studentA.id,
      }),
    ).toBe(true);
  });

  it("returns 403 when a teacher calls MarketplaceController", async () => {
    const req = {
      user: teacherA,
      query: {},
      body: {},
      params: { id: "mkt_1" },
    } as unknown as ControllerRequest;
    const { res, state } = createMockRes();
    await marketplaceController.list(req, res);
    expect(state.statusCode).toBe(403);
  });
});

describe("Student Marketplace Reliability & Search Hardening", () => {
  const createdListingIds: string[] = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const id of createdListingIds.splice(0)) {
      await sql`DELETE FROM public.marketplace_listings WHERE id = ${id}`.catch(() => {});
    }
  });

  const seedStudent: User = {
    id: "usr-seed-student-1",
    institutionId: "inst-college-1",
    email: "a.wright@student.university.edu",
    name: "Seed Student",
    role: "student",
    createdAt: new Date().toISOString(),
  };

  it("deletes an uploaded listing image when the Postgres insert fails", async () => {
    const tinyPngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    let savedPath = "";
    const origSave = FileStorageService.saveBuffer.bind(FileStorageService);
    vi.spyOn(FileStorageService, "saveBuffer").mockImplementation(async (...args) => {
      const result = await origSave(...args);
      savedPath = result.storagePath;
      return result;
    });
    const deleteSpy = vi.spyOn(FileStorageService, "deleteFile");

    const invalidFkStudent: User = {
      ...seedStudent,
      id: "usr-nonexistent-marketplace-fk",
    };

    await expect(
      MarketplaceService.createListing(invalidFkStudent, {
        listingType: "FOR_SALE",
        title: "Orphan Cleanup Test Textbook",
        description: "Should roll back and delete uploaded image on FK failure.",
        priceCents: 1500,
        category: "books",
        condition: "good",
        imageBase64: tinyPngBase64,
        imageFilename: "orphan-test.png",
      }),
    ).rejects.toThrow();

    expect(savedPath).toBeTruthy();
    expect(deleteSpy).toHaveBeenCalledWith(savedPath);
    expect(fs.existsSync(savedPath)).toBe(false);
  });

  it("escapes % and _ wildcards in listListings search queries", async () => {
    const tag = crypto.randomUUID().slice(0, 8);
    const plainListing = await MarketplaceService.createListing(seedStudent, {
      listingType: "FOR_SALE",
      title: `Ordinary Calc Book ${tag}`,
      description: `Clean hardcover edition ${tag}`,
      priceCents: 2000,
      category: "books",
      condition: "good",
    });
    createdListingIds.push(plainListing.id);

    const literalWildcardListing = await MarketplaceService.createListing(seedStudent, {
      listingType: "FOR_SALE",
      title: `100% Pure_Cotton Lab Coat ${tag}`,
      description: `Marked with literal percent and underscore ${tag}`,
      priceCents: 1200,
      category: "lab-gear",
      condition: "like_new",
    });
    createdListingIds.push(literalWildcardListing.id);

    const percentResults = await MarketplaceService.listListings(seedStudent, {
      search: "%",
      limit: 50,
    });
    expect(percentResults.some((item) => item.id === literalWildcardListing.id)).toBe(true);
    expect(percentResults.some((item) => item.id === plainListing.id)).toBe(false);

    const underscoreResults = await MarketplaceService.listListings(seedStudent, {
      search: "Pure_Cotton",
      limit: 50,
    });
    expect(underscoreResults.some((item) => item.id === literalWildcardListing.id)).toBe(true);
    expect(underscoreResults.some((item) => item.id === plainListing.id)).toBe(false);
  });
});
