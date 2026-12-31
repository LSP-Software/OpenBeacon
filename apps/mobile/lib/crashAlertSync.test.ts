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
let queuedAlerts: {
  groupId: string;
  messageId: string;
  senderDeviceId: string;
}[] = [];
let heldOks: { alertId: string; groupId: string; senderDeviceId: string }[] = [];
let storedCrashes: { messageId: string; receivedAt: Date }[] = [];
const groupReads: string[] = [];
const steps: string[] = [];
let sendFails = false;
let readGroup = async () => {};
const marked: { groupId: string; messageId: string }[][] = [];
const sends: { groupId: string; messageId: string }[][] = [];

mock.module("./storage.ts", () => ({
  storage: {
    getString: (key: string) => storageValues.get(key),
    set: (key: string, value: string) => {
      storageValues.set(key, value);
    },
    remove: (key: string) => storageValues.delete(key),
  },
}));
mock.module("./currentServer.ts", () => ({
  getBaseUrl: () => "https://api.example.test",
}));
mock.module("./registeredDevice.ts", () => ({
  readRegisteredDeviceNow: () => ({ deviceId: "device-1", userId: "viewer" }),
}));
mock.module("./epochKeys.ts", () => ({ resolveEpochKey: () => resolveKey() }));
mock.module("./api.ts", () => ({
  trpcClient: {
    crashAlerts: {
      group: {
        query: async ({ groupId }: { groupId: string }) => {
          groupReads.push(groupId);
          steps.push(`read ${groupId}`);
          await readGroup();
          return { alerts: storedCrashes };
        },
      },
      send: {
        mutate: async ({ copies }: { copies: { groupId: string; messageId: string }[] }) => {
          steps.push(`send ${copies.map(({ messageId }) => messageId).join()}`);
          if (sendFails) throw new Error("Network request timed out");
          sends.push(copies.map(({ groupId, messageId }) => ({ groupId, messageId })));
          return {
            accepted: copies,
            discarded: [],
            duplicates: [],
            expired: [],
            receivedAt: "2026-11-29T12:00:00.000Z",
          };
        },
      },
    },
  },
}));
mock.module("./nicknamesByGroup.ts", () => ({
  nicknamesByGroup: () => async () => ({}),
}));
mock.module("./storedUnits.ts", () => ({
  storedUnits: () => ({ distance: "km", speed: "mph" }),
}));
mock.module("expo-localization", () => ({
  getCalendars: () => [{ uses24hourClock: true }],
}));
mock.module("./trackingModule.ts", () => ({
  loadTrackingModule: async () => ({
    showCrashAlertNotice: async (kind: string, key: string, title: string) => {
      shown.push({ kind, key, title });
    },
    listQueuedCrashAlerts: async () =>
      queuedAlerts.map((alert) => ({
        ...alert,
        ciphertext: "c",
        epochId: "e",
        nonce: "n",
      })),
    listHeldCrashOks: async () => heldOks,
    markCrashAlertsSent: async (copies: { groupId: string; messageId: string }[]) => {
      marked.push(copies);
      for (const { groupId, messageId } of copies) {
        queuedAlerts = queuedAlerts.filter(
          (alert) => alert.groupId !== groupId || alert.messageId !== messageId,
        );
        const isReleased = (ok: { alertId: string; groupId: string }) =>
          ok.alertId === messageId && ok.groupId === groupId;
        queuedAlerts.push(
          ...heldOks.filter(isReleased).map(({ alertId, ...ok }) => ({
            ...ok,
            messageId: `ok-${alertId}`,
          })),
        );
        heldOks = heldOks.filter((ok) => !isReleased(ok));
      }
    },
    dropCrashAlerts: async () => {},
  }),
}));

const { applyCrashAlerts, getCrashAlertsCursor, sendQueuedCrashAlerts } =
  await import("./crashAlertSync.ts");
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
    crash: {
      time: receivedAt - 60_000,
      latitude: 51.65,
      longitude: -0.2,
      speedBefore: 18,
    },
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
  queuedAlerts = [];
  heldOks = [];
  storedCrashes = [];
  groupReads.length = 0;
  steps.length = 0;
  sendFails = false;
  readGroup = async () => {};
  marked.length = 0;
  sends.length = 0;
});

describe("sending queued Crash alerts", () => {
  test("a crash and its I'm OK for the same group go in separate sends, in queue order", async () => {
    queuedAlerts = [
      { groupId: "family", messageId: "crash", senderDeviceId: "device-1" },
      { groupId: "friends", messageId: "crash", senderDeviceId: "device-1" },
      { groupId: "family", messageId: "ok", senderDeviceId: "device-1" },
      {
        groupId: "family",
        messageId: "other-device",
        senderDeviceId: "device-2",
      },
    ];
    await sendQueuedCrashAlerts({
      deviceId: "device-1",
      round: startAccountRound("viewer"),
    });
    expect(sends).toEqual([
      [
        { groupId: "family", messageId: "crash" },
        { groupId: "friends", messageId: "crash" },
      ],
      [{ groupId: "family", messageId: "ok" }],
    ]);
  });

  test("an I'm OK held back because the crash's reply was lost is released once the server says it has the crash", async () => {
    heldOks = [{ alertId: "crash", groupId: "family", senderDeviceId: "device-1" }];
    const send = () =>
      sendQueuedCrashAlerts({ deviceId: "device-1", round: startAccountRound("viewer") });

    await send();
    expect(marked).toEqual([]);

    storedCrashes = [{ messageId: "crash", receivedAt: new Date("2026-11-29T12:00:00.000Z") }];
    await send();
    expect(marked[0]).toEqual([{ groupId: "family", messageId: "crash" }]);
    expect(groupReads).toEqual(["family", "family"]);
    expect(sends).toEqual([[{ groupId: "family", messageId: "ok-crash" }]]);
  });

  test("a new crash is sent before held I'm OKs are checked, and a released one still goes in the same run", async () => {
    queuedAlerts = [{ groupId: "friends", messageId: "new-crash", senderDeviceId: "device-1" }];
    heldOks = [{ alertId: "crash", groupId: "family", senderDeviceId: "device-1" }];
    storedCrashes = [{ messageId: "crash", receivedAt: new Date("2026-11-29T12:00:00.000Z") }];
    await sendQueuedCrashAlerts({ deviceId: "device-1", round: startAccountRound("viewer") });
    expect(steps).toEqual(["send new-crash", "read family", "send ok-crash"]);
  });

  test("held I'm OKs are checked with one read per group, all at once", async () => {
    let waiting = 0;
    let mostWaiting = 0;
    readGroup = async () => {
      waiting += 1;
      mostWaiting = Math.max(mostWaiting, waiting);
      await Bun.sleep(5);
      waiting -= 1;
    };
    heldOks = [
      { alertId: "first", groupId: "family", senderDeviceId: "device-1" },
      { alertId: "second", groupId: "family", senderDeviceId: "device-1" },
      { alertId: "first", groupId: "friends", senderDeviceId: "device-1" },
      { alertId: "other", groupId: "work", senderDeviceId: "device-2" },
    ];
    await sendQueuedCrashAlerts({ deviceId: "device-1", round: startAccountRound("viewer") });
    expect(groupReads).toEqual(["family", "friends"]);
    expect(mostWaiting).toBe(2);
  });

  test("a failed send doesn't stop a held I'm OK being released for the next run", async () => {
    sendFails = true;
    queuedAlerts = [{ groupId: "friends", messageId: "new-crash", senderDeviceId: "device-1" }];
    heldOks = [{ alertId: "crash", groupId: "family", senderDeviceId: "device-1" }];
    storedCrashes = [{ messageId: "crash", receivedAt: new Date("2026-11-29T12:00:00.000Z") }];
    await sendQueuedCrashAlerts({ deviceId: "device-1", round: startAccountRound("viewer") });
    expect(queuedAlerts.map(({ messageId }) => messageId)).toEqual(["new-crash", "ok-crash"]);
    expect(heldOks).toEqual([]);
  });

  test("more than 20 groups are split into sends of at most 20", async () => {
    queuedAlerts = Array.from({ length: 25 }, (_, index) => ({
      groupId: `group-${index}`,
      messageId: "crash",
      senderDeviceId: "device-1",
    }));
    await sendQueuedCrashAlerts({
      deviceId: "device-1",
      round: startAccountRound("viewer"),
    });
    expect(sends.map((copies) => copies.length)).toEqual([20, 5]);
  });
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

  test("a full page never holds the cursor, so the alerts after it still arrive", async () => {
    resolveKey = async () => null;
    await apply(
      Array.from({ length: 100 }, (_, index) =>
        alertFrom({
          alertId: index.toString(16).padStart(32, "0"),
          receivedAt: Date.now() - 60_000 + index,
        }),
      ),
    );
    expect(getCrashAlertsCursor("viewer")).toBe(serverCursor);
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
