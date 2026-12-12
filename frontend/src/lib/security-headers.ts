/**
 * Runtime-agnostic security headers and per-request CSP nonce injection for Handover's
 * TanStack Start SSR entry (works in both Node.js Nitro and Cloudflare Workers).
 */

export interface FrontendCspOptions {
  nonce: string;
  apiOrigin?: string | undefined;
  apiOrigins?: string[] | undefined;
  devWsOrigins?: string[] | undefined;
  isHttps?: boolean | undefined;
}

const DEFAULT_DEV_API_ORIGIN = "http://localhost:5000";

/**
 * Generates a cryptographically strong 128-bit base64 nonce using standard Web Crypto.
 */
export function generateCspNonce(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

/**
 * Normalizes a configured URL/origin string into a bare origin (e.g. "https://api.example.com").
 */
export function parseSafeOrigin(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
    return parsed.origin;
  } catch {
    return undefined;
  }
}

/**
 * Normalizes a WebSocket origin (ws: / wss:) strictly to scheme + host + port.
 */
function parseSafeWsOrigin(raw: string): string | undefined {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") return undefined;
    return parsed.origin;
  } catch {
    return undefined;
  }
}

/**
 * For loopback origins (localhost / 127.0.0.1), returns both loopback spellings on the
 * exact same protocol and port. Non-loopback origins are returned verbatim as a single entry.
 */
export function expandLoopbackOrigins(origin: string): string[] {
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    const portSuffix = parsed.port ? `:${parsed.port}` : "";
    if (host === "localhost") {
      return [origin, `${parsed.protocol}//127.0.0.1${portSuffix}`];
    }
    if (host === "127.0.0.1") {
      return [origin, `${parsed.protocol}//localhost${portSuffix}`];
    }
    return [origin];
  } catch {
    return [];
  }
}

/**
 * Detects whether the current runtime is executing in local development mode.
 */
export function isDevelopmentMode(env?: Record<string, unknown>): boolean {
  const envNodeEnv = typeof env?.["NODE_ENV"] === "string" ? env["NODE_ENV"] : undefined;
  if (envNodeEnv) return envNodeEnv === "development";

  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const procNodeEnv = proc?.env?.["NODE_ENV"];
  if (procNodeEnv) return procNodeEnv === "development";

  const metaEnv = (import.meta as unknown as { env?: Record<string, unknown> }).env;
  if (typeof metaEnv?.["MODE"] === "string") {
    return metaEnv["MODE"] === "development";
  }
  return metaEnv?.["DEV"] === true;
}

function isLoopbackHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === "localhost" || lower === "127.0.0.1";
}

function isLoopbackOrigin(origin: string): boolean {
  try {
    return isLoopbackHostname(new URL(origin).hostname);
  } catch {
    return false;
  }
}

/**
 * Resolves the exact allowed API origins from runtime env, process.env, or Vite import.meta.env.
 * Mirrors frontend/src/services/api.ts: falls back to http://localhost:5000 only in development,
 * and expands loopback origins (localhost <-> 127.0.0.1) on the exact same port.
 * In production on non-loopback hosts, stray loopback API origins are never emitted into CSP.
 */
export function resolveConfiguredApiOrigins(
  env?: Record<string, unknown>,
  options?: { isDev?: boolean; requestUrl?: string },
): string[] {
  const isDev = options?.isDev ?? isDevelopmentMode(env);
  const requestIsLoopback = (() => {
    if (!options?.requestUrl) return isDev;
    try {
      return isLoopbackHostname(new URL(options.requestUrl).hostname);
    } catch {
      return isDev;
    }
  })();

  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const metaEnv = (import.meta as unknown as { env?: Record<string, unknown> }).env;

  const hasExplicitEnvOverride =
    env !== undefined &&
    ("VITE_API_BASE_URL" in env || "VITE_API_URL" in env || "API_ORIGIN" in env);

  const candidates = hasExplicitEnvOverride
    ? [env["VITE_API_BASE_URL"], env["VITE_API_URL"], env["API_ORIGIN"]]
    : [
        proc?.env?.["VITE_API_BASE_URL"],
        proc?.env?.["VITE_API_URL"],
        proc?.env?.["API_ORIGIN"],
        metaEnv?.["VITE_API_BASE_URL"],
        metaEnv?.["VITE_API_URL"],
      ];

  for (const candidate of candidates) {
    const parsed = parseSafeOrigin(candidate);
    if (parsed) {
      if (!isDev && !requestIsLoopback && isLoopbackOrigin(parsed)) {
        return [];
      }
      return Array.from(new Set(expandLoopbackOrigins(parsed)));
    }
  }

  if (isDev) {
    return Array.from(new Set(expandLoopbackOrigins(DEFAULT_DEV_API_ORIGIN)));
  }

  return [];
}

/**
 * Derives exact Vite HMR WebSocket origins for the current request host/port in development only.
 */
export function resolveDevWsOrigins(request: Request, isDev: boolean): string[] {
  if (!isDev) return [];
  try {
    const parsed = new URL(request.url);
    const wsProto = parsed.protocol === "https:" ? "wss:" : "ws:";
    const portSuffix = parsed.port ? `:${parsed.port}` : "";
    const baseWs = `${wsProto}//${parsed.hostname}${portSuffix}`;
    return Array.from(new Set(expandLoopbackOrigins(baseWs)))
      .map(parseSafeWsOrigin)
      .filter((v): v is string => Boolean(v));
  } catch {
    return [];
  }
}

/**
 * Builds a strict, practical Content-Security-Policy for Handover frontend pages:
 * - Scripts: strictly 'self' + per-request cryptographic nonce (no 'unsafe-inline' or 'unsafe-eval').
 * - Styles: 'self' + 'unsafe-inline' + Google Fonts stylesheet (required by Radix/Framer/Tailwind runtime styles & __root.tsx fonts).
 * - Fonts: 'self' + data: + Google Fonts static host.
 * - Images: 'self' + data: + blob: (+ configured API origins for authenticated marketplace listing images).
 * - Connections: 'self' + configured API origins (+ dev-only HMR WebSocket origins) + Supabase.
 * - Framing & Objects: frame-ancestors 'none', object-src 'none', base-uri 'self', form-action 'self'.
 */
export function buildFrontendCsp({
  nonce,
  apiOrigin,
  apiOrigins,
  devWsOrigins,
  isHttps,
}: FrontendCspOptions): string {
  const normalizedApiOrigins = new Set<string>();
  const singleOrigin = parseSafeOrigin(apiOrigin);
  if (singleOrigin) {
    for (const o of expandLoopbackOrigins(singleOrigin)) {
      normalizedApiOrigins.add(o);
    }
  }
  for (const raw of apiOrigins || []) {
    const parsed = parseSafeOrigin(raw);
    if (parsed) {
      for (const o of expandLoopbackOrigins(parsed)) {
        normalizedApiOrigins.add(o);
      }
    }
  }

  const normalizedWsOrigins = (devWsOrigins || [])
    .map(parseSafeWsOrigin)
    .filter((v): v is string => Boolean(v));

  const imgSources = Array.from(
    new Set(["'self'", "data:", "blob:", ...normalizedApiOrigins]),
  ).join(" ");
  const connectSources = Array.from(
    new Set(["'self'", ...normalizedApiOrigins, ...normalizedWsOrigins, "https://*.supabase.co"]),
  ).join(" ");

  const directives = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    `img-src ${imgSources}`,
    `connect-src ${connectSources}`,
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ];

  if (isHttps) {
    directives.push("upgrade-insecure-requests");
  }

  return directives.join("; ");
}

/**
 * Injects the per-request nonce attribute into every <script> opening tag in SSR HTML
 * that does not already carry a nonce attribute.
 */
export function injectScriptNonces(html: string, nonce: string): string {
  return html.replace(/<script\b(?![^>]*\bnonce\s*=)([^>]*)>/gi, `<script nonce="${nonce}"$1>`);
}

function isHttpsRequest(request: Request): boolean {
  const forwardedProto = request.headers.get("x-forwarded-proto");
  if (forwardedProto) {
    return forwardedProto.split(",")[0]?.trim().toLowerCase() === "https";
  }
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Wraps an SSR or error Response with strict frontend security headers and per-request CSP nonces.
 */
export async function applyFrontendSecurityHeaders(
  response: Response,
  request: Request,
  env?: unknown,
): Promise<Response> {
  const nonce = generateCspNonce();
  const envObj = env && typeof env === "object" ? (env as Record<string, unknown>) : undefined;
  const isDev = isDevelopmentMode(envObj);
  const apiOrigins = resolveConfiguredApiOrigins(envObj, { isDev, requestUrl: request.url });
  const devWsOrigins = resolveDevWsOrigins(request, isDev);
  const https = isHttpsRequest(request);

  const headers = new Headers(response.headers);
  headers.set(
    "Content-Security-Policy",
    buildFrontendCsp({ nonce, apiOrigins, devWsOrigins, isHttps: https }),
  );
  headers.set("X-Frame-Options", "DENY");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (https) {
    headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
  }

  const contentType = headers.get("content-type") ?? "";
  if (contentType.toLowerCase().includes("text/html") && response.body !== null) {
    const html = await response.text();
    const rewrittenHtml = injectScriptNonces(html, nonce);
    headers.delete("content-length");
    return new Response(rewrittenHtml, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
