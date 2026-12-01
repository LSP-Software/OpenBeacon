import { beforeEach, describe, expect, mock, test } from "bun:test";
import {
  createDeviceKeyPair,
  createHistoryKeyPair,
  type EpochKeyMaterial,
  generateGroupEpochKey,
  type HistoryPrivateKeyMaterial,
  wrapEpochKeyForHistoryKey,
} from "@openbeacon/encryption";

const deviceKeyPair = createDeviceKeyPair();
const senderKeyPair = createDeviceKeyPair();
const historyV1 = createHistoryKeyPair();
const device = { deviceId: "device-1", privateKey: deviceKeyPair.privateKey, userId: "user-1" };
let storedHistoryKeys = new Map<string, HistoryPrivateKeyMaterial>();
let epochKeyWraps: unknown = null;
const getEpochKeyWrapsMock = mock(async (_input: unknown) => epochKeyWraps);

mock.module("./api.ts", () => ({
  trpcClient: { groupEpoch: { getEpochKeyWraps: { query: getEpochKeyWrapsMock } } },
}));
mock.module("./deviceKeys.ts", () => ({ ensureDeviceKeyRegistration: async () => device }));
mock.module("./historyKeys.ts", () => ({
  getStoredHistoryKey: async ({ userId, version }: { userId: string; version: number }) =>
    storedHistoryKeys.get(`${userId}:${version}`) ?? null,
  storeHistoryKey: async () => {},
}));

const { createHistoryKeyReader, resolveEpochKey } = await import("./epochKeys.ts");

const historyWrapFor = ({
  epochId,
  epochKey,
  historyPublicKey,
  userId = device.userId,
  version,
}: {
  epochId: string;
  epochKey: EpochKeyMaterial;
  historyPublicKey: string;
  userId?: string;
  version: number;
}) => ({
  ...wrapEpochKeyForHistoryKey({
    epochId,
    epochKey,
    historyKey: { publicKey: historyPublicKey, userId, version },
    senderPrivateKey: senderKeyPair.privateKey,
  }),
  createdAt: new Date(0),
});

describe("resolveEpochKey", () => {
  beforeEach(() => {
    storedHistoryKeys = new Map();
    getEpochKeyWrapsMock.mockClear();
  });

  test("fetches this device's wraps and unwraps with the signed-in user's stored history key", async () => {
    const epochKey = generateGroupEpochKey();
    storedHistoryKeys.set("user-1:1", historyV1.privateKey);
    epochKeyWraps = {
      deviceWrap: null,
      historyWraps: [
        historyWrapFor({
          epochId: "epoch-1",
          epochKey,
          historyPublicKey: historyV1.publicKey,
          version: 1,
        }),
      ],
    };

    const resolved = await resolveEpochKey({ epochId: "epoch-1", groupId: "group-1" });

    expect(resolved?.expose()).toEqual(epochKey.expose());
    expect(getEpochKeyWrapsMock.mock.calls).toEqual([
      [{ deviceId: "device-1", epochId: "epoch-1", groupId: "group-1" }],
    ]);
  });

  test("doesn't use another user's history key stored on the same device", async () => {
    storedHistoryKeys.set("user-2:1", historyV1.privateKey);
    epochKeyWraps = {
      deviceWrap: null,
      historyWraps: [
        historyWrapFor({
          epochId: "epoch-1",
          epochKey: generateGroupEpochKey(),
          historyPublicKey: historyV1.publicKey,
          version: 1,
        }),
      ],
    };

    expect(await resolveEpochKey({ epochId: "epoch-1", groupId: "group-1" })).toBeNull();
  });

  test("history key reader loads each version once", async () => {
    storedHistoryKeys.set("user-1:1", historyV1.privateKey);
    const read = createHistoryKeyReader("user-1");

    expect(await read(1)).toBe(historyV1.privateKey);
    storedHistoryKeys.clear();
    expect(await read(1)).toBe(historyV1.privateKey);
    expect(await read(2)).toBeNull();
  });
});
