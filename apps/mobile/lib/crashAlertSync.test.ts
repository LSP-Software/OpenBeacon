import { beforeEach, describe, expect, mock, test } from "bun:test";
import {
  type CrashAlertMessage,
  type EpochKeyMaterial,
  generateGroupEpochKey,
  sealCrashAlert,
} from "@openbeacon/encryption";

const storageValues = new Map<string, string>();
const shown: { kind: string; key: string; title: string }[] = [];
let resolveKey: () => Promise<EpochKeyMaterial | null> = async () => null;

mock.module("./storage.ts", () => ({
  storage: {
    getString: (key: string) => storageValues.get(key),
    set: (key: string, value: string) => {
      storageValues.set(key, value);
    },
    remove: (key: string) => storageValues.delete(key),
  },
}));
mock.module("./currentServer.ts", () => ({ getBaseUrl: () => "https://api.example.test" }));
mock.module("./registeredDevice.ts", () => ({
  readRegisteredDeviceNow: () => ({ deviceId: "device-1", userId: "viewer" }),
}));
mock.module("./epochKeys.ts", () => ({ resolveEpochKey: () => resolveKey() }));
mock.module("./api.ts", () => ({ trpcClient: {} }));
mock.module("./nicknamesByGroup.ts", () => ({ nicknamesByGroup: () => async () => ({}) }));
mock.module("./storedUnits.ts", () => ({ storedUnits: () => ({ distance: "km", speed: "mph" }) }));
mock.module("expo-localization", () => ({ getCalendars: () => [{ uses24hourClock: true }] }));
mock.module("./trackingModule.ts", () => ({
  loadTrackingModule: async () => ({
    showCrashAlertNotice: async (kind: string, key: string, title: string) => {
      shown.push({ kind, key, title });
    },
  }),
}));

const { applyCrashAlerts, getCrashAlertsCursor } = await import("./crashAlertSync.ts");
const { refuseStartedRounds, startAccountRound } = await import("./accountSession.ts");

const epochKey = generateGroupEpochKey();
const serverCursor = "2026-11-29T12:00:00.000Z|";
const groups = async () => [
  {
    id: "family",
    name: "Family",
    members: [{ id: "member-sam", name: "Sam", userId: "sam" }],
  },
];

const alertFrom = ({
  receivedAt,
  alertId = "a".repeat(32),
}: {
  receivedAt: number;
  alertId?: string;
}) => {
  const message: CrashAlertMessage = {
    type: "CRASH",
    messageId: alertId,
    alertId,
    crash: { time: receivedAt - 60_000, latitude: 51.65, longitude: -0.2, speedBefore: 18 },
    sharingUntil: receivedAt + 15 * 60_000,
    okAt: null,
    placeLabel: null,
  };
  return {
    ...sealCrashAlert({
      epochId: "epoch-1",
      epochKey,
      groupId: "family",
      message,
      senderDeviceId: "sam-phone",
    }),
    id: `row-${alertId}`,
    groupId: "family",
    epochId: "epoch-1",
    senderUserId: "sam",
    senderDeviceId: "sam-phone",
    deviceName: "Sam's Phone",
    receivedAt: new Date(receivedAt),
  };
};

const apply = (alerts: ReturnType<typeof alertFrom>[], round = startAccountRound("viewer")) =>
  applyCrashAlerts({
    crashAlerts: { alerts, cursor: serverCursor, notify: true },
    groups: groups as never,
    round,
  });

beforeEach(() => {
  storageValues.clear();
  shown.length = 0;
  resolveKey = async () => epochKey;
});

describe("applying Crash alerts", () => {
  test("an alert whose key can't be found yet holds the cursor, then alarms once the key arrives", async () => {
    const receivedAt = Date.now() - 30_000;
    const alert = alertFrom({ receivedAt });
    resolveKey = async () => {
      throw new Error("Network request failed");
    };
    await apply([alert]);
    expect(shown).toEqual([]);
    expect(getCrashAlertsCursor("viewer")).toBe(`${new Date(receivedAt).toISOString()}|`);

    resolveKey = async () => epochKey;
    await apply([alert]);
    expect(shown).toEqual([
      expect.objectContaining({ kind: "crash", title: "Sam: possible crash" }),
    ]);
    expect(getCrashAlertsCursor("viewer")).toBe(serverCursor);
  });

  test("a device with no key wrap yet holds the cursor at the first alert it couldn't open", async () => {
    const first = Date.now() - 60_000;
    resolveKey = async () => null;
    await apply([
      alertFrom({ receivedAt: first }),
      alertFrom({ receivedAt: first + 10_000, alertId: "b".repeat(32) }),
    ]);
    expect(getCrashAlertsCursor("viewer")).toBe(`${new Date(first).toISOString()}|`);
  });

  test("a key that stays missing stops holding the cursor once the alert is too old to matter", async () => {
    resolveKey = async () => null;
    await apply([alertFrom({ receivedAt: Date.now() - 3 * 3_600_000 })]);
    expect(getCrashAlertsCursor("viewer")).toBe(serverCursor);
  });

  test("an alert that fails to decrypt moves the cursor on and raises nothing", async () => {
    const alert = alertFrom({ receivedAt: Date.now() - 30_000 });
    await apply([{ ...alert, senderDeviceId: "someone-else" }]);
    expect(shown).toEqual([]);
    expect(getCrashAlertsCursor("viewer")).toBe(serverCursor);
  });

  test("an account change while alerts are opened saves nothing and raises nothing", async () => {
    const round = startAccountRound("viewer");
    resolveKey = async () => {
      refuseStartedRounds();
      return epochKey;
    };
    await apply([alertFrom({ receivedAt: Date.now() - 30_000 })], round);
    expect(shown).toEqual([]);
    expect(getCrashAlertsCursor("viewer")).toBeNull();
  });
});
