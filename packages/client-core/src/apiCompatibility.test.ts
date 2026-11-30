import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import type { Announcement } from "@openbeacon/schemas";
import {
  apiCompatibilityLevel,
  apiCompatibilityLevelHeader,
  minClientApiCompatibilityLevelHeader,
  minServerApiCompatibilityLevel,
} from "@openbeacon/shared";
import {
  checkServerCompatibility,
  decideApiCompatibility,
  decideUnknownProcedure,
  healthAnnouncementsSchema,
  readApiCompatibilityResponse,
} from "./apiCompatibility.ts";

const realFetch = globalThis.fetch;
let requests: { url: string; headers: Headers }[] = [];
let respond: (url: string) => Response | Promise<Response> = () => new Response("{}");

const levelHeaders = (level: number, minClient: number) => ({
  [apiCompatibilityLevelHeader]: String(level),
  [minClientApiCompatibilityLevelHeader]: String(minClient),
});

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

const health = (level: number, minClient: number, version = "9.9.9") =>
  json({
    status: "ok",
    version,
    serverName: "Family server",
    apiCompatibilityLevel: level,
    minClientApiCompatibilityLevel: minClient,
  });

beforeEach(() => {
  requests = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    requests.push({ url, headers: new Headers(init?.headers) });
    return respond(url);
  }) as typeof fetch;
  respond = () => health(apiCompatibilityLevel, apiCompatibilityLevel);
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("decideApiCompatibility", () => {
  const app = { apiCompatibilityLevel: 5, minServerApiCompatibilityLevel: 3 };

  test.each([
    [{ apiCompatibilityLevel: 5, minClientApiCompatibilityLevel: 5 }, "ok"],
    [{ apiCompatibilityLevel: 3, minClientApiCompatibilityLevel: 1 }, "ok"],
    [{ apiCompatibilityLevel: 9, minClientApiCompatibilityLevel: 5 }, "ok"],
    [{ apiCompatibilityLevel: 9, minClientApiCompatibilityLevel: 6 }, "appTooOld"],
    [{ apiCompatibilityLevel: 2, minClientApiCompatibilityLevel: 1 }, "serverTooOld"],
  ] as const)("server %o gives %s", (server, verdict) => {
    expect(decideApiCompatibility({ app, server })).toBe(verdict);
  });

  test("an app and server that each keep min ≤ level can never both be too old", () => {
    const levels = [0, 1, 2, 3, 4, 5];
    for (const appLevel of levels) {
      for (const minServer of levels.filter((level) => level <= appLevel)) {
        for (const serverLevel of levels) {
          for (const minClient of levels.filter((level) => level <= serverLevel)) {
            const appTooOld = appLevel < minClient;
            const serverTooOld = serverLevel < minServer;
            expect(appTooOld && serverTooOld).toBe(false);
            expect(
              decideApiCompatibility({
                app: { apiCompatibilityLevel: appLevel, minServerApiCompatibilityLevel: minServer },
                server: {
                  apiCompatibilityLevel: serverLevel,
                  minClientApiCompatibilityLevel: minClient,
                },
              }),
            ).toBe(appTooOld ? "appTooOld" : serverTooOld ? "serverTooOld" : "ok");
          }
        }
      }
    }
  });
});

describe("decideUnknownProcedure", () => {
  test("blames whichever side has the lower level", () => {
    expect(decideUnknownProcedure({ appLevel: 4, serverLevel: 3 })).toBe("serverTooOld");
    expect(decideUnknownProcedure({ appLevel: 3, serverLevel: 4 })).toBe("appTooOld");
  });

  test("reports a missed level change when both sides claim the same level", () => {
    expect(decideUnknownProcedure({ appLevel: 4, serverLevel: 4 })).toBe("outOfSync");
  });
});

describe("readApiCompatibilityResponse", () => {
  test("reads the frozen 426 body as the app being too old", async () => {
    const response = json(
      { code: "CLIENT_TOO_OLD", minClientApiCompatibilityLevel: apiCompatibilityLevel + 1 },
      426,
    );
    expect((await readApiCompatibilityResponse(response)).verdict).toBe("appTooOld");
    expect(await response.json()).toEqual({
      code: "CLIENT_TOO_OLD",
      minClientApiCompatibilityLevel: apiCompatibilityLevel + 1,
    });
  });

  test("treats a 426 for an app that meets the minimum as out of sync", async () => {
    const response = json(
      { code: "CLIENT_TOO_OLD", minClientApiCompatibilityLevel: apiCompatibilityLevel },
      426,
    );
    expect((await readApiCompatibilityResponse(response)).verdict).toBe("outOfSync");
  });

  test("ignores a 426 that didn't come from an OpenBeacon server", async () => {
    expect(
      (await readApiCompatibilityResponse(new Response("Upgrade", { status: 426 }))).verdict,
    ).toBe(null);
  });

  test("reads an unknown procedure from an older server as the server being too old", async () => {
    const response = json(
      { code: "UNKNOWN_PROCEDURE", apiCompatibilityLevel: apiCompatibilityLevel - 1 },
      404,
    );
    expect((await readApiCompatibilityResponse(response)).verdict).toBe("serverTooOld");
  });

  test("falls back to the level headers for any other 404", async () => {
    const response = json(
      { error: { json: { message: "Group not found" } } },
      404,
      levelHeaders(apiCompatibilityLevel, apiCompatibilityLevel),
    );
    expect((await readApiCompatibilityResponse(response)).verdict).toBe("ok");
  });

  test("reads the level headers on an ordinary response", async () => {
    expect(
      (
        await readApiCompatibilityResponse(
          json({}, 200, levelHeaders(minServerApiCompatibilityLevel - 1, 0)),
        )
      ).verdict,
    ).toBe("serverTooOld");
  });

  test.each([
    ["missing", {}],
    [
      "garbage",
      { [apiCompatibilityLevelHeader]: "new", [minClientApiCompatibilityLevelHeader]: "1" },
    ],
    ["half present", { [apiCompatibilityLevelHeader]: "1" }],
  ])("knows nothing when the level headers are %s", async (_, headers) => {
    expect((await readApiCompatibilityResponse(json({}, 200, headers))).verdict).toBe(null);
  });
});

describe("checkServerCompatibility", () => {
  test("reads the levels and version from /health", async () => {
    respond = () => health(apiCompatibilityLevel + 1, apiCompatibilityLevel + 1);
    expect(await checkServerCompatibility("https://family.example.test")).toEqual({
      verdict: "appTooOld",
      serverVersion: "9.9.9",
      message: null,
      announcements: [],
      viewerUrl: null,
    });
    expect(requests[0]?.url).toBe("https://family.example.test/health");
  });

  test.each([
    ["https://viewer.openbeacon.net", "https://viewer.openbeacon.net"],
    ["https://family.example.test/viewer", "https://family.example.test/viewer"],
    ["javascript:alert(1)", null],
    ["not a url", null],
    [42, null],
  ])("reads the web viewer address %p from /health", async (viewerUrl, expected) => {
    respond = () =>
      json({
        status: "ok",
        version: "9.9.9",
        apiCompatibilityLevel,
        minClientApiCompatibilityLevel: apiCompatibilityLevel,
        viewerUrl,
      });
    expect((await checkServerCompatibility("https://family.example.test")).viewerUrl).toBe(
      expected,
    );
  });

  test.each<
    [
      string,
      () => Response | Promise<Response>,
      Extract<Awaited<ReturnType<typeof checkServerCompatibility>>, { verdict: null }>["problem"],
    ]
  >([
    ["the network fails", () => Promise.reject(new Error("offline")), { kind: "unreachable" }],
    [
      "the server errors",
      () => new Response("Bad gateway", { status: 502 }),
      { kind: "httpStatus", status: 502 },
    ],
    ["the body isn't JSON", () => new Response("<html>"), { kind: "notOpenBeacon" }],
    [
      "the server isn't ready",
      () => json({ status: "starting", version: "0.4.4" }),
      { kind: "notOpenBeacon" },
    ],
    [
      "the levels are unreadable",
      () => json({ status: "ok", version: "1.0.0", apiCompatibilityLevel: "new" }),
      { kind: "notOpenBeacon" },
    ],
  ])("knows nothing when %s, and says why", async (_, response, problem) => {
    respond = response;
    expect(await checkServerCompatibility("https://family.example.test")).toEqual({
      verdict: null,
      serverVersion: null,
      announcements: null,
      problem,
    });
  });

  test("says the server took too long when it doesn't answer within 10 seconds", async () => {
    globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("Aborted")));
      })) as typeof fetch;
    jest.useFakeTimers();
    const checking = checkServerCompatibility("https://family.example.test");
    jest.advanceTimersByTime(10_000);
    const checked = await checking;
    jest.useRealTimers();

    expect(checked).toEqual({
      verdict: null,
      serverVersion: null,
      announcements: null,
      problem: { kind: "timeout" },
    });
  });

  test("treats a server that predates compatibility levels as level 0", async () => {
    respond = () => json({ status: "ok", version: "0.4.4", serverName: "Family server" });
    expect(await checkServerCompatibility("https://family.example.test")).toEqual({
      verdict: decideApiCompatibility({
        server: { apiCompatibilityLevel: 0, minClientApiCompatibilityLevel: 0 },
      }),
      serverVersion: "0.4.4",
      message: null,
      announcements: [],
      viewerUrl: null,
    });
  });
});

const announcement = (overrides: Partial<Announcement> = {}): Announcement => ({
  id: "one",
  message: "Planned maintenance",
  severity: "info",
  platform: null,
  minAppVersion: null,
  maxAppVersion: null,
  downtimeStartsAt: null,
  downtimeEndsAt: null,
  endsAt: "2026-11-21T10:00:00.000Z",
  ...overrides,
});

describe("healthAnnouncementsSchema", () => {
  test("keeps the announcements it understands and drops the rest", () => {
    expect(
      healthAnnouncementsSchema.parse([
        announcement(),
        { ...announcement({ id: "future" }), severity: "critical" },
        "nonsense",
      ]),
    ).toEqual([announcement()]);
    expect(healthAnnouncementsSchema.parse(undefined)).toEqual([]);
    expect(healthAnnouncementsSchema.parse({ not: "a list" })).toEqual([]);
  });

  test("keeps the first 20 valid announcements of a longer list", () => {
    const announcements = Array.from({ length: 25 }, (_, index) =>
      announcement({ id: `a${index}` }),
    );
    expect(healthAnnouncementsSchema.parse(["nonsense", ...announcements])).toEqual(
      announcements.slice(0, 20),
    );
  });
});
