import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, type Plugin } from "vite";
import { metaContentSecurityPolicy } from "../vite.config.ts";
import { readBuildId } from "./newBuild.ts";

let outDir = "";
let html = "";

beforeAll(async () => {
  outDir = await mkdtemp(join(tmpdir(), "openbeacon-viewer-build-"));
  await build({
    root: join(import.meta.dir, ".."),
    logLevel: "silent",
    build: { outDir, emptyOutDir: true },
  });
  html = await readFile(join(outDir, "index.html"), "utf8");
}, 60_000);

afterAll(async () => {
  await rm(outDir, { recursive: true, force: true });
});

describe("built web viewer", () => {
  test("has no inline scripts or styles", () => {
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi)];
    expect(scripts.length).toBeGreaterThan(0);
    for (const [, attributes, body] of scripts) {
      expect(attributes).toMatch(/\bsrc="\.\/assets\//);
      expect(body?.trim()).toBe("");
    }
    expect(html).not.toMatch(/<style\b/i);
    expect(html).not.toMatch(/\sstyle\s*=/i);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
  });

  test("carries a build id before anything loads", () => {
    const id = readBuildId(html);
    expect(id).toMatch(/^[0-9a-f]{16}$/);
    expect(html.indexOf(`content="${id}"`)).toBeLessThan(html.indexOf("<script"));
  });

  test("gets the same build id from the same code and a new one when the code or page changes", async () => {
    const rebuild = async (plugins: Plugin[]) => {
      const dir = await mkdtemp(join(tmpdir(), "openbeacon-viewer-build-"));
      await build({
        root: join(import.meta.dir, ".."),
        logLevel: "silent",
        build: { outDir: dir, emptyOutDir: true },
        plugins,
      });
      const id = readBuildId(await readFile(join(dir, "index.html"), "utf8"));
      await rm(dir, { recursive: true, force: true });
      return id;
    };
    expect(await rebuild([])).toBe(readBuildId(html));
    const changed = await rebuild([
      {
        name: "change-the-code",
        transform: (code, id) =>
          id.endsWith("/src/main.tsx") ? `${code}\nconsole.info(1);` : null,
      },
    ]);
    expect(changed).not.toBeNull();
    expect(changed).not.toBe(readBuildId(html));
    const changedPage = await rebuild([
      {
        name: "change-the-page",
        transformIndexHtml: (page) =>
          page.replace("<title>", '<meta name="test" content="1" />\n    <title>'),
      },
    ]);
    expect(changedPage).not.toBeNull();
    expect(changedPage).not.toBe(readBuildId(html));
  }, 60_000);

  test("sets the Content Security Policy before anything loads", () => {
    const policy = html.indexOf(`content="${metaContentSecurityPolicy}"`);
    expect(policy).toBeGreaterThan(-1);
    expect(policy).toBeLessThan(html.indexOf("<script"));
    expect(metaContentSecurityPolicy).toContain("script-src 'self';");
    expect(metaContentSecurityPolicy).not.toContain("unsafe");
  });

  test("takes no styles such as w-[1234px] from tests, since the image leaves tests out", async () => {
    const assets = join(outDir, "assets");
    for (const file of (await readdir(assets)).filter((name) => name.endsWith(".css"))) {
      expect((await readFile(join(assets, file), "utf8")).includes("width:1234px")).toBe(false);
    }
  });

  test("ships the licences of everything it bundles", async () => {
    const licences = await readFile(join(outDir, "licences.txt"), "utf8");
    for (const name of [
      "## maplibre-gl",
      "## react ",
      "## Figtree",
      "## Red Hat Display",
      "## Map glyphs (Noto)",
      "## Map sprites (Protomaps basemaps-assets)",
    ]) {
      expect(licences).toContain(name);
    }
    const emptySections = licences
      .split(/^## /m)
      .slice(1)
      .filter((section) => section.slice(section.indexOf("\n")).trim() === "")
      .map((section) => section.split("\n")[0]);
    expect(emptySections).toEqual([]);
    expect(licences).toContain("Copyright 2021 Protomaps LLC");
    expect(licences).toContain("Copyright 2019-2023 Protomaps LLC, Kelso Cartography");
    expect(licences).toContain("SIL Open Font License");
    expect(licences).toContain("Copyright (c) 2017 Mapzen");
    for (const file of ["FONT-LICENSE.txt", "SPRITE-LICENSE.txt"]) {
      expect((await readdir(join(outDir, "map"))).includes(file)).toBe(true);
    }
  });

  test("bundles one copy of zod", async () => {
    const assets = join(outDir, "assets");
    let copies = 0;
    for (const file of (await readdir(assets)).filter((name) => name.endsWith(".js"))) {
      copies += (await readFile(join(assets, file), "utf8")).split("Cloudflare").length - 1;
    }
    expect(copies).toBe(1);
  });

  test("uses relative paths so it works at / and at /viewer", async () => {
    expect(html).not.toMatch(/(?:src|href)="\//);
    const css = (await readdir(join(outDir, "assets"))).filter((file) => file.endsWith(".css"));
    for (const file of css) {
      expect(await readFile(join(outDir, "assets", file), "utf8")).not.toMatch(/url\(\/(?!\/)/);
    }
  });
});
