import { afterEach, describe, expect, mock, test } from "bun:test";
import {
  checkServerCompatibility,
  readApiCompatibilityResponse,
} from "@openbeacon/client-core/apiCompatibility.ts";
import {
  apiCompatibilityLevel,
  apiCompatibilityLevelHeader,
  minClientApiCompatibilityLevelHeader,
  minServerApiCompatibilityLevel,
} from "@openbeacon/shared";
import { viewerCompatibility } from "./compatibility.ts";

const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

const serveHealth = (body: unknown) => {
  globalThis.fetch = mock(async () => Response.json(body)) as unknown as typeof fetch;
};

const fromResponse = async (response: Response) =>
  viewerCompatibility((await readApiCompatibilityResponse(response)).verdict);

const withLevels = (level: number, minClient: number) =>
  new Response("{}", {
    headers: {
      [apiCompatibilityLevelHeader]: String(level),
      [minClientApiCompatibilityLevelHeader]: String(minClient),
    },
  });

describe("compatibility states", () => {
  test("a matching server is fine", async () => {
    serveHealth({
      version: "0.41.0",
      apiCompatibilityLevel,
      minClientApiCompatibilityLevel: apiCompatibilityLevel,
    });
    expect(viewerCompatibility((await checkServerCompatibility("https://api.test")).verdict)).toBe(
      "ok",
    );
    expect(await fromResponse(withLevels(apiCompatibilityLevel, apiCompatibilityLevel))).toBe("ok");
  });

  test("an older server needs updating", async () => {
    serveHealth({
      version: "0.30.0",
      apiCompatibilityLevel: minServerApiCompatibilityLevel - 1,
      minClientApiCompatibilityLevel: 1,
    });
    expect(viewerCompatibility((await checkServerCompatibility("https://api.test")).verdict)).toBe(
      "serverNeedsUpdating",
    );
    expect(await fromResponse(withLevels(minServerApiCompatibilityLevel - 1, 1))).toBe(
      "serverNeedsUpdating",
    );
    expect(
      await fromResponse(
        Response.json(
          { code: "UNKNOWN_PROCEDURE", apiCompatibilityLevel: apiCompatibilityLevel - 1 },
          { status: 404 },
        ),
      ),
    ).toBe("serverNeedsUpdating");
  });

  test("a server that moved past this web viewer asks for a reload", async () => {
    serveHealth({
      version: "9.0.0",
      apiCompatibilityLevel: apiCompatibilityLevel + 1,
      minClientApiCompatibilityLevel: apiCompatibilityLevel + 1,
    });
    expect(viewerCompatibility((await checkServerCompatibility("https://api.test")).verdict)).toBe(
      "reloadPage",
    );
    expect(
      await fromResponse(
        Response.json(
          { code: "CLIENT_TOO_OLD", minClientApiCompatibilityLevel: apiCompatibilityLevel + 1 },
          { status: 426 },
        ),
      ),
    ).toBe("reloadPage");
    expect(
      await fromResponse(
        Response.json(
          { code: "UNKNOWN_PROCEDURE", apiCompatibilityLevel: apiCompatibilityLevel },
          { status: 404 },
        ),
      ),
    ).toBe("reloadPage");
  });

  test("a response without levels changes nothing", async () => {
    expect(await fromResponse(new Response("{}"))).toBeNull();
    globalThis.fetch = mock(async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    expect(viewerCompatibility((await checkServerCompatibility("https://api.test")).verdict)).toBe(
      null,
    );
  });
});
