import { describe, expect, spyOn, test } from "bun:test";
import { createServer } from "node:net";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
} from "@aws-sdk/client-s3";
import {
  getMirroredPackKey,
  MAX_SPEED_LIMIT_PACK_REGIONS,
  MAX_SPEED_LIMIT_PACKS_TOTAL_BYTES,
  type MirroredSpeedLimitPacks,
  SPEED_LIMIT_PACKS_MANIFEST_KEY,
  type SpeedLimitPackManifest,
} from "@openbeacon/map-tiles";
import { mirrorSpeedLimitPacks, scheduleSpeedLimitMirror } from "./speedLimits.ts";
import { createStorageClients } from "./storage.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const manifestUrl = "https://speed-limits.example.org/manifest.json";

const sha256 = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex");

const createBucket = () => {
  const objects = new Map<string, { body: string; modifiedAt?: number; sha256?: string }>();
  const log: string[] = [];
  let failPutsAfter = Infinity;
  let clock = 0;

  const notFound = (name: string) => Object.assign(new Error(name), { name });

  const send = async (command: unknown) => {
    if (command instanceof HeadObjectCommand) {
      const object = objects.get(command.input.Key ?? "");
      if (!object) throw notFound("NotFound");
      return {
        ContentLength: Buffer.byteLength(object.body),
        Metadata: object.sha256 ? { sha256: object.sha256 } : {},
      };
    }
    if (command instanceof GetObjectCommand) {
      const object = objects.get(command.input.Key ?? "");
      if (!object) throw notFound("NoSuchKey");
      return {
        Body: { transformToString: async () => object.body },
        ETag: `"${sha256(object.body)}"`,
      };
    }
    if (command instanceof PutObjectCommand) {
      if (failPutsAfter-- <= 0) {
        throw new Error("connection reset");
      }
      const body = command.input.Body;
      let text = "";
      if (typeof body === "string") {
        text = body;
      } else {
        for await (const chunk of body as AsyncIterable<Uint8Array>) {
          text += Buffer.from(chunk).toString();
        }
      }
      objects.set(command.input.Key ?? "", {
        body: text,
        modifiedAt: clock,
        sha256: command.input.Metadata?.["sha256"],
      });
      log.push(`put ${command.input.Key}`);
      return { ETag: `"${sha256(text)}"` };
    }
    if (command instanceof ListObjectsV2Command) {
      const keys = [...objects.keys()].filter((key) => key.startsWith(command.input.Prefix ?? ""));
      const start = Number(command.input.ContinuationToken ?? 0);
      const page = keys.slice(start, start + 2);
      return {
        Contents: page.map((key) => ({
          Key: key,
          LastModified: new Date(objects.get(key)?.modifiedAt ?? 0),
        })),
        IsTruncated: start + 2 < keys.length,
        NextContinuationToken: String(start + 2),
      };
    }
    if (command instanceof DeleteObjectCommand) {
      objects.delete(command.input.Key ?? "");
      log.push(`delete ${command.input.Key}`);
      return {};
    }
    throw new Error("Unexpected command");
  };

  return {
    client: { send } as unknown as S3Client,
    failPutsAfter: (count: number) => {
      failPutsAfter = count;
    },
    log,
    objects,
    setClock: (now: number) => {
      clock = now;
    },
    stored: () => {
      const manifest = objects.get(SPEED_LIMIT_PACKS_MANIFEST_KEY);
      return manifest ? (JSON.parse(manifest.body) as MirroredSpeedLimitPacks) : null;
    },
  };
};

const createCdn = (build: string, files: Record<string, string>) => {
  const fileEntry = (path: string) => ({
    path,
    size: Buffer.byteLength(files[path] ?? ""),
    sha256: sha256(files[path] ?? ""),
  });
  const regionIds = Object.keys(files).filter((path) => path.endsWith(".obsl"));
  const manifest: SpeedLimitPackManifest = {
    format: 1,
    build,
    publishedAt: "2026-12-02T03:00:00.000Z",
    license: "ODbL-1.0",
    licenseUrl: "https://opendatacommons.org/licenses/odbl/1-0/",
    attribution: "© OpenStreetMap contributors",
    boundaries: fileEntry("boundaries.json"),
    regions: regionIds.map((path) => ({
      ...fileEntry(path),
      id: path.replace(/^packs\//, "").replace(/-[0-9a-f]+\.obsl$/, ""),
      name: path,
      countryCode: "GB",
      bounds: [-8, 49, 2, 61] as [number, number, number, number],
    })),
  };
  const requested: string[] = [];
  const fetchFile = async (url: string) => {
    requested.push(url);
    if (url === manifestUrl) {
      return Response.json(manifest);
    }
    const path = url.replace("https://speed-limits.example.org/", "");
    const body = files[path];
    return body === undefined ? new Response("missing", { status: 404 }) : new Response(body);
  };
  return { fetchFile, manifest, requested };
};

const january = createCdn("20270101", {
  "boundaries.json": '{"regions":"january"}',
  "packs/united-kingdom-aaaa.obsl": "uk january",
  "packs/ireland-bbbb.obsl": "ireland january",
});

const february = createCdn("20270201", {
  "boundaries.json": '{"regions":"february"}',
  "packs/united-kingdom-cccc.obsl": "uk february",
  "packs/ireland-bbbb.obsl": "ireland january",
});

const mirror = (
  bucket: ReturnType<typeof createBucket>,
  cdn: ReturnType<typeof createCdn>,
  now: number,
) => {
  bucket.setClock(now);
  return mirrorSpeedLimitPacks({
    bucket: "maps",
    client: bucket.client,
    fetchFile: cdn.fetchFile,
    manifestUrl,
    now: () => now,
    uploadClient: bucket.client,
  });
};

describe("mirrorSpeedLimitPacks", () => {
  test("mirrors every region and the boundaries, then writes the manifest last", async () => {
    const bucket = createBucket();

    await mirror(bucket, january, Date.parse("2027-01-02T00:00:00Z"));

    const ukKey = getMirroredPackKey({ id: "united-kingdom", sha256: sha256("uk january") });
    const irelandKey = getMirroredPackKey({ id: "ireland", sha256: sha256("ireland january") });
    expect(bucket.objects.get(ukKey)?.body).toBe("uk january");
    expect(bucket.objects.get(irelandKey)?.body).toBe("ireland january");
    expect(bucket.log.at(-1)).toBe(`put ${SPEED_LIMIT_PACKS_MANIFEST_KEY}`);
    expect(bucket.log).toHaveLength(4);

    const stored = bucket.stored();
    expect(stored?.build).toBe("20270101");
    expect(stored?.attribution).toBe("© OpenStreetMap contributors");
    expect(stored?.regions.map(({ id, key }) => [id, key])).toEqual([
      ["united-kingdom", ukKey],
      ["ireland", irelandKey],
    ]);
    expect(bucket.objects.get(stored?.boundaries.key ?? "")?.body).toBe('{"regions":"january"}');
  });

  test("does nothing more when the public manifest hasn't changed", async () => {
    const bucket = createBucket();
    await mirror(bucket, january, Date.parse("2027-01-02T00:00:00Z"));
    const before = bucket.log.length;

    const result = await mirror(bucket, january, Date.parse("2027-01-03T00:00:00Z"));

    expect(result.changed).toBe(false);
    expect(bucket.log).toHaveLength(before);
  });

  test("keeps the previous files until the new manifest is live, then for a day", async () => {
    const bucket = createBucket();
    await mirror(bucket, january, Date.parse("2027-01-02T00:00:00Z"));
    const oldUkKey = getMirroredPackKey({ id: "united-kingdom", sha256: sha256("uk january") });
    const oldBoundariesKey = bucket.stored()?.boundaries.key ?? "";
    bucket.log.length = 0;

    const switchedAt = Date.parse("2027-02-02T00:00:00Z");
    await mirror(bucket, february, switchedAt);

    expect(bucket.log.some((entry) => entry.startsWith("delete"))).toBe(false);
    expect(bucket.objects.has(oldUkKey)).toBe(true);
    expect(bucket.stored()?.build).toBe("20270201");
    expect(
      bucket
        .stored()
        ?.retired.map(({ key }) => key)
        .sort(),
    ).toEqual([oldBoundariesKey, oldUkKey].sort());
    expect(bucket.log.filter((entry) => entry.includes("ireland"))).toEqual([]);

    await mirror(bucket, february, switchedAt + DAY_MS - 1);
    expect(bucket.objects.has(oldUkKey)).toBe(true);

    await mirror(bucket, february, switchedAt + DAY_MS);
    expect(bucket.objects.has(oldUkKey)).toBe(false);
    expect(bucket.objects.has(oldBoundariesKey)).toBe(false);
    expect(bucket.stored()?.retired).toEqual([]);
    expect(
      bucket.objects.has(getMirroredPackKey({ id: "ireland", sha256: sha256("ireland january") })),
    ).toBe(true);
  });

  test("a mirror that stops part-way leaves the old manifest live and resumes without re-uploading", async () => {
    const bucket = createBucket();
    await mirror(bucket, january, Date.parse("2027-01-02T00:00:00Z"));
    bucket.failPutsAfter(1);

    await expect(mirror(bucket, february, Date.parse("2027-02-02T00:00:00Z"))).rejects.toThrow(
      "connection reset",
    );
    expect(bucket.stored()?.build).toBe("20270101");

    bucket.failPutsAfter(Infinity);
    bucket.log.length = 0;
    await mirror(bucket, february, Date.parse("2027-02-02T01:00:00Z"));

    expect(bucket.stored()?.build).toBe("20270201");
    expect(bucket.log.filter((entry) => entry.startsWith("put"))).toHaveLength(2);
  });

  test("replaces a stored file whose hash doesn't match", async () => {
    const bucket = createBucket();
    const ukKey = getMirroredPackKey({ id: "united-kingdom", sha256: sha256("uk january") });
    bucket.objects.set(ukKey, { body: "uk januarx", sha256: sha256("uk januarx") });

    await mirror(bucket, january, Date.parse("2027-01-02T00:00:00Z"));

    expect(bucket.objects.get(ukKey)?.body).toBe("uk january");
  });

  test("never makes a file live when its download doesn't match the manifest", async () => {
    const bucket = createBucket();
    const tampered = createCdn("20270101", {
      "boundaries.json": '{"regions":"january"}',
      "packs/united-kingdom-aaaa.obsl": "uk january",
    });
    const fetchFile = async (url: string) =>
      url.endsWith(".obsl") ? new Response("uk januarx") : tampered.fetchFile(url);

    await expect(
      mirrorSpeedLimitPacks({
        bucket: "maps",
        client: bucket.client,
        fetchFile,
        manifestUrl,
        now: () => Date.parse("2027-01-02T00:00:00Z"),
        uploadClient: bucket.client,
      }),
    ).rejects.toThrow("doesn't match");

    expect(bucket.stored()).toBeNull();
    expect(
      bucket.objects.has(
        getMirroredPackKey({ id: "united-kingdom", sha256: sha256("uk january") }),
      ),
    ).toBe(false);
  });

  test("rejects a public manifest that fails validation", async () => {
    const bucket = createBucket();

    await expect(
      mirrorSpeedLimitPacks({
        bucket: "maps",
        client: bucket.client,
        fetchFile: async () => Response.json({ format: 1, regions: [] }),
        manifestUrl,
        now: () => 0,
        uploadClient: bucket.client,
      }),
    ).rejects.toThrow();
    expect(bucket.log).toEqual([]);
  });
  test("stops a download that runs past the size the manifest gives", async () => {
    const bucket = createBucket();
    const fetchFile = async (url: string) =>
      url.endsWith(".obsl") ? new Response("uk january and much more") : january.fetchFile(url);

    await expect(
      mirrorSpeedLimitPacks({
        bucket: "maps",
        client: bucket.client,
        fetchFile,
        manifestUrl,
        now: () => Date.parse("2027-01-02T00:00:00Z"),
        uploadClient: bucket.client,
      }),
    ).rejects.toThrow("larger than the speed limit pack manifest says");
    expect(bucket.stored()).toBeNull();
  });

  test("refuses to follow a redirect for the public manifest", async () => {
    const bucket = createBucket();
    const redirects: (RequestRedirect | undefined)[] = [];

    await mirrorSpeedLimitPacks({
      bucket: "maps",
      client: bucket.client,
      fetchFile: async (url, init) => {
        if (url === manifestUrl) redirects.push(init?.redirect);
        return january.fetchFile(url);
      },
      manifestUrl,
      now: () => Date.parse("2027-01-02T00:00:00Z"),
      uploadClient: bucket.client,
    });

    expect(redirects).toEqual(["error"]);
  });

  test("deletes pack files no manifest lists once they are a day old", async () => {
    const bucket = createBucket();
    const startedAt = Date.parse("2027-01-02T00:00:00Z");
    const stale = "speed-limits/france-1111111111111111.obsl";
    const fresh = "speed-limits/spain-2222222222222222.obsl";
    bucket.objects.set(stale, { body: "france", modifiedAt: startedAt - DAY_MS });
    bucket.objects.set(fresh, { body: "spain", modifiedAt: startedAt - DAY_MS + 1 });
    bucket.objects.set("planet-a.pmtiles", { body: "tiles", modifiedAt: 0 });

    const result = await mirror(bucket, january, startedAt);

    expect(bucket.objects.has(stale)).toBe(false);
    expect(bucket.objects.has(fresh)).toBe(true);
    expect(bucket.objects.has("planet-a.pmtiles")).toBe(true);
    expect(result.deleted).toBe(1);

    await mirror(bucket, january, startedAt + 1);
    expect(bucket.objects.has(fresh)).toBe(false);
    expect(bucket.stored()?.regions).toHaveLength(2);
    expect(bucket.objects.has(bucket.stored()?.boundaries.key ?? "")).toBe(true);
  });

  test("rejects a public manifest larger than a mirror will store", async () => {
    const bucket = createBucket();
    const region = january.manifest.regions[0];
    if (!region) throw new Error("missing region");
    const tooMany = {
      ...january.manifest,
      regions: Array.from({ length: MAX_SPEED_LIMIT_PACK_REGIONS + 1 }, (_, index) => ({
        ...region,
        id: `region-${index}`,
      })),
    };
    const tooBig = {
      ...january.manifest,
      regions: Array.from({ length: 21 }, (_, index) => ({
        ...region,
        id: `region-${index}`,
        size: MAX_SPEED_LIMIT_PACKS_TOTAL_BYTES / 20,
      })),
    };

    for (const manifest of [tooMany, tooBig]) {
      await expect(
        mirrorSpeedLimitPacks({
          bucket: "maps",
          client: bucket.client,
          fetchFile: async () => Response.json(manifest),
          manifestUrl,
          now: () => 0,
          uploadClient: bucket.client,
        }),
      ).rejects.toThrow();
    }
    expect(bucket.log).toEqual([]);
  });
});

describe("a copy that breaks part-way", () => {
  const packSize = 4 * 1024 * 1024;
  const pack = Buffer.alloc(packSize, 7);

  const startServers = async (breakDownload: "drop" | "reset" | "stall") => {
    let healthy = false;
    let packRequests = 0;
    const source = createServer((socket) => {
      socket.on("error", () => {});
      socket.once("data", () => {
        packRequests += 1;
        socket.write(`HTTP/1.1 200 OK\r\nContent-Length: ${packSize}\r\n\r\n`);
        if (healthy) {
          socket.end(pack);
          return;
        }
        socket.write(pack.subarray(0, packSize / 4));
        if (breakDownload === "stall") return;
        setTimeout(() => {
          if (breakDownload === "reset") socket.resetAndDestroy();
          else socket.destroy();
        }, 50);
      });
    });
    await new Promise<void>((resolve) => source.listen(0, "127.0.0.1", resolve));
    const address = source.address();
    if (!address || typeof address === "string") throw new Error("missing source port");

    const uploaded = new Map<string, number>();
    const storage = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      idleTimeout: 255,
      fetch: async (request) => {
        const { pathname, searchParams } = new URL(request.url);
        if (request.method === "PUT") {
          uploaded.set(pathname.replace("/maps/", ""), (await request.arrayBuffer()).byteLength);
          return new Response("", { headers: { etag: '"x"' } });
        }
        if (searchParams.has("list-type")) {
          return new Response(
            "<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>",
          );
        }
        return new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 });
      },
    });
    const { client, partClient } = createStorageClients({
      MAP_S3_ACCESS_KEY: "secret",
      MAP_S3_ACCESS_KEY_ID: "key",
      MAP_S3_ENDPOINT: `http://127.0.0.1:${storage.port}`,
      MAP_S3_FORCE_PATH_STYLE: true,
      MAP_S3_REGION: "us-east-1",
    });
    const hash = new Bun.CryptoHasher("sha256").update(pack).digest("hex");
    const manifest = {
      ...january.manifest,
      boundaries: { path: "boundaries.json", sha256: hash, size: packSize },
      regions: january.manifest.regions
        .slice(0, 1)
        .map((region) => ({ ...region, sha256: hash, size: packSize })),
    };
    return {
      mirror: () =>
        mirrorSpeedLimitPacks({
          bucket: "maps",
          client,
          fetchFile: async (url, init) =>
            url === manifestUrl
              ? Response.json(manifest)
              : fetch(`http://127.0.0.1:${address.port}/`, init),
          manifestUrl,
          stallTimeoutMs: 500,
          uploadClient: partClient,
        }),
      packRequests: () => packRequests,
      recover: () => {
        healthy = true;
      },
      stop: async () => {
        client.destroy();
        partClient.destroy();
        source.close();
        await storage.stop(true);
      },
      uploaded,
    };
  };

  for (const breakDownload of ["drop", "reset", "stall"] as const) {
    test(`${breakDownload}: fails, then the next scheduled run finishes the mirror`, async () => {
      const servers = await startServers(breakDownload);
      const errors = spyOn(console, "error").mockImplementation(() => {});
      const logs = spyOn(console, "log").mockImplementation(() => {});
      const stop = scheduleSpeedLimitMirror({ intervalMs: 20, mirror: servers.mirror });

      const waitFor = async (done: () => boolean) => {
        const deadline = Date.now() + 8_000;
        while (!done() && Date.now() < deadline) await Bun.sleep(10);
        return done();
      };
      const failed = await waitFor(() => errors.mock.calls.length > 0);
      servers.recover();
      const finished = await waitFor(() => logs.mock.calls.length > 0);
      stop();
      const messages = errors.mock.calls.flat().map(String);
      errors.mockRestore();
      logs.mockRestore();
      await servers.stop();

      expect(failed).toBe(true);
      if (breakDownload === "stall") expect(messages[0]).toContain("stalled");
      expect(finished).toBe(true);
      expect(servers.packRequests()).toBeGreaterThan(2);
      expect(servers.uploaded.get(SPEED_LIMIT_PACKS_MANIFEST_KEY)).toBeGreaterThan(0);
    }, 20_000);
  }
});
