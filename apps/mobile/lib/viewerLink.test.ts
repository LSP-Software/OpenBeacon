import { beforeEach, describe, expect, mock, test } from "bun:test";
import {
  createDeviceKeyPair,
  createHistoryKeyPair,
  createViewerLinkRequest,
  type HistoryPrivateKeyMaterial,
  openViewerLinkHandover,
} from "@openbeacon/encryption";
import { expectNoSecretsIn } from "../test/secretLeaks.testUtil.ts";

const phone = { ...createDeviceKeyPair(), deviceId: "device-phone", userId: "user-1" };
const historyKey = createHistoryKeyPair();
const publishedHistoryKeys = [{ publicKey: historyKey.publicKey, version: 1 }];
const stored = new Map<string, string>();
let heldKeys = new Map<number, HistoryPrivateKeyMaterial>();
const uploads: { ciphertext: string; collectTokenHash: string; enc: string; linkId: string }[] = [];
const serverInputs: unknown[] = [];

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
          uploads.push(input);
          return { expiresAt: new Date() };
        },
      },
    },
  },
}));

mock.module("./deviceKeys.ts", () => ({
  ensureDeviceKeyRegistration: async () => phone,
}));

mock.module("./historyKeys.ts", () => ({
  getStoredHistoryKey: async ({ version }: { version: number }) => heldKeys.get(version) ?? null,
  storeHistoryKey: async () => {},
}));

const { approveViewerLink, readViewerLinkCode, VIEWER_MISSING_HISTORY_KEY_MESSAGE } =
  await import("./viewerLink.ts");
const { setServerUrl } = await import("./currentServer.ts");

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
    delete process.env.EXPO_PUBLIC_DEV_API_URL;
  });

  test("uploads a handover the web viewer can open", async () => {
    const viewer = createViewerLinkRequest({ server: "https://api.openbeacon.net" });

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
    const viewer = createViewerLinkRequest({ server: "https://api.openbeacon.net" });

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

    await expect(approveViewerLink(read.link)).rejects.toThrow(VIEWER_MISSING_HISTORY_KEY_MESSAGE);
    expect(uploads).toEqual([]);
  });
});
