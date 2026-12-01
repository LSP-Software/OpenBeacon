import { beforeEach, describe, expect, mock, test } from "bun:test";
import {
  createDeviceKeyPair,
  createHistoryKeyPair,
  createViewerLinkRequest,
  type HistoryPrivateKeyMaterial,
  openViewerLinkHandover,
} from "@openbeacon/encryption";
import { TRPCClientError } from "@trpc/client";
import { expectNoSecretsIn } from "../test/secretLeaks.testUtil.ts";

const phone = {
  ...createDeviceKeyPair(),
  deviceId: "device-phone",
  userId: "user-1",
};
const historyKey = createHistoryKeyPair();
const publishedHistoryKeys = [{ publicKey: historyKey.publicKey, version: 1 }];
const stored = new Map<string, string>();
let heldKeys = new Map<number, HistoryPrivateKeyMaterial>();
const uploads: {
  ciphertext: string;
  collectTokenHash: string;
  enc: string;
  linkId: string;
}[] = [];
const serverInputs: unknown[] = [];
let phoneLock: "confirmed" | "noScreenLock" | "lockedOut" | "failed" = "confirmed";
const lockPrompts: { promptMessage: string; strongBiometrics?: boolean }[] = [];
let uploadFailures: Error[] = [];
const uploadTimes: number[] = [];
let offline = false;
let afterLockPrompt = () => {};
const notices: {
  body: string | null;
  kind: string;
  link: { href: unknown; url: string };
  title: string;
}[] = [];

mock.module("./storage.ts", () => ({
  storage: {
    getString: (key: string) => stored.get(key),
    set: (key: string, value: string) => {
      stored.set(key, value);
    },
    remove: (key: string) => stored.delete(key),
  },
}));

mock.module("./api.ts", () => ({
  trpcClient: {
    accountRecovery: {
      status: {
        query: async () => ({
          currentHistoryKey: publishedHistoryKeys.at(-1) ?? null,
          historyKeys: publishedHistoryKeys,
        }),
      },
    },
    viewerLink: {
      upload: {
        mutate: async (input: (typeof uploads)[number]) => {
          serverInputs.push(input);
          uploadTimes.push(Date.now());
          const failure = uploadFailures.shift();
          if (failure instanceof TRPCClientError && !failure.data) uploads.push(input);
          if (failure) throw failure;
          uploads.push(input);
          return { expiresAt: new Date(), outcome: "pending" };
        },
      },
    },
  },
}));

mock.module("./appLock.ts", () => ({
  confirmWithPhoneLock: async (
    promptMessage: string,
    options: { strongBiometrics?: boolean } = {},
  ) => {
    lockPrompts.push({ promptMessage, ...options });
    afterLockPrompt();
    return phoneLock;
  },
}));

mock.module("./notifications.ts", () => ({
  showEventNotice: async (notice: (typeof notices)[number]) => {
    notices.push(notice);
    return true;
  },
}));

mock.module("./networkStatus.ts", () => ({ isDeviceOffline: async () => offline }));

mock.module("./deviceKeys.ts", () => ({
  ensureDeviceKeyRegistration: async () => phone,
}));

mock.module("./historyKeys.ts", () => ({
  getStoredHistoryKey: async ({ version }: { version: number }) => heldKeys.get(version) ?? null,
  storeHistoryKey: async () => {},
}));

const { approveViewerLink, readViewerLinkCode, viewerAddress } = await import("./viewerLink.ts");
const { setServerUrl } = await import("./currentServer.ts");
const { RequestTimeoutError } = await import("./timeoutLink.ts");

const timedOut = () => TRPCClientError.from(new RequestTimeoutError());
const refused = () =>
  new TRPCClientError("This code has already been used. Scan the new code in the web viewer.", {
    result: {
      error: {
        code: -32009,
        message: "This code has already been used. Scan the new code in the web viewer.",
        data: { code: "CONFLICT", httpStatus: 409 },
      },
    },
  });

const scanAndApprove = async (code: string) => {
  const read = readViewerLinkCode(code);
  if (read.kind === "viewerCode") await approveViewerLink(read.link);
  return read.kind;
};

describe("linking a web viewer on the phone", () => {
  beforeEach(() => {
    stored.clear();
    heldKeys = new Map([[1, historyKey.privateKey]]);
    uploads.length = 0;
    serverInputs.length = 0;
    phoneLock = "confirmed";
    lockPrompts.length = 0;
    uploadFailures = [];
    uploadTimes.length = 0;
    offline = false;
    afterLockPrompt = () => {};
    notices.length = 0;
    delete process.env.EXPO_PUBLIC_DEV_API_URL;
  });

  test("uploads a handover the web viewer can open", async () => {
    const viewer = createViewerLinkRequest({
      server: "https://api.openbeacon.net",
    });

    expect(await scanAndApprove(viewer.code)).toBe("viewerCode");

    const [upload] = uploads;
    if (!upload) throw new Error("Nothing was uploaded.");
    expect(upload.linkId).toBe(viewer.linkId);
    const opened = openViewerLinkHandover({
      currentHistoryKeyVersion: 1,
      deviceId: phone.deviceId,
      devicePublicKey: phone.publicKey,
      linkId: viewer.linkId,
      publishedHistoryKeys,
      sealed: upload,
      secret: viewer.secret,
      userId: phone.userId,
      viewerPrivateKey: viewer.privateKey,
    });
    expect(opened.historyKeys.map(({ version }) => version)).toEqual([1]);
  });

  test("never sends the server the secret, the collect token or the keys", async () => {
    const viewer = createViewerLinkRequest({
      server: "https://api.openbeacon.net",
    });

    await scanAndApprove(viewer.code);

    expect(serverInputs.length).toBeGreaterThan(0);
    expectNoSecretsIn(serverInputs, {
      secrets: [
        viewer.secret,
        Buffer.from(viewer.collectToken, "base64url"),
        phone.privateKey.expose(),
        historyKey.privateKey.expose(),
      ],
      phrases: [],
    });
  });

  test("refuses a code made for another server before uploading anything", async () => {
    for (const server of [
      "https://beacon.example",
      "http://api.openbeacon.net",
      "https://api.openbeacon.net:8443",
      "https://xn--bcher-kva.example",
      "https://bücher.example",
    ]) {
      expect(await scanAndApprove(createViewerLinkRequest({ server }).code)).toBe("otherServer");
    }

    expect(serverInputs).toEqual([]);
  });

  test("compares scheme, host and port without caring about case or a path", async () => {
    setServerUrl("https://Beacon.Example:8443/api");

    expect(
      readViewerLinkCode(createViewerLinkRequest({ server: "https://beacon.example:8443" }).code)
        .kind,
    ).toBe("viewerCode");
    expect(
      readViewerLinkCode(createViewerLinkRequest({ server: "HTTPS://BEACON.EXAMPLE:8443" }).code)
        .kind,
    ).toBe("viewerCode");
    expect(
      readViewerLinkCode(createViewerLinkRequest({ server: "https://beacon.example" }).code).kind,
    ).toBe("otherServer");
  });

  test("refuses a code with a key that isn't canonical without throwing", async () => {
    const parts = createViewerLinkRequest({ server: "https://api.openbeacon.net" }).code.split(":");
    const crafted = [...parts.slice(0, 3), `${parts[3]?.slice(0, 42)}B`, ...parts.slice(4)].join(
      ":",
    );

    expect(await scanAndApprove(crafted)).toBe("notViewerCode");
    expect(serverInputs).toEqual([]);
  });

  test("says a code from a newer web viewer needs an app update", async () => {
    const code = createViewerLinkRequest({ server: "https://api.openbeacon.net" }).code.replace(
      "openbeacon-viewer:1:",
      "openbeacon-viewer:2:",
    );

    expect(await scanAndApprove(code)).toBe("newerVersion");
    expect(serverInputs).toEqual([]);
  });

  test("refuses a code that isn't a web viewer's", async () => {
    expect(await scanAndApprove("openbeacon-link:1:not-a-viewer")).toBe("notViewerCode");
    expect(serverInputs).toEqual([]);
  });

  test("uploads nothing when the phone doesn't hold the current History key", async () => {
    heldKeys = new Map();
    const read = readViewerLinkCode(
      createViewerLinkRequest({ server: "https://api.openbeacon.net" }).code,
    );
    if (read.kind !== "viewerCode") throw new Error("The code didn't read.");

    expect(await approveViewerLink(read.link)).toBe("missingHistoryKey");
    expect(uploads).toEqual([]);
  });

  const scannedLink = () => {
    const read = readViewerLinkCode(
      createViewerLinkRequest({ server: "https://api.openbeacon.net" }).code,
    );
    if (read.kind !== "viewerCode") throw new Error("The code didn't read.");
    return read.link;
  };

  test.each(["failed", "lockedOut"] as const)(
    "uploads nothing when the screen lock is %s",
    async (outcome) => {
      phoneLock = outcome;

      expect(await approveViewerLink(scannedLink())).toBe(outcome);

      expect(lockPrompts).toEqual([{ promptMessage: "Link a web viewer", strongBiometrics: true }]);
      expect(serverInputs).toEqual([]);
      expect(notices).toEqual([]);
    },
  );

  test.each(["confirmed", "noScreenLock"] as const)(
    "links and posts a Web viewer linked notification when the screen lock is %s",
    async (outcome) => {
      phoneLock = outcome;

      expect(await approveViewerLink(scannedLink())).toBe("linked");

      expect(lockPrompts).toEqual([{ promptMessage: "Link a web viewer", strongBiometrics: true }]);
      expect(uploads).toHaveLength(1);
      expect(notices).toEqual([
        expect.objectContaining({
          kind: "accountAlert",
          link: {
            href: "/account/devices",
            url: "openbeacon:///account/devices",
          },
          title: "Web viewer linked",
        }),
      ]);
      expect(notices[0]?.body).toMatch(
        /linked a web viewer at .+\. If this wasn’t you, sign it out in Devices\.$/,
      );
    },
  );

  test("posts no notification and doesn't retry when the server refuses the upload", async () => {
    uploadFailures = [refused()];

    await expect(approveViewerLink(scannedLink())).rejects.toThrow("already been used");
    expect(serverInputs).toHaveLength(1);
    expect(notices).toEqual([]);
  });

  test.each([
    ["times out", timedOut],
    ["loses its connection", () => new TRPCClientError("Network request failed")],
  ])("sends the same upload again once when it %s and then says it linked", async (_, failure) => {
    uploadFailures = [failure()];

    expect(await approveViewerLink(scannedLink())).toBe("linked");

    expect(serverInputs).toHaveLength(2);
    expect(serverInputs[1]).toEqual(serverInputs[0]);
    expect((uploadTimes[1] ?? 0) - (uploadTimes[0] ?? 0)).toBeGreaterThanOrEqual(1_900);
    expect(notices).toEqual([expect.objectContaining({ title: "Web viewer linked" })]);
  });

  test("fails as before, without a retry or a notification, when the phone is offline", async () => {
    offline = true;
    uploadFailures = [new TRPCClientError("Network request failed")];

    await expect(approveViewerLink(scannedLink())).rejects.toThrow("Network request failed");
    expect(serverInputs).toHaveLength(1);
    expect(notices).toEqual([]);
  });

  test("still retries a timed-out upload when the phone reports it is offline", async () => {
    offline = true;
    uploadFailures = [timedOut()];

    expect(await approveViewerLink(scannedLink())).toBe("linked");
    expect(serverInputs).toHaveLength(2);
  });

  test("says the phone may have linked a web viewer when the retry's answer is lost too", async () => {
    uploadFailures = [timedOut(), timedOut()];

    expect(await approveViewerLink(scannedLink())).toBe("unconfirmed");

    expect(serverInputs).toHaveLength(2);
    expect(uploads).toHaveLength(2);
    expect(notices).toEqual([
      expect.objectContaining({
        kind: "accountAlert",
        link: { href: "/account/devices", url: "openbeacon:///account/devices" },
        title: "Web viewer may be linked",
      }),
    ]);
    expect(notices[0]?.body).toMatch(
      /^This phone may have linked a web viewer at .+\. Check Devices\.$/,
    );
  });

  test("fails without a notification when the retry is refused", async () => {
    uploadFailures = [timedOut(), refused()];

    await expect(approveViewerLink(scannedLink())).rejects.toThrow("already been used");
    expect(serverInputs).toHaveLength(2);
    expect(notices).toEqual([]);
  });

  test("asks for the screen lock only after checking the phone can link", async () => {
    heldKeys = new Map();

    expect(await approveViewerLink(scannedLink())).toBe("missingHistoryKey");
    expect(lockPrompts).toEqual([]);
  });

  test("stops before the screen lock when the person leaves while the phone checks its keys", async () => {
    const leaving = new AbortController();
    leaving.abort();

    expect(await approveViewerLink(scannedLink(), leaving.signal)).toBe("cancelled");

    expect(lockPrompts).toEqual([]);
    expect(serverInputs).toEqual([]);
    expect(notices).toEqual([]);
  });

  test("uploads nothing when the person leaves during the screen lock", async () => {
    const leaving = new AbortController();
    afterLockPrompt = () => leaving.abort();

    expect(await approveViewerLink(scannedLink(), leaving.signal)).toBe("cancelled");

    expect(lockPrompts).toHaveLength(1);
    expect(serverInputs).toEqual([]);
    expect(notices).toEqual([]);
  });

  test.each([
    ["https://viewer.openbeacon.net", "viewer.openbeacon.net"],
    ["https://viewer.openbeacon.net/", "viewer.openbeacon.net"],
    ["https://family.example.test/viewer", "family.example.test/viewer"],
    ["https://family.example.test:8443/viewer/", "family.example.test:8443/viewer"],
    ["http://10.0.2.2:3000/viewer", "http://10.0.2.2:3000/viewer"],
  ])("shows the web viewer address %p as %p", (url, shown) => {
    expect(viewerAddress(url)).toBe(shown);
  });
});
