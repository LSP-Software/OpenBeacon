import { beforeEach, describe, expect, mock, test } from "bun:test";
import {
  type DriveRecord,
  type EpochKeyMaterial,
  generateGroupEpochKey,
  sealDriveRecord,
} from "@openbeacon/encryption";

const storageValues = new Map<string, string>();
const shown: { key: string; title: string }[] = [];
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
mock.module("./nicknamesByGroup.ts", () => ({ nicknamesByGroup: () => async () => ({}) }));
mock.module("./storedUnits.ts", () => ({ storedUnits: () => ({ distance: "km", speed: "mph" }) }));
mock.module("./notifications.ts", () => ({
  showEventNotice: async ({ key, title }: { key: string; title: string }) => {
    shown.push({ key, title });
    return true;
  },
}));

const { applyDriveAlerts, getDriveAlertsCursor } = await import("./driveAlertSync.ts");
const { refuseStartedRounds, startAccountRound } = await import("./accountSession.ts");

const epochKey = generateGroupEpochKey();
const serverCursor = "2026-11-29T12:00:00.000Z|";
const groups = async () => [
  {
    id: "family",
    name: "Family",
    members: [{ id: "member-alex", name: "Alex", userId: "alex" }],
  },
];

const alertFrom = ({
  receivedAt,
  driveId = "a".repeat(32),
}: {
  receivedAt: number;
  driveId?: string;
}) => {
  const record: DriveRecord = {
    driveId,
    start: { time: receivedAt - 25 * 60_000, latitude: 51.5, longitude: -0.12 },
    end: { time: receivedAt - 60_000, latitude: 51.55, longitude: -0.07 },
    distance: 14_000,
    checkedDistance: 14_000,
    duration: 24 * 60,
    topSpeed: 27,
    averageSpeed: 10,
    utcOffsetMinutes: 0,
    counts: { HARD_BRAKING: 0, RAPID_ACCELERATION: 0, SPEEDING: 0, PHONE_USE: 0 },
    passenger: false,
    speedLimitsChecked: true,
    tellGroup: true,
    events: [],
  };
  return {
    ...sealDriveRecord({
      epochId: "epoch-1",
      epochKey,
      groupId: "family",
      record,
      senderDeviceId: "alex-phone",
    }),
    groupId: "family",
    epochId: "epoch-1",
    senderUserId: "alex",
    senderDeviceId: "alex-phone",
    receivedAt: new Date(receivedAt),
  };
};

const apply = (alerts: ReturnType<typeof alertFrom>[], round = startAccountRound("viewer")) =>
  applyDriveAlerts({
    driveAlerts: { alerts, cursor: serverCursor },
    groups: groups as never,
    round,
  });

beforeEach(() => {
  storageValues.clear();
  shown.length = 0;
  resolveKey = async () => epochKey;
});

describe("applying Drive alerts", () => {
  test("a Drive whose key can't be found yet holds the cursor, then alerts once the key arrives", async () => {
    const receivedAt = Date.now() - 30_000;
    const alert = alertFrom({ receivedAt });
    resolveKey = async () => null;
    await apply([alert]);
    expect(shown).toEqual([]);
    expect(getDriveAlertsCursor("viewer")).toBe(`${new Date(receivedAt).toISOString()}|`);

    resolveKey = async () => epochKey;
    await apply([alert]);
    expect(shown).toEqual([
      { key: `drive:alex:${"a".repeat(32)}`, title: "Alex finished a 14.0 km drive" },
    ]);
    expect(getDriveAlertsCursor("viewer")).toBe(serverCursor);
  });

  test("a full page never holds the cursor, so the Drives after it still arrive", async () => {
    resolveKey = async () => null;
    const page = (size: number) =>
      Array.from({ length: size }, (_, index) =>
        alertFrom({
          driveId: index.toString(16).padStart(32, "0"),
          receivedAt: Date.now() - 60_000 + index,
        }),
      );
    await apply(page(99));
    expect(getDriveAlertsCursor("viewer")).not.toBe(serverCursor);
    await apply(page(100));
    expect(getDriveAlertsCursor("viewer")).toBe(serverCursor);
  });

  test("a key that stays missing stops holding the cursor once the Drive is too old to alert", async () => {
    resolveKey = async () => {
      throw new Error("Network request failed");
    };
    await apply([alertFrom({ receivedAt: Date.now() - 31 * 60_000 })]);
    expect(getDriveAlertsCursor("viewer")).toBe(serverCursor);
  });

  test("a Drive that fails to decrypt moves the cursor on and alerts nobody", async () => {
    const alert = alertFrom({ receivedAt: Date.now() - 30_000 });
    await apply([{ ...alert, groupId: "other-group" }]);
    expect(shown).toEqual([]);
    expect(getDriveAlertsCursor("viewer")).toBe(serverCursor);
  });

  test("an account change while Drives are opened saves nothing and alerts nobody", async () => {
    const round = startAccountRound("viewer");
    resolveKey = async () => {
      refuseStartedRounds();
      return epochKey;
    };
    await apply([alertFrom({ receivedAt: Date.now() - 30_000 })], round);
    expect(shown).toEqual([]);
    expect(getDriveAlertsCursor("viewer")).toBeNull();
  });
});
