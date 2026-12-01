import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "vite";
import { metaContentSecurityPolicy } from "../vite.config.ts";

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
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
    expect(scripts.length).toBeGreaterThan(0);
    for (const [, attributes, body] of scripts) {
      expect(attributes).toMatch(/\bsrc="\.\/assets\//);
      expect(body?.trim()).toBe("");
    }
    expect(html).not.toMatch(/<style\b/);
    expect(html).not.toMatch(/\sstyle=/);
    expect(html).not.toMatch(/\son[a-z]+=/);
  });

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

  test("uses relative paths so it works at / and at /viewer", async () => {
    expect(html).not.toMatch(/(?:src|href)="\//);
    const css = (await readdir(join(outDir, "assets"))).filter((file) => file.endsWith(".css"));
    for (const file of css) {
      expect(await readFile(join(outDir, "assets", file), "utf8")).not.toMatch(/url\(\/(?!\/)/);
    }
  });
});
