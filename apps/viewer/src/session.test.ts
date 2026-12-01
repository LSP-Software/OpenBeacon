import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { IDBFactory } from "fake-indexeddb";
import { createKeyStore, type ViewerKeys } from "./keyStore.ts";
import { createViewerSession } from "./session.ts";

const server = "https://api.example.test";
const signOutUrl = `${server}/api/auth/sign-out`;

const keysFor = (linkId: string, overrides: Partial<ViewerKeys> = {}): ViewerKeys => ({
  deviceId: `device-${linkId}`,
  devicePrivateKey: "c2VjcmV0LWRldmljZS1rZXk=",
  devicePublicKey: "cHVibGljLWRldmljZS1rZXk=",
  expiresAt: "2026-12-30T12:00:00.000Z",
  historyKeys: [{ privateKey: "c2VjcmV0LWhpc3Rvcnkta2V5", version: 1 }],
  linkId,
  linkedAt: "2026-11-30T12:00:00.000Z",
  phoneName: "Sam’s Pixel 8",
  server,
  sharedComputer: false,
  userId: `user-${linkId}`,
  ...overrides,
});

const realFetch = globalThis.fetch;
const sendBeacon = mock((_url: string) => true);
let requests: { url: string; init: RequestInit | undefined }[] = [];
let answer: () => Promise<Response> = async () => new Response(null, { status: 200 });
const channels: BroadcastChannel[] = [];

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

const openBrowser = () => {
  const indexedDB = new IDBFactory();
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    removeItem: (key: string) => {
      values.delete(key);
    },
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
  const channelName = `openbeacon-viewer-${crypto.randomUUID()}`;
  const openTab = () => {
    const channel = new BroadcastChannel(channelName);
    channels.push(channel);
    const settings = { inMemory: false, wipes: 0 };
    const keyStore = createKeyStore({ indexedDB });
    const session = createViewerSession({
      channel,
      keyStore,
      settings: {
        keepInMemory: (memory) => {
          settings.inMemory = memory;
        },
        wipe: () => {
          settings.wipes += 1;
        },
      },
      storage,
    });
    const heard: ("signIn" | "reload")[] = [];
    session.listen((next) => heard.push(next));
    return { heard, keyStore, session, settings };
  };
  return { indexedDB, openTab, storage };
};

beforeEach(() => {
  requests = [];
  answer = async () => new Response(null, { status: 200 });
  sendBeacon.mockClear();
  Object.defineProperty(globalThis.navigator, "sendBeacon", {
    configurable: true,
    value: sendBeacon,
  });
  globalThis.fetch = mock(async (input: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(input), init });
    return answer();
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const channel of channels.splice(0)) channel.close();
});

describe("closing a shared-computer tab", () => {
  test("signs out with a keepalive request that keeps the page's origin, never a beacon", async () => {
    const browser = openBrowser();
    const tab = browser.openTab();
    await tab.session.linked(keysFor("link-a", { sharedComputer: true }));

    expect(tab.session.closeTab()).toBe(true);

    expect(sendBeacon).not.toHaveBeenCalled();
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe(signOutUrl);
    expect(requests[0]?.init).toMatchObject({
      credentials: "include",
      keepalive: true,
      method: "POST",
      mode: "no-cors",
      referrerPolicy: "strict-origin",
    });
    expect(requests[0]?.init?.body).toBeUndefined();
    expect(await tab.keyStore.load()).toBeNull();
  });

  test("leaves the sign-out to be confirmed by the next visit", async () => {
    const browser = openBrowser();
    const tab = browser.openTab();
    await tab.session.linked(keysFor("link-a", { sharedComputer: true }));
    tab.session.closeTab();

    const nextVisit = browser.openTab();
    expect(nextVisit.session.signOutPending()).toBe(true);
    await nextVisit.session.retryPendingSignOut(server);

    expect(nextVisit.session.signOutPending()).toBe(false);
    expect(requests.map(({ init }) => init?.mode)).toEqual(["no-cors", undefined]);
  });

  test("still signs out after a sign-out that failed", async () => {
    const browser = openBrowser();
    const tab = browser.openTab();
    await tab.session.linked(keysFor("link-a", { sharedComputer: true }));
    answer = async () => {
      throw new TypeError("Failed to fetch");
    };
    await tab.session.end({ signOut: true });

    expect(tab.session.closeTab()).toBe(true);
    expect(requests.at(-1)?.init?.mode).toBe("no-cors");
  });

  test("normal tabs send nothing when they close", async () => {
    const browser = openBrowser();
    const tab = browser.openTab();
    await tab.session.linked(keysFor("link-a"));

    expect(tab.session.closeTab()).toBe(false);
    expect(requests).toEqual([]);
  });
});

describe("signing out", () => {
  test.each([
    ["the server fails", async () => new Response(null, { status: 502 })],
    ["the browser is offline", async () => Promise.reject(new TypeError("Failed to fetch"))],
    ["the server refuses the origin", async () => new Response(null, { status: 403 })],
  ])("stays pending and is tried again when %s", async (_, failure) => {
    const browser = openBrowser();
    const tab = browser.openTab();
    await tab.session.linked(keysFor("link-a"));
    answer = failure;

    await tab.session.end({ signOut: true });

    expect(tab.session.signOutPending()).toBe(true);
    expect(await createKeyStore({ indexedDB: browser.indexedDB }).load()).toBeNull();
    answer = async () => new Response(null, { status: 200 });
    await tab.session.retryPendingSignOut(server);
    expect(tab.session.signOutPending()).toBe(false);
    expect(requests).toHaveLength(2);
  });

  test("an answer that the session is already gone counts as signed out", async () => {
    const browser = openBrowser();
    const tab = browser.openTab();
    await tab.session.linked(keysFor("link-a"));
    answer = async () => new Response(null, { status: 401 });

    await tab.session.end({ signOut: true });

    expect(tab.session.signOutPending()).toBe(false);
  });

  test("a session the server already ended isn't signed out again", async () => {
    const browser = openBrowser();
    const tab = browser.openTab();
    await tab.session.linked(keysFor("link-a"));

    await tab.session.end({ signOut: false });

    expect(requests).toEqual([]);
    expect(tab.settings.wipes).toBe(1);
    expect(await createKeyStore({ indexedDB: browser.indexedDB }).load()).toBeNull();
  });

  test("keys whose sign-out never finished are never shown again", async () => {
    const browser = openBrowser();
    const tab = browser.openTab();
    await tab.session.linked(keysFor("link-a"));
    answer = () => new Promise(() => {});
    void tab.session.end({ signOut: true });

    const reopened = browser.openTab();

    expect(await reopened.session.storedKeys()).toBeNull();
    expect(await createKeyStore({ indexedDB: browser.indexedDB }).load()).toBeNull();
  });

  test("linking again settles a sign-out that was still pending", async () => {
    const browser = openBrowser();
    const tab = browser.openTab();
    await tab.session.linked(keysFor("link-a"));
    answer = async () => new Response(null, { status: 502 });
    await tab.session.end({ signOut: true });

    await tab.session.linked(keysFor("link-b"));
    await tab.session.retryPendingSignOut(server);

    expect(tab.session.signOutPending()).toBe(false);
    expect(requests).toHaveLength(1);
  });

  test("a link this page couldn't open is signed out", async () => {
    const browser = openBrowser();
    const tab = browser.openTab();

    await tab.session.unusable({ linkId: "link-a", server });

    expect(requests.map(({ url }) => url)).toEqual([signOutUrl]);
    expect(tab.session.signOutPending()).toBe(false);
  });
});

describe("several tabs in one browser", () => {
  test("a tab whose link another tab replaced reloads the new keys without signing out", async () => {
    const browser = openBrowser();
    const first = browser.openTab();
    const second = browser.openTab();
    await first.session.linked(keysFor("link-a"));
    await tick();

    await second.session.linked(keysFor("link-b"));
    await tick();

    expect(first.heard).toEqual(["reload"]);
    expect(await first.session.storedKeys()).toEqual(keysFor("link-b"));
    expect(requests).toEqual([]);
  });

  test("a stale tab ending its link neither signs out nor wipes the new keys or settings", async () => {
    const browser = openBrowser();
    const first = browser.openTab();
    const second = browser.openTab();
    await first.session.linked(keysFor("link-a"));
    await tick();
    await second.session.linked(keysFor("link-b"));

    const ended = await first.session.end({ signOut: true });

    expect(ended?.linkId).toBe("link-a");
    expect(requests).toEqual([]);
    expect(first.settings.wipes).toBe(0);
    expect(await createKeyStore({ indexedDB: browser.indexedDB }).load()).toEqual(
      keysFor("link-b"),
    );
  });

  test("a shared-computer tab that loses its link goes to sign-in and won't sign the new one out", async () => {
    const browser = openBrowser();
    const first = browser.openTab();
    const second = browser.openTab();
    await first.session.linked(keysFor("link-a", { sharedComputer: true }));
    await tick();

    await second.session.linked(keysFor("link-b"));
    await tick();

    expect(first.heard).toEqual(["signIn"]);
    expect(first.session.closeTab()).toBe(false);
    expect(requests).toEqual([]);
    expect((await first.keyStore.load())?.linkId).toBe("link-b");
  });

  test("signing out in one tab sends the other tabs of that link to sign-in", async () => {
    const browser = openBrowser();
    const first = browser.openTab();
    const second = browser.openTab();
    await first.session.linked(keysFor("link-a"));
    await tick();
    const found = await second.session.storedKeys();
    if (found) second.session.use(found);

    await first.session.end({ signOut: true });
    await tick();

    expect(second.heard).toEqual(["reload", "reload"]);
    expect(await second.session.storedKeys()).toBeNull();
    expect(requests).toHaveLength(1);
  });
});

describe("settings on a shared computer", () => {
  test("stay in the tab's memory and start without the last person's", async () => {
    const browser = openBrowser();
    const tab = browser.openTab();

    await tab.session.linked(keysFor("link-a", { sharedComputer: true }));
    expect(tab.settings).toEqual({ inMemory: true, wipes: 1 });

    await tab.session.end({ signOut: true });
    expect(tab.settings).toEqual({ inMemory: false, wipes: 2 });
  });
});
