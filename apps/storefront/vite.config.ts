import { defineConfig } from "vite";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const projectId = createHash("sha256").update(fileURLToPath(new URL(".", import.meta.url))).digest("hex").slice(0, 12);

const proxy = { "/api": { target: process.env.FITSUPPLY_GATEWAY_URL ?? "http://127.0.0.1:3000", changeOrigin: true, rewrite: (path: string) => path.replace(/^\/api/, "") } };

export default defineConfig({
  // User shells and isolated agent sessions must not share a Windows-owned cache.
  cacheDir: join(tmpdir(), "fitsupply-storefront", projectId, "vite"),
  server: { proxy },
  preview: { proxy },
  build: { outDir: "dist/client" },
});
