import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import type { ViewerKeys } from "./keyStore.ts";
import { CODE_LIFETIME_MS, type LinkRequest, newLinkRequest } from "./linkFlow.ts";
import { pollForLink } from "./linkPolling.ts";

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
  for (let elapsed = 0; elapsed < ms; elapsed += 250) {
    await new Promise((resolve) => setImmediate(resolve));
    jest.advanceTimersByTime(250);
  }
  await new Promise((resolve) => setImmediate(resolve));
};

const keysFor = (code: LinkRequest): ViewerKeys => ({
  deviceId: `device-for-${code.linkId}`,
  devicePrivateKey: "c2VjcmV0",
  devicePublicKey: "cHVibGlj",
  expiresAt: "2026-12-31T12:00:00.000Z",
  historyKeys: [],
  linkId: code.linkId,
  linkedAt: "2026-12-01T12:00:00.000Z",
  phoneName: null,
  server: "https://api.example.test",
  sharedComputer: false,
  userId: "user-1",
});

let polls: { linkId: string; at: number }[] = [];
let shown: LinkRequest[] = [];
let linked: ViewerKeys[] = [];
let failed: LinkRequest[] = [];
let answer: (code: LinkRequest) => Promise<ViewerKeys | null> = async () => null;

const start = () => {
  const first = newLinkRequest("https://api.example.test");
  shown.push(first);
  return {
    first,
    stop: pollForLink({
      collect: (code) => {
        polls.push({ linkId: code.linkId, at: Date.now() });
        return answer(code);
      },
      first,
      newCode: () => newLinkRequest("https://api.example.test"),
      onCode: (code) => shown.push(code),
      onFailed: async (code) => {
        failed.push(code);
      },
      onLinked: (keys) => linked.push(keys),
    }),
  };
};

beforeEach(() => {
  jest.useFakeTimers();
  visibility = "visible";
  polls = [];
  shown = [];
  linked = [];
  failed = [];
  answer = async () => null;
});

afterEach(() => {
  jest.useRealTimers();
});

describe("waiting for the phone to link this browser", () => {
  test("a code the phone approves just after it was replaced still links this browser", async () => {
    const { first, stop } = start();
    await advance(CODE_LIFETIME_MS + 30_000);
    const approved = new Set([first.linkId]);
    answer = async (code) => (approved.has(code.linkId) ? keysFor(code) : null);
    await advance(5_000);
    stop();

    expect(shown).toHaveLength(2);
    expect(linked).toEqual([keysFor(first)]);
  });

  test("an answer that arrives after the code's time ran out isn't thrown away", async () => {
    const { first, stop } = start();
    let answeredAt = 0;
    answer = (code) =>
      Date.now() >= first.createdAt + CODE_LIFETIME_MS - 2_500
        ? new Promise((resolve) =>
            setTimeout(() => {
              answeredAt = Date.now();
              resolve(keysFor(code));
            }, 3_000),
          )
        : Promise.resolve(null);
    await advance(CODE_LIFETIME_MS + 10_000);
    stop();

    expect(answeredAt).toBeGreaterThan(first.createdAt + CODE_LIFETIME_MS);
    expect(linked).toEqual([keysFor(first)]);
  });

  test("a replaced code is checked until it expires, then left alone", async () => {
    const { first, stop } = start();
    await advance(2 * CODE_LIFETIME_MS + 10_000);
    stop();

    const firstPolls = polls.filter(({ linkId }) => linkId === first.linkId);
    expect(firstPolls.some(({ at }) => at > first.createdAt + CODE_LIFETIME_MS + 60_000)).toBe(
      true,
    );
    expect(firstPolls.every(({ at }) => at < first.createdAt + 2 * CODE_LIFETIME_MS)).toBe(true);
  });

  test("nothing is checked while the tab is hidden, and it checks at once when shown again", async () => {
    const { stop } = start();
    await advance(5_000);
    setVisibility("hidden");
    const before = polls.length;
    await advance(10 * 60_000);
    const whileHidden = polls.length - before;
    setVisibility("visible");
    await advance(0);
    stop();

    expect(whileHidden).toBe(0);
    expect(polls.length).toBeGreaterThan(before);
    expect(shown.at(-1)?.createdAt).toBe(Date.now());
  });

  test("a page left open checks less often after 15 minutes", async () => {
    const { stop } = start();
    await advance(60_000);
    const firstMinute = polls.length;
    await advance(15 * 60_000);
    const before = polls.length;
    await advance(60_000);
    const laterMinute = polls.length - before;
    stop();

    expect(firstMinute).toBeGreaterThanOrEqual(29);
    expect(laterMinute).toBeLessThanOrEqual(2 * 7);
    expect(laterMinute).toBeGreaterThan(0);
  });

  test("a link the page can't open is cleaned up before it checks again, with a new code", async () => {
    const { first, stop } = start();
    answer = async (code) => {
      if (code.linkId === first.linkId) throw new Error("The handover didn't open.");
      return null;
    };
    await advance(2_000);
    const failedAt = polls.length;
    answer = async () => null;
    await advance(4_000);
    stop();

    expect(failed).toEqual([first]);
    expect(shown).toHaveLength(2);
    expect(polls.slice(failedAt).every(({ linkId }) => linkId === shown[1]?.linkId)).toBe(true);
  });

  test("an answer after the page has gone is ignored", async () => {
    const { stop } = start();
    answer = (code) => new Promise((resolve) => setTimeout(() => resolve(keysFor(code)), 1_000));
    await advance(2_500);
    stop();
    await advance(5_000);

    expect(linked).toEqual([]);
  });
});
