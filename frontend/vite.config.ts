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
    resolve: {
      alias: {
        "@handover/shared": path.resolve(import.meta.dirname, "../shared/src/index.ts"),
      },
    },
    server: {
      host: "127.0.0.1",
      port: 5173,
      strictPort: true,
    },
  },
});
