import { describe, it, expect, afterEach, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  FileStorageService,
  LocalStorageDriver,
  SupabaseStorageDriver,
} from "../../src/integrations/fileStorage.service";

describe("FileStorageService drivers", () => {
  const originalDriver = process.env.STORAGE_DRIVER;
  const originalNodeEnv = process.env.NODE_ENV;
  const originalAllowLocal = process.env.ALLOW_LOCAL_STORAGE_IN_PROD;
  const originalSupabaseUrl = process.env.SUPABASE_URL;
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    FileStorageService.setDriver(null);
    if (originalDriver === undefined) {
      delete process.env.STORAGE_DRIVER;
    } else {
      process.env.STORAGE_DRIVER = originalDriver;
    }
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }
    if (originalAllowLocal === undefined) {
      delete process.env.ALLOW_LOCAL_STORAGE_IN_PROD;
    } else {
      process.env.ALLOW_LOCAL_STORAGE_IN_PROD = originalAllowLocal;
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

  it("does not execute filesystem mkdir at module import and runs SupabaseStorageDriver on read-only FS", async () => {
    const serviceSource = fs.readFileSync(
      path.resolve(__dirname, "../../src/integrations/fileStorage.service.ts"),
      "utf8",
    );
    expect(serviceSource).not.toContain("fs.mkdirSync");

    const mkdirSpy = vi.spyOn(fs.promises, "mkdir");
    process.env.SUPABASE_URL = "https://proj.supabase.co";
    globalThis.fetch = vi.fn(async (_url, init) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      if (init?.method === "GET") return new Response(Buffer.from("ro-fs"), { status: 200 });
      return new Response(JSON.stringify({ Key: "sub/doc.pdf" }), { status: 200 });
    }) as unknown as typeof fetch;

    const driver = new SupabaseStorageDriver("https://proj.supabase.co", "service-role-key");
    const saved = await driver.saveObject(
      Buffer.from("ro-fs"),
      "doc.pdf",
      "sub",
      "application/pdf",
    );
    const read = await driver.readObject(saved);
    expect(read.toString("utf8")).toBe("ro-fs");
    expect(mkdirSpy).not.toHaveBeenCalled();
  });

  it("requires STORAGE_DRIVER=supabase in production unless explicitly overridden", () => {
    process.env.NODE_ENV = "production";
    delete process.env.STORAGE_DRIVER;
    delete process.env.ALLOW_LOCAL_STORAGE_IN_PROD;
    expect(() => FileStorageService.getDriver()).toThrow("STORAGE_DRIVER=supabase is required");

    process.env.STORAGE_DRIVER = "supabase";
    expect(FileStorageService.getDriver()).toBeInstanceOf(SupabaseStorageDriver);
  });

  it("handles Supabase Storage timeouts, missing credentials, and HTTP failures cleanly", async () => {
    const unconfigured = new SupabaseStorageDriver("", "");
    await expect(
      unconfigured.saveObject(Buffer.from("x"), "a.txt", "orig", "text/plain"),
    ).rejects.toThrow("requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");

    process.env.SUPABASE_URL = "https://proj.supabase.co";
    globalThis.fetch = vi.fn(async () => {
      const timeoutErr = new Error("The operation was aborted due to timeout");
      timeoutErr.name = "TimeoutError";
      throw timeoutErr;
    }) as unknown as typeof fetch;

    const driver = new SupabaseStorageDriver(
      "https://proj.supabase.co",
      "service-role-key",
      "handover-submissions",
      500,
    );
    await expect(
      driver.saveObject(Buffer.from("x"), "a.txt", "orig", "text/plain"),
    ).rejects.toThrow("Supabase storage upload timed out after 500ms");

    globalThis.fetch = vi.fn(
      async () => new Response("Bucket not found", { status: 404 }),
    ) as unknown as typeof fetch;
    await expect(
      driver.saveObject(Buffer.from("x"), "a.txt", "orig", "text/plain"),
    ).rejects.toThrow("Supabase storage upload failed (404): Bucket not found");
    await expect(driver.readObject("supabase://handover-submissions/orig/a.txt")).rejects.toThrow(
      "Supabase storage read failed (404)",
    );
  });
});
