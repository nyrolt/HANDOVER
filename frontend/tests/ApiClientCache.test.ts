import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { api, clearApiCache, clearCsrfToken, setCsrfToken } from "@/services/api";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("API client caching, deduplication, and network errors", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    clearApiCache();
    clearCsrfToken();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("deduplicates concurrent GET requests and serves warm responses from cache until mutated", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "POST") {
        return jsonResponse({ success: true, data: { id: "sec_2" } }, 201);
      }
      if (url.includes("/api/teacher/sections")) {
        return jsonResponse({ success: true, data: [{ id: "sec_1" }] });
      }
      return jsonResponse({ success: true, data: {} });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const [a, b] = await Promise.all([
      api.get<Array<{ id: string }>>("/api/teacher/sections"),
      api.get<Array<{ id: string }>>("/api/teacher/sections"),
    ]);
    expect(a.success).toBe(true);
    expect(b.success).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Warm cache hit
    const c = await api.get<Array<{ id: string }>>("/api/teacher/sections");
    expect(c.data?.[0]?.id).toBe("sec_1");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Mutating request invalidates GET cache
    setCsrfToken("csrf-test-token");
    await api.post("/api/teacher/sections", { sectionName: "B" });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await api.get<Array<{ id: string }>>("/api/teacher/sections");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("never caches /api/auth/* endpoints", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ success: true, data: { user: { id: "u1" } } }),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await api.get("/api/auth/me");
    await api.get("/api/auth/me");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("turns raw TypeError('Failed to fetch') into an actionable backend unreachable message", async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await api.get("/api/workspace/projects");
    expect(res.success).toBe(false);
    expect(res.status).toBe(0);
    expect(res.error).toMatch(/Cannot reach Handover backend server/i);
  });
});
