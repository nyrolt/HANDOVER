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
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes("node_modules")) return undefined;
            if (id.includes("framer-motion")) return "vendor-motion";
            if (id.includes("lucide-react")) return "vendor-icons";
            if (id.includes("@radix-ui")) return "vendor-radix";
            if (id.includes("@tanstack")) return "vendor-tanstack";
            return undefined;
          },
        },
      },
    },
    resolve: {
      alias: {
        "@handover/shared": path.resolve(import.meta.dirname, "../shared/src/index.ts"),
      },
    },
    server: {
      host: "127.0.0.1",
      allowedHosts: [".devtunnels.ms"],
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
      },
    },
    preview: {
      host: "127.0.0.1",
      port: 4173,
      strictPort: true,
    },
  },
});
