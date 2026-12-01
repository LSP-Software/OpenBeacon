import { afterEach, beforeEach, describe, expect, jest, mock, test } from "bun:test";
import { fetchLatestBuildId, readBuildId, reloadAdvice, watchForNewBuild } from "./newBuild.ts";

const pageEvents = new EventTarget();
let visibility: DocumentVisibilityState = "visible";
Object.assign(globalThis, {
  document: {
    get visibilityState() {
      return visibility;
    },
    addEventListener: pageEvents.addEventListener.bind(pageEvents),
    removeEventListener: pageEvents.removeEventListener.bind(pageEvents),
  },
});

const setVisibility = (next: DocumentVisibilityState) => {
  visibility = next;
  pageEvents.dispatchEvent(new Event("visibilitychange"));
};

const advance = async (ms: number) => {
  for (let elapsed = 0; elapsed < ms; elapsed += 60_000) {
    await new Promise((resolve) => setImmediate(resolve));
    jest.advanceTimersByTime(60_000);
  }
  await new Promise((resolve) => setImmediate(resolve));
};

const tenMinutes = 10 * 60_000;
const page = (id: string) =>
  `<!doctype html><html><head><meta charset="UTF-8" />\n    <meta name="openbeacon-build" content="${id}" /></head></html>`;

let checks = 0;
let latest: () => Promise<string | null> = async () => "aaaa";
let newBuilds = 0;
let stop = () => {};

const start = (running: string | null = "aaaa") => {
  stop = watchForNewBuild({
    checkEveryMs: tenMinutes,
    latestBuildId: () => {
      checks += 1;
      return latest();
    },
    onNewBuild: () => {
      newBuilds += 1;
    },
    running,
  });
};

const realFetch = globalThis.fetch;

beforeEach(() => {
  jest.useFakeTimers();
  visibility = "visible";
  checks = 0;
  newBuilds = 0;
  latest = async () => "aaaa";
});

afterEach(() => {
  stop();
  jest.useRealTimers();
  globalThis.fetch = realFetch;
});

describe("reading the build id", () => {
  test("reads the id from the page", () => {
    expect(readBuildId(page("0123abcd"))).toBe("0123abcd");
    expect(readBuildId("<html></html>")).toBeNull();
  });

  test("fetches this web viewer's own page without the cache", async () => {
    const requests: { url: string; cache: RequestCache | undefined }[] = [];
    globalThis.fetch = mock(async (url: string, init?: RequestInit) => {
      requests.push({ url, cache: init?.cache });
      return new Response(page("bbbb"));
    }) as unknown as typeof fetch;
    expect(await fetchLatestBuildId()).toBe("bbbb");
    expect(requests).toEqual([{ url: "./index.html", cache: "no-store" }]);
  });

  test("gives no id when the page can't be fetched", async () => {
    globalThis.fetch = mock(async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    expect(await fetchLatestBuildId()).toBeNull();
    globalThis.fetch = mock(
      async () => new Response("Not found", { status: 404 }),
    ) as unknown as typeof fetch;
    expect(await fetchLatestBuildId()).toBeNull();
  });
});

describe("watching for a new build", () => {
  test("says nothing while the build is the same", async () => {
    start();
    await advance(3 * tenMinutes);
    expect(checks).toBe(3);
    expect(newBuilds).toBe(0);
  });

  test("says once when the build changes, then stops checking", async () => {
    start();
    await advance(tenMinutes);
    expect(newBuilds).toBe(0);
    latest = async () => "bbbb";
    await advance(tenMinutes);
    expect(newBuilds).toBe(1);
    await advance(3 * tenMinutes);
    expect(checks).toBe(2);
    expect(newBuilds).toBe(1);
  });

  test("stays quiet when a check fails", async () => {
    latest = async () => null;
    start();
    await advance(tenMinutes);
    latest = async () => {
      throw new TypeError("Failed to fetch");
    };
    await advance(tenMinutes);
    expect(checks).toBe(2);
    expect(newBuilds).toBe(0);
  });

  test("doesn't check while the tab is hidden", async () => {
    latest = async () => "bbbb";
    start();
    setVisibility("hidden");
    await advance(3 * tenMinutes);
    expect(checks).toBe(0);
    expect(newBuilds).toBe(0);
  });

  test("checks on coming back after ten minutes or more, not sooner", async () => {
    start();
    await advance(tenMinutes);
    expect(checks).toBe(1);
    setVisibility("hidden");
    await advance(5 * 60_000);
    setVisibility("visible");
    await advance(0);
    expect(checks).toBe(1);
    setVisibility("hidden");
    await advance(tenMinutes);
    latest = async () => "bbbb";
    setVisibility("visible");
    await advance(0);
    expect(checks).toBe(2);
    expect(newBuilds).toBe(1);
  });

  test("does nothing in a build without an id", async () => {
    latest = async () => "bbbb";
    start(null);
    await advance(3 * tenMinutes);
    expect(checks).toBe(0);
  });
});

describe("after the server asks for a newer web viewer", () => {
  test("offers a reload only once a new build is there", () => {
    expect(reloadAdvice({ running: "aaaa", latest: "bbbb" })).toBe("reload");
    expect(reloadAdvice({ running: "aaaa", latest: "aaaa" })).toBe("wait");
    expect(reloadAdvice({ running: "aaaa", latest: null })).toBe("wait");
  });

  test("offers a reload when this build has no id to compare", () => {
    expect(reloadAdvice({ running: null, latest: null })).toBe("reload");
  });
});
