import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const mapAssetsDir = join(import.meta.dirname, "../../packages/client-core/assets/map");

const mapAssetFiles = async () =>
  (await readdir(mapAssetsDir, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile() && /\.(pbf|png|json)$/.test(entry.name))
    .map((entry) =>
      relative(mapAssetsDir, join(entry.parentPath, entry.name)).split(sep).join("/"),
    );

const mapAssets = (): Plugin => ({
  name: "openbeacon-map-assets",
  configureServer: (server) => {
    server.middlewares.use("/map/", (request, response, next) => {
      const path = decodeURIComponent((request.url ?? "").split("?")[0] ?? "");
      if (path.includes("..")) return next();
      readFile(join(mapAssetsDir, path)).then(
        (body) => response.end(body),
        () => next(),
      );
    });
  },
  async generateBundle() {
    for (const file of await mapAssetFiles()) {
      this.emitFile({
        type: "asset",
        fileName: `map/${file}`,
        source: await readFile(join(mapAssetsDir, file)),
      });
    }
  },
});

export const contentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' data: blob: https:",
  "connect-src 'self' https:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join("; ");

export default defineConfig({
  base: "./",
  build: { assetsInlineLimit: 0 },
  plugins: [
    react(),
    tailwindcss(),
    mapAssets(),
    {
      name: "content-security-policy",
      apply: "build",
      transformIndexHtml: (html) =>
        html.replace(
          '<meta charset="UTF-8" />',
          `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy}" />`,
        ),
    },
  ],
});
