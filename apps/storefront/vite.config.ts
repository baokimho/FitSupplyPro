import { defineConfig } from "vite";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const gatewayUrl = process.env.FITSUPPLY_GATEWAY_URL ?? "http://127.0.0.1:3000";
const projectId = createHash("sha256").update(fileURLToPath(new URL(".", import.meta.url))).update(gatewayUrl).digest("hex").slice(0, 12);

const proxy = { "/api": { target: gatewayUrl, changeOrigin: true, rewrite: (path: string) => path.replace(/^\/api/, "") } };

export default defineConfig({
  // Isolate Vite's cache by checkout, gateway, and Windows temp directory.
  cacheDir: join(tmpdir(), "fitsupply-storefront", projectId, "vite"),
  server: { proxy },
  preview: { proxy },
  build: { outDir: "dist/client" },
});
