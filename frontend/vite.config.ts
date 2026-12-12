import path from "node:path";
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

const rootEnvDir = path.resolve(import.meta.dirname, "..");

export default defineConfig({
  envDefine: false,
  tanstackStart: {
    server: { entry: "server" },
  },
  vite: {
    envDir: rootEnvDir,
    build: {
      sourcemap: false,
    },
    resolve: {
      alias: {
        "@handover/shared": path.resolve(import.meta.dirname, "../shared/src/index.ts"),
      },
    },
    server: {
      host: "127.0.0.1",
      port: 5173,
      strictPort: true,
      fs: {
        deny: [".env", ".env.*", "*.pem", "*.key", ".git"],
      },
      headers: {
        "X-Frame-Options": "DENY",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "strict-origin-when-cross-origin",
        "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
        "Content-Security-Policy":
          "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob: http://localhost:5000 http://127.0.0.1:5000; connect-src 'self' ws://127.0.0.1:5173 ws://localhost:5173 http://localhost:5000 http://127.0.0.1:5000 https://*.supabase.co; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'",
      },
    },
    preview: {
      host: "127.0.0.1",
      port: 4173,
      strictPort: true,
    },
  },
});
