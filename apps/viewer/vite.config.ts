import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, relative, sep } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { contentSecurityPolicy } from "./src/contentSecurityPolicy.ts";
import { buildIdMetaName } from "./src/newBuild.ts";

const mapAssetsDir = join(import.meta.dirname, "../../packages/client-core/assets/map");

const mapAssetFiles = async () =>
  (await readdir(mapAssetsDir, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile() && /\.(pbf|png|json)$|-LICENSE\.txt$/.test(entry.name))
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

const resolvePackageFile = createRequire(join(import.meta.dirname, "package.json")).resolve;

const bundledAssetLicences = [
  ["Figtree", resolvePackageFile("@fontsource-variable/figtree/LICENSE")],
  ["Red Hat Display", resolvePackageFile("@fontsource-variable/red-hat-display/LICENSE")],
  ["Map glyphs (Noto)", join(mapAssetsDir, "FONT-LICENSE.txt")],
  ["Map sprites (Protomaps basemaps-assets)", join(mapAssetsDir, "SPRITE-LICENSE.txt")],
  ["pmtiles", join(import.meta.dirname, "licences/pmtiles-LICENSE.txt")],
  ["@protomaps/basemaps", join(import.meta.dirname, "licences/protomaps-basemaps-LICENSE.txt")],
] as const;

const licences = (): Plugin => ({
  name: "openbeacon-licences",
  apply: "build",
  generateBundle: {
    order: "post",
    async handler(_, bundle) {
      const file = bundle["licences.txt"];
      if (file?.type !== "asset") throw new Error("Vite didn't write licences.txt.");
      let text = `${String(file.source).trimEnd()}\n`;
      const appended: string[] = [];
      for (const [name, path] of bundledAssetLicences) {
        const licence = (await readFile(path, "utf8")).trim();
        const heading = text.indexOf(`\n## ${name} - `);
        const headingEnd = heading === -1 ? -1 : text.indexOf("\n", heading + 1);
        if (headingEnd !== -1 && /^(\n## |\n?$)/.test(text.slice(headingEnd + 1))) {
          text = `${text.slice(0, headingEnd + 1)}\n${licence}\n${text.slice(headingEnd + 1)}`;
        } else {
          appended.push(`## ${name}\n\n${licence}\n`);
        }
      }
      file.source = `${text}\n${appended.join("\n")}`;
    },
  },
});

const buildId = (): Plugin => ({
  name: "openbeacon-build-id",
  apply: "build",
  transformIndexHtml: {
    order: "post",
    handler: (html, { bundle }) => {
      const hash = createHash("sha256").update(html);
      for (const [name, output] of Object.entries(bundle ?? {}).sort(([a], [b]) =>
        a.localeCompare(b),
      )) {
        hash.update(name).update(output.type === "chunk" ? output.code : output.source);
      }
      return html.replace(
        '<meta charset="UTF-8" />',
        `<meta charset="UTF-8" />\n    <meta name="${buildIdMetaName}" content="${hash.digest("hex").slice(0, 16)}" />`,
      );
    },
  },
});

export const metaContentSecurityPolicy = contentSecurityPolicy(["https:"]);

export default defineConfig({
  base: "./",
  resolve: { dedupe: ["zod"] },
  build: { assetsInlineLimit: 0, license: { fileName: "licences.txt" } },
  plugins: [
    react(),
    tailwindcss(),
    mapAssets(),
    licences(),
    buildId(),
    {
      name: "content-security-policy",
      apply: "build",
      transformIndexHtml: (html) =>
        html.replace(
          '<meta charset="UTF-8" />',
          `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${metaContentSecurityPolicy}" />`,
        ),
    },
  ],
});
