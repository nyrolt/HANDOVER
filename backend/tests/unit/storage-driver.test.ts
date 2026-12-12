import { describe, it, expect, afterEach, vi } from "vitest";
import {
  FileStorageService,
  LocalStorageDriver,
  SupabaseStorageDriver,
} from "../../src/integrations/fileStorage.service";

describe("FileStorageService drivers", () => {
  const originalDriver = process.env.STORAGE_DRIVER;
  const originalSupabaseUrl = process.env.SUPABASE_URL;
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    FileStorageService.setDriver(null);
    if (originalDriver === undefined) {
      delete process.env.STORAGE_DRIVER;
    } else {
      process.env.STORAGE_DRIVER = originalDriver;
    }
    if (originalSupabaseUrl === undefined) {
      delete process.env.SUPABASE_URL;
    } else {
      process.env.SUPABASE_URL = originalSupabaseUrl;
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
    process.env.SUPABASE_URL = "https://proj.supabase.co";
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
    process.env.SUPABASE_URL = "https://proj.supabase.co";
    const driver = new SupabaseStorageDriver("https://proj.supabase.co", "service-role-key");
    await expect(driver.readObject("supabase://handover-submissions/../secret")).rejects.toThrow(
      "Invalid Supabase storage key",
    );
  });

  it("blocks SSRF / unapproved egress hosts in SupabaseStorageDriver", async () => {
    const driver = new SupabaseStorageDriver("http://169.254.169.254", "service-role-key");
    await expect(driver.readObject("supabase://handover-submissions/file.txt")).rejects.toThrow(
      /Blocked SSRF target|Blocked outbound egress host/,
    );
  });
});
