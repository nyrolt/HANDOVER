import { describe, it, expect, afterEach, vi } from "vitest";
import {
  FileStorageService,
  LocalStorageDriver,
  SupabaseStorageDriver,
} from "../../src/integrations/fileStorage.service";

describe("FileStorageService drivers", () => {
  const originalDriver = process.env.STORAGE_DRIVER;
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    FileStorageService.setDriver(null);
    if (originalDriver === undefined) {
      delete process.env.STORAGE_DRIVER;
    } else {
      process.env.STORAGE_DRIVER = originalDriver;
    }
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("defaults to LocalStorageDriver when STORAGE_DRIVER is unset", () => {
    delete process.env.STORAGE_DRIVER;
    expect(FileStorageService.getDriver()).toBeInstanceOf(LocalStorageDriver);
  });

  it("selects SupabaseStorageDriver when STORAGE_DRIVER=supabase", () => {
    process.env.STORAGE_DRIVER = "supabase";
    expect(FileStorageService.getDriver()).toBeInstanceOf(SupabaseStorageDriver);
  });

  it("uploads, reads, and deletes via SupabaseStorageDriver using mocked fetch", async () => {
    const mockFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (init?.method === "POST") {
        expect(target).toBe(
          "https://proj.supabase.co/storage/v1/object/handover-submissions/sub1/file.txt",
        );
        return new Response(JSON.stringify({ Key: "sub1/file.txt" }), { status: 200 });
      }
      if (init?.method === "GET") {
        return new Response(Buffer.from("hello-storage"), { status: 200 });
      }
      if (init?.method === "DELETE") {
        return new Response(null, { status: 200 });
      }
      return new Response(null, { status: 404 });
    });
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    const driver = new SupabaseStorageDriver(
      "https://proj.supabase.co",
      "service-role-key",
      "handover-submissions",
    );

    const savedPath = await driver.saveObject(
      Buffer.from("hello-storage"),
      "file.txt",
      "sub1",
      "text/plain",
    );
    expect(savedPath).toBe("supabase://handover-submissions/sub1/file.txt");

    const content = await driver.readObject(savedPath);
    expect(content.toString("utf8")).toBe("hello-storage");

    const deleted = await driver.deleteObject(savedPath);
    expect(deleted).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it("rejects path traversal keys in SupabaseStorageDriver", async () => {
    const driver = new SupabaseStorageDriver("https://proj.supabase.co", "service-role-key");
    await expect(driver.readObject("supabase://handover-submissions/../secret")).rejects.toThrow(
      "Invalid Supabase storage key",
    );
  });
});
