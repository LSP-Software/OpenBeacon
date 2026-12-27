import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createViewerHandler, readViewerSettings } from "./serve.ts";

let dist = "";

beforeAll(async () => {
  dist = await mkdtemp(join(tmpdir(), "openbeacon-viewer-serve-"));
  await mkdir(join(dist, "assets"));
  await mkdir(join(dist, "map/fonts/Noto Sans Regular"), { recursive: true });
  await writeFile(join(dist, "index.html"), "<!doctype html><title>viewer</title>");
  await writeFile(join(dist, "assets/index-abc123.js"), "console.log(1);");
  await writeFile(join(dist, "map/fonts/Noto Sans Regular/0-255.pbf"), "glyphs");
  await writeFile(join(dist, "config.json"), '{"server":"https://wrong.example"}');
});

afterAll(async () => {
  await rm(dist, { recursive: true, force: true });
});

const handlerFor = async (environment: Record<string, string>) => {
  const settings = readViewerSettings(environment);
  if (!settings.success) throw settings.error;
  return createViewerHandler({ dist, settings: settings.data });
};

const get = async (environment: Record<string, string>, path: string, method = "GET") =>
  (await handlerFor(environment)).fetch(new Request(`http://viewer.test${path}`, { method }));

const hosted = {
  OPENBEACON_SERVER_URL: "https://api.openbeacon.net",
  OPENBEACON_STORAGE_ORIGINS: "https://cdn.openbeacon.net/file, https://account.r2.example.com",
};

const selfHosted = { OPENBEACON_SERVER_URL: "https://beacon.example.com/" };

const directives = (response: Response) =>
  new Map(
    (response.headers.get("Content-Security-Policy") ?? "").split("; ").map((directive) => {
      const [name = "", ...values] = directive.split(" ");
      return [name, values] as const;
    }),
  );

describe("web viewer settings", () => {
  test("need a server address", () => {
    expect(readViewerSettings({}).success).toBe(false);
    expect(readViewerSettings({ OPENBEACON_SERVER_URL: "beacon.example.com" }).success).toBe(false);
    expect(readViewerSettings({ OPENBEACON_SERVER_URL: "ftp://beacon.example.com" }).success).toBe(
      false,
    );
  });

  test("refuse a storage entry that isn't an address", () => {
    expect(
      readViewerSettings({ ...selfHosted, OPENBEACON_STORAGE_ORIGINS: "https://ok.example.com *" })
        .success,
    ).toBe(false);
    expect(
      readViewerSettings({ ...selfHosted, OPENBEACON_STORAGE_ORIGINS: "'unsafe-inline'" }).success,
    ).toBe(false);
  });

  test("refuse addresses that would change the Content Security Policy", () => {
    for (const address of [
      "https://a;script-src*.example.com",
      "https://cdn.example.com;img-src",
      "https://x'unsafe-inline'.example.com",
      "https://a;script-src-elem*",
    ]) {
      expect(readViewerSettings({ OPENBEACON_SERVER_URL: address }).success).toBe(false);
      expect(
        readViewerSettings({ ...selfHosted, OPENBEACON_STORAGE_ORIGINS: address }).success,
      ).toBe(false);
    }
  });

  test("accept names, ports and IP addresses", () => {
    for (const address of [
      "https://beacon.example.com:8443",
      "http://localhost:3000",
      "https://192.168.1.20",
      "https://[::1]:3000",
      "https://bücher.example",
    ]) {
      expect(readViewerSettings({ OPENBEACON_SERVER_URL: address }).success).toBe(true);
    }
  });
});

describe("web viewer server", () => {
  test("serves the server address from its settings, not the built config file", async () => {
    const response = await get(hosted, "/config.json");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({
      server: "https://api.openbeacon.net",
      selfHosted: false,
    });

    const own = await get(selfHosted, "/config.json");
    expect(await own.json()).toEqual({ server: "https://beacon.example.com", selfHosted: true });
  });

  test("lets the page connect only to itself, the server, its storage and the hosted service for feedback", async () => {
    const response = await get(hosted, "/");
    const policy = directives(response);
    expect(policy.get("connect-src")).toEqual([
      "'self'",
      "https://api.openbeacon.net",
      "https://cdn.openbeacon.net",
      "https://account.r2.example.com",
    ]);
    expect(policy.get("script-src")).toEqual(["'self'"]);
    expect(policy.get("font-src")).toEqual(["'self'"]);
    expect(policy.get("frame-ancestors")).toEqual(["'none'"]);
    expect(policy.get("worker-src")).toEqual(["'self'"]);
    expect(policy.get("frame-src")).toEqual(["'none'"]);
    expect(policy.get("base-uri")).toEqual(["'none'"]);
    expect(response.headers.get("Content-Security-Policy")).not.toContain("unsafe");

    expect(directives(await get(selfHosted, "/")).get("connect-src")).toEqual([
      "'self'",
      "https://beacon.example.com",
      "https://api.openbeacon.net",
    ]);
  });

  test("sends the security headers on every answer", async () => {
    for (const [path, method] of [
      ["/", "GET"],
      ["/config.json", "GET"],
      ["/assets/index-abc123.js", "HEAD"],
      ["/missing", "GET"],
      ["/", "POST"],
    ] as const) {
      const response = await get(hosted, path, method);
      expect(response.headers.get("Content-Security-Policy")).toContain("connect-src");
      expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(response.headers.get("X-Frame-Options")).toBe("DENY");
      expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
    }
  });

  test("asks browsers to keep using HTTPS only on the hosted service", async () => {
    for (const path of ["/", "/config.json", "/missing"]) {
      expect((await get(hosted, path)).headers.get("Strict-Transport-Security")).toBe(
        "max-age=31536000",
      );
      expect((await get(selfHosted, path)).headers.has("Strict-Transport-Security")).toBe(false);
    }
  });

  test("caches hashed assets for good and checks the page every time", async () => {
    const page = await get(hosted, "/");
    expect(await page.text()).toContain("<title>viewer</title>");
    expect(page.headers.get("Cache-Control")).toBe("no-cache");

    const script = await get(hosted, "/assets/index-abc123.js");
    expect(script.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
  });

  test("serves map files whose names have spaces", async () => {
    const response = await get(hosted, "/map/fonts/Noto%20Sans%20Regular/0-255.pbf");
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("glyphs");
  });

  test("serves only files from the build", async () => {
    for (const path of [
      "/missing.js",
      "/%2e%2e/%2e%2e/etc/passwd",
      "/..%2fpackage.json",
      "/assets/..%2f..%2fserve.ts",
      "/%E0%A4%A",
      "/map/",
    ]) {
      expect((await get(hosted, path)).status).toBe(404);
    }
  });

  test("answers a request with a broken Host header with a plain 400", async () => {
    const handler = await handlerFor(hosted);
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", development: false, ...handler });
    const reply = await new Promise<string>((resolve, reject) => {
      const socket = connect(server.port ?? 0, "127.0.0.1", () => {
        socket.write(
          "GET / HTTP/1.1\r\nHost: beacon.example.com:99999\r\nConnection: close\r\n\r\n",
        );
      });
      let data = "";
      socket.on("data", (chunk) => {
        data += chunk.toString();
      });
      socket.on("end", () => resolve(data));
      socket.on("error", reject);
    });
    await server.stop(true);
    expect(reply).toStartWith("HTTP/1.1 400");
    expect(reply).toMatch(/^content-security-policy: .*frame-ancestors 'none'/im);
    expect(reply).toMatch(/^x-content-type-options: nosniff/im);
  });

  test("answers an unexpected failure with a plain 500 and the security headers", async () => {
    const response = await (await handlerFor(hosted)).error();
    expect(response.status).toBe(500);
    expect(await response.text()).toBe("Something went wrong");
    expect(response.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
  });

  test("refuses anything but reads", async () => {
    const response = await get(hosted, "/config.json", "POST");
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("GET, HEAD");
  });
});
