import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { apiRoutes } from "../../src/routes/index.js";

const openApiPath = path.resolve(import.meta.dirname, "../../../docs/openapi.yaml");

function normalizeExpressPath(routePath: string): string {
  return routePath.replace(/:([A-Za-z0-9_]+)/g, "{$1}");
}

function parseOpenApiPathMethods(yamlText: string): Map<string, Set<string>> {
  const lines = yamlText.split(/\r?\n/);
  const map = new Map<string, Set<string>>();
  let inPaths = false;
  let currentPath: string | null = null;

  for (const line of lines) {
    if (/^paths:\s*$/.test(line)) {
      inPaths = true;
      continue;
    }
    if (inPaths && /^[a-zA-Z0-9_-]+:/.test(line)) {
      inPaths = false;
      currentPath = null;
      continue;
    }
    if (!inPaths) continue;

    const pathMatch = /^ {2}(\/[^:\s]+):\s*$/.exec(line);
    if (pathMatch && pathMatch[1]) {
      currentPath = pathMatch[1];
      if (!map.has(currentPath)) {
        map.set(currentPath, new Set());
      }
      continue;
    }

    const methodMatch = /^ {4}(get|post|put|patch|delete|head|options):\s*$/.exec(line);
    if (currentPath && methodMatch && methodMatch[1]) {
      map.get(currentPath)!.add(methodMatch[1].toUpperCase());
    }
  }

  return map;
}

describe("P2-5 OpenAPI 3.1 Specification Coverage", () => {
  it("documents OpenAPI 3.1.0 header, security schemes, and 100% of Express API endpoints", () => {
    expect(fs.existsSync(openApiPath)).toBe(true);
    const content = fs.readFileSync(openApiPath, "utf8");

    expect(content).toMatch(/^openapi:\s*3\.1\.0/m);
    expect(content).toContain("sessionCookie:");
    expect(content).toContain("csrfHeader:");

    const documented = parseOpenApiPathMethods(content);

    // Health probes mounted directly on Express app
    for (const probe of ["/api/live", "/api/health", "/api/ready"]) {
      expect(documented.get(probe)?.has("GET"), `Missing GET ${probe} in docs/openapi.yaml`).toBe(
        true,
      );
    }

    // Every route registered in apiRoutes
    const missing: string[] = [];
    for (const route of apiRoutes) {
      const openApiRoute = normalizeExpressPath(route.path);
      const methods = documented.get(openApiRoute);
      if (!methods || !methods.has(route.method.toUpperCase())) {
        missing.push(`${route.method.toUpperCase()} ${openApiRoute}`);
      }
    }

    expect(missing).toEqual([]);
  });
});
