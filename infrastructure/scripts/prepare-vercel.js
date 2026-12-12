import fs from "fs";
import path from "path";

const rootDir = process.cwd();
const frontendVercelOutput = path.join(rootDir, "frontend", ".vercel", "output");
const rootVercelOutput = path.join(rootDir, ".vercel", "output");
const distOutput = path.join(rootDir, "dist");

function copyDirSync(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  const entries = fs.readdirSync(src, { withFileTypes: true });

  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);

    if (entry.isDirectory()) {
      copyDirSync(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

try {
  // 1. Move/Copy frontend/.vercel/output to repo root .vercel/output for Vercel Build Output API v3
  if (fs.existsSync(frontendVercelOutput)) {
    console.log(
      `[prepare-vercel] Syncing Build Output API from ${frontendVercelOutput} to ${rootVercelOutput}`,
    );
    copyDirSync(frontendVercelOutput, rootVercelOutput);
  }

  // 2. Also populate root "dist" with static assets as fallback
  const staticSrc = fs.existsSync(path.join(frontendVercelOutput, "static"))
    ? path.join(frontendVercelOutput, "static")
    : path.join(rootDir, "frontend", ".output", "public");

  if (fs.existsSync(staticSrc)) {
    console.log(`[prepare-vercel] Populating fallback dist directory from ${staticSrc}`);
    copyDirSync(staticSrc, distOutput);
  }

  console.log("[prepare-vercel] Vercel build preparation completed successfully.");
} catch (err) {
  console.error("[prepare-vercel] Error preparing output directories:", err);
  process.exit(1);
}
