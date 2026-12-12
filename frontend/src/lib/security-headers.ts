/**
 * Runtime-agnostic security headers and per-request CSP nonce injection for Handover's
 * TanStack Start SSR entry (works in both Node.js Nitro and Cloudflare Workers).
 */

export interface FrontendCspOptions {
  nonce: string;
  apiOrigin?: string | undefined;
  isHttps?: boolean | undefined;
}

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
 * Builds a strict, practical Content-Security-Policy for Handover frontend pages:
 * - Scripts: strictly 'self' + per-request cryptographic nonce (no 'unsafe-inline' or 'unsafe-eval').
 * - Styles: 'self' + 'unsafe-inline' + Google Fonts stylesheet (required by Radix/Framer/Tailwind runtime styles & __root.tsx fonts).
 * - Fonts: 'self' + data: + Google Fonts static host.
 * - Images: 'self' + data: + blob: (+ configured API origin for authenticated marketplace listing images).
 * - Connections: 'self' + configured API origin + Supabase.
 * - Framing & Objects: frame-ancestors 'none', object-src 'none', base-uri 'self', form-action 'self'.
 */
export function buildFrontendCsp({ nonce, apiOrigin, isHttps }: FrontendCspOptions): string {
  const safeApiOrigin = parseSafeOrigin(apiOrigin);
  const imgSources = Array.from(
    new Set(["'self'", "data:", "blob:", ...(safeApiOrigin ? [safeApiOrigin] : [])]),
  ).join(" ");
  const connectSources = Array.from(
    new Set(["'self'", "https://*.supabase.co", ...(safeApiOrigin ? [safeApiOrigin] : [])]),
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

function resolveConfiguredApiOrigin(env?: Record<string, unknown>): string | undefined {
  const envApi = env?.["VITE_API_BASE_URL"] ?? env?.["API_ORIGIN"];
  if (typeof envApi === "string" && envApi.trim()) {
    return parseSafeOrigin(envApi);
  }
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const procApi = proc?.env?.["VITE_API_BASE_URL"] ?? proc?.env?.["API_ORIGIN"];
  return parseSafeOrigin(procApi);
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
  const apiOrigin = resolveConfiguredApiOrigin(envObj);
  const https = isHttpsRequest(request);

  const headers = new Headers(response.headers);
  headers.set("Content-Security-Policy", buildFrontendCsp({ nonce, apiOrigin, isHttps: https }));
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
