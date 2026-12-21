const ENV_API_BASE = import.meta.env.VITE_API_BASE_URL ?? import.meta.env.VITE_API_URL;
const RAW_API_BASE_URL =
  ENV_API_BASE && ENV_API_BASE.trim().length > 0
    ? ENV_API_BASE.trim().replace(/\/+$/, "")
    : import.meta.env.DEV
      ? "http://localhost:5000"
      : "";

export const API_BASE_URL =
  typeof window !== "undefined" &&
  window.location.hostname === "127.0.0.1" &&
  RAW_API_BASE_URL.startsWith("http://localhost")
    ? RAW_API_BASE_URL.replace("http://localhost", "http://127.0.0.1")
    : RAW_API_BASE_URL;

export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
  code?: string;
  status?: number;
}

export interface ApiRequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  headers?: Record<string, string>;
  params?: Record<string, string | undefined>;
  skipAuthExpiryNotify?: boolean;
  skipCache?: boolean;
}

type UnauthorizedListener = (status: number, path: string, error?: string) => void;

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const GET_CACHE_TTL_MS = 15_000;
const GET_CACHE_MAX_ENTRIES = 100;

// Held strictly in process memory — never persisted to localStorage or sessionStorage
let inMemoryCsrfToken: string | null = null;
const unauthorizedListeners = new Set<UnauthorizedListener>();
const getCache = new Map<string, { response: ApiResponse<unknown>; expiresAt: number }>();
const inFlightGets = new Map<string, Promise<ApiResponse<unknown>>>();

function isCacheableGet(endpoint: string, skipCache?: boolean): boolean {
  if (skipCache) return false;
  if (endpoint.startsWith("/api/auth/") || endpoint.startsWith("/api/health")) return false;
  return true;
}

export function clearApiCache(): void {
  getCache.clear();
  inFlightGets.clear();
}

function setCachedGet(key: string, response: ApiResponse<unknown>): void {
  const now = Date.now();
  if (getCache.size >= GET_CACHE_MAX_ENTRIES) {
    for (const [k, v] of getCache.entries()) {
      if (v.expiresAt <= now) getCache.delete(k);
    }
    while (getCache.size >= GET_CACHE_MAX_ENTRIES) {
      const oldest = getCache.keys().next().value;
      if (oldest === undefined) break;
      getCache.delete(oldest);
    }
  }
  getCache.set(key, { response, expiresAt: now + GET_CACHE_TTL_MS });
}

function readCsrfCookie(): string | null {
  if (typeof document === "undefined" || !document.cookie) {
    return null;
  }
  const cookies = document.cookie.split(";");
  for (const part of cookies) {
    const trimmed = part.trim();
    if (trimmed.startsWith("handover_csrf=")) {
      const val = trimmed.slice("handover_csrf=".length);
      try {
        return decodeURIComponent(val);
      } catch {
        return val;
      }
    }
  }
  return null;
}

export function setCsrfToken(token: string | null): void {
  inMemoryCsrfToken = token && token.length > 0 ? token : null;
}

let csrfFlightPromise: Promise<string | null> | null = null;

export function clearCsrfToken(): void {
  inMemoryCsrfToken = null;
  csrfFlightPromise = null;
  clearApiCache();
}

export function getCsrfToken(): string | null {
  return readCsrfCookie() || inMemoryCsrfToken;
}

export function onUnauthorizedResponse(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

export function formatHttpErrorMessage(
  status: number | undefined,
  serverMessage: string | undefined,
  fallback: string,
): string {
  const detail = (serverMessage || "").trim();
  if (status === 401) {
    return detail || "Your session has expired or is invalid. Please sign in again.";
  }
  if (status === 403) {
    return detail || "You do not have permission to perform this action.";
  }
  if (status === 409) {
    return detail || "This record conflicts with existing data. Please review and try again.";
  }
  if (status === 429) {
    return detail || "Too many requests right now. Please wait a moment and try again.";
  }
  return detail || fallback;
}

async function ensureCsrfToken(): Promise<string | null> {
  const existing = getCsrfToken();
  if (existing) {
    return existing;
  }

  if (csrfFlightPromise) {
    return csrfFlightPromise;
  }

  csrfFlightPromise = (async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/api/auth/csrf`, {
        method: "GET",
        credentials: "include",
      });
      if (!res.ok) {
        return readCsrfCookie();
      }
      const payload = (await res.json()) as {
        success?: boolean;
        data?: { csrfToken?: string };
      };
      const token = payload?.data?.csrfToken || readCsrfCookie() || null;
      if (token) {
        inMemoryCsrfToken = token;
      }
      return token;
    } catch {
      return readCsrfCookie();
    } finally {
      csrfFlightPromise = null;
    }
  })();

  return csrfFlightPromise;
}

export async function apiRequest<T = unknown>(
  endpoint: string,
  options: ApiRequestOptions = {},
): Promise<ApiResponse<T>> {
  const method = options.method || "GET";
  let url = `${API_BASE_URL}${endpoint}`;

  if (options.params) {
    const searchParams = new URLSearchParams();
    Object.entries(options.params).forEach(([key, val]) => {
      if (val !== undefined && val !== "") {
        searchParams.append(key, val);
      }
    });
    const qs = searchParams.toString();
    if (qs) {
      url += (url.includes("?") ? "&" : "?") + qs;
    }
  }

  const cacheableGet = method === "GET" && isCacheableGet(endpoint, options.skipCache);
  if (cacheableGet) {
    const cached = getCache.get(url);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.response as ApiResponse<T>;
    }
    if (cached) {
      getCache.delete(url);
    }
    const existingFlight = inFlightGets.get(url);
    if (existingFlight) {
      return existingFlight as Promise<ApiResponse<T>>;
    }
  }

  const executeRequest = async (): Promise<ApiResponse<T>> => {
    const headers: Record<string, string> = {
      ...(options.headers || {}),
    };

    if (options.body !== undefined && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }

    if (MUTATING_METHODS.has(method)) {
      const csrfToken = await ensureCsrfToken();
      if (csrfToken) {
        headers["X-CSRF-Token"] = csrfToken;
      }
    }

    try {
      let res = await fetch(url, {
        method,
        headers,
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
        credentials: "include",
      });

      if (res.status === 403 && MUTATING_METHODS.has(method)) {
        const cloned = res.clone();
        const errBody = (await cloned.json().catch(() => ({}))) as { error?: string };
        if ((errBody.error || "").toLowerCase().includes("csrf")) {
          clearCsrfToken();
          const freshRes = await fetch(`${API_BASE_URL}/api/auth/csrf`, {
            method: "GET",
            credentials: "include",
          });
          if (freshRes.ok) {
            const freshPayload = (await freshRes.json().catch(() => ({}))) as {
              data?: { csrfToken?: string };
            };
            const freshToken = freshPayload?.data?.csrfToken || readCsrfCookie();
            if (freshToken) {
              inMemoryCsrfToken = freshToken;
              headers["X-CSRF-Token"] = freshToken;
              res = await fetch(url, {
                method,
                headers,
                ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
                credentials: "include",
              });
            }
          }
        }
      }

      const contentType = res.headers.get("content-type") || "";
      const isJson = contentType.includes("application/json");
      const data = (isJson ? await res.json() : await res.text()) as Record<string, unknown>;

      if (!res.ok) {
        const errorMsg =
          typeof data === "object" && data !== null && typeof data["error"] === "string"
            ? data["error"]
            : typeof data === "object" && data !== null && typeof data["message"] === "string"
              ? data["message"]
              : `HTTP Error ${res.status}`;

        if (res.status === 401) {
          clearApiCache();
          if (!options.skipAuthExpiryNotify) {
            unauthorizedListeners.forEach((listener) => listener(401, endpoint, errorMsg));
          }
        }

        return {
          success: false,
          status: res.status,
          error: formatHttpErrorMessage(res.status, errorMsg, `HTTP Error ${res.status}`),
          code:
            typeof data === "object" && data !== null && typeof data["code"] === "string"
              ? data["code"]
              : undefined,
        };
      }

      if (MUTATING_METHODS.has(method)) {
        clearApiCache();
      }

      let finalResponse: ApiResponse<T>;
      if (typeof data === "object" && data !== null && "success" in data) {
        const responseObj = data as unknown as ApiResponse<T>;
        const maybeData = responseObj.data as { csrfToken?: string } | undefined;
        if (maybeData && typeof maybeData === "object" && typeof maybeData.csrfToken === "string") {
          setCsrfToken(maybeData.csrfToken);
        }
        finalResponse = {
          ...responseObj,
          status: res.status,
        };
      } else {
        finalResponse = {
          success: true,
          status: res.status,
          data: data as unknown as T,
        };
      }

      if (cacheableGet && finalResponse.success) {
        setCachedGet(url, finalResponse as ApiResponse<unknown>);
      }

      return finalResponse;
    } catch (err: unknown) {
      const rawMsg = err instanceof Error ? err.message : "";
      const isNetworkFailure =
        !rawMsg ||
        /failed to fetch|load failed|networkerror|fetch failed|network request failed/i.test(
          rawMsg,
        );
      const msg = isNetworkFailure
        ? `Cannot reach Handover backend server (${API_BASE_URL || "API"}). Ensure the backend server is running and restarted.`
        : rawMsg;
      return {
        success: false,
        status: 0,
        error: msg,
      };
    }
  };

  if (!cacheableGet) {
    return executeRequest();
  }

  const flight = executeRequest().finally(() => {
    inFlightGets.delete(url);
  });
  inFlightGets.set(url, flight as Promise<ApiResponse<unknown>>);
  return flight;
}

export const api = {
  get<T = unknown>(endpoint: string, options: Omit<ApiRequestOptions, "method" | "body"> = {}) {
    return apiRequest<T>(endpoint, { ...options, method: "GET" });
  },
  post<T = unknown>(
    endpoint: string,
    body?: unknown,
    options: Omit<ApiRequestOptions, "method" | "body"> = {},
  ) {
    return apiRequest<T>(endpoint, { ...options, method: "POST", body });
  },
  put<T = unknown>(
    endpoint: string,
    body?: unknown,
    options: Omit<ApiRequestOptions, "method" | "body"> = {},
  ) {
    return apiRequest<T>(endpoint, { ...options, method: "PUT", body });
  },
  patch<T = unknown>(
    endpoint: string,
    body?: unknown,
    options: Omit<ApiRequestOptions, "method" | "body"> = {},
  ) {
    return apiRequest<T>(endpoint, { ...options, method: "PATCH", body });
  },
  delete<T = unknown>(endpoint: string, options: Omit<ApiRequestOptions, "method" | "body"> = {}) {
    return apiRequest<T>(endpoint, { ...options, method: "DELETE" });
  },
};
