import { afterEach, describe, expect, mock, test } from "bun:test";
import type { PMTiles } from "pmtiles";
import { createSignedPmtilesSources, pmtilesSourceKey, refreshDelayMs } from "./signedPmtiles.ts";

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

const signed = (signature: string) => ({
  archiveId: "london-20261117",
  url: `https://storage.example/map/london.pmtiles?X-Amz-Signature=${signature}`,
});

describe("signed PMTiles sources", () => {
  test("the map source key drops the signature and keeps the archive", () => {
    expect(pmtilesSourceKey(signed("one"))).toBe(
      "https://storage.example/map/london.pmtiles?archive=london-20261117",
    );
    expect(pmtilesSourceKey({ archiveId: null, url: signed("one").url })).toBe(
      "https://storage.example/map/london.pmtiles",
    );
  });

  test("a re-signed URL keeps the same source and reads with the new signature", async () => {
    const added: PMTiles[] = [];
    const apply = createSignedPmtilesSources({ add: (tiles) => added.push(tiles) });
    const requested: string[] = [];
    globalThis.fetch = mock(async (input: string | URL | Request) => {
      requested.push(String(input));
      return new Response(new Uint8Array(4), {
        status: 206,
        headers: { "Content-Length": "4", "Content-Range": "bytes 0-3/100" },
      });
    }) as unknown as typeof fetch;

    const firstKey = apply(signed("one"));
    const secondKey = apply(signed("two"));
    await added[0]?.source.getBytes(0, 4);

    expect(secondKey).toBe(firstKey);
    expect(added).toHaveLength(1);
    expect(added[0]?.source.getKey()).toBe(firstKey);
    expect(requested).toEqual([signed("two").url]);
  });

  test("map ranges are read without the session cookie", async () => {
    const added: PMTiles[] = [];
    const apply = createSignedPmtilesSources({ add: (tiles) => added.push(tiles) });
    const credentials: (RequestCredentials | undefined)[] = [];
    globalThis.fetch = mock(async (_input: string | URL | Request, init?: RequestInit) => {
      credentials.push(init?.credentials);
      return new Response(new Uint8Array(4), {
        status: 206,
        headers: { "Content-Length": "4", "Content-Range": "bytes 0-3/100" },
      });
    }) as unknown as typeof fetch;

    apply(signed("one"));
    await added[0]?.source.getBytes(0, 4);
    apply(signed("two"));
    await added[0]?.source.getBytes(0, 4);

    expect(credentials).toEqual(["omit", "omit"]);
  });

  test("a new archive gets a source of its own", () => {
    const added: PMTiles[] = [];
    const apply = createSignedPmtilesSources({ add: (tiles) => added.push(tiles) });
    apply(signed("one"));
    apply({ ...signed("one"), archiveId: "london-20261201" });
    expect(added).toHaveLength(2);
  });

  test("the URL is fetched again when the server says to refresh it", () => {
    const now = Date.parse("2026-12-01T10:00:00Z");
    expect(refreshDelayMs("2026-12-01T10:09:00Z", now)).toBe(9 * 60_000);
    expect(refreshDelayMs("2026-12-01T09:59:00Z", now)).toBe(0);
    expect(refreshDelayMs("not a date", now)).toBe(0);
  });
});
