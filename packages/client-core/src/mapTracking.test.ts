import { describe, expect, test } from "bun:test";
import type { LiveMapEntry } from "./liveMapReducer.ts";
import { createMapTrackingSession, isCursorAfter, REQUEST_TIMEOUT_MS } from "./mapTracking.ts";
import type { MapTrackingDeps, MapTrackingEncryptedPoint } from "./mapTrackingTypes.ts";

const point = ({
  createdAt,
  epochId = "epoch-1",
  id,
  revisionPrefix = "",
  senderDeviceId,
  senderUserId,
}: {
  createdAt: Date;
  epochId?: string;
  id: string;
  revisionPrefix?: string;
  senderDeviceId?: string;
  senderUserId: string;
}): MapTrackingEncryptedPoint => ({
  ciphertext: `cipher-${id}`,
  epochId,
  nonce: `nonce-${id}`,
  revisionPrefix,
  senderDeviceId: senderDeviceId ?? `device-${senderUserId}`,
  senderUserId,
  updatedAt: createdAt,
});

const idOf = (row: MapTrackingEncryptedPoint) => row.ciphertext.slice("cipher-".length);

const tenSecondsBefore = (date: Date) => new Date(date.getTime() - 10_000);

const liveEntry = ({
  deviceId,
  sourceGroupId,
  timestamp,
  userId,
  serverUpdatedAt,
}: {
  deviceId?: string;
  serverUpdatedAt: Date;
  sourceGroupId: string;
  timestamp: string;
  userId: string;
}): LiveMapEntry => ({
  battery: { charging: false, level: 80 },
  deviceId: deviceId ?? `device-${userId}`,
  latitude: 51.5,
  longitude: -0.12,
  serverUpdatedAt,
  sourceGroupId,
  speed: null,
  timestamp,
  userId,
});

const createSession = (overrides: Partial<MapTrackingDeps> = {}) => {
  const getLatestCalls: string[] = [];
  const pollCalls: Array<{
    cursor: { senderDeviceId: string; updatedAt: Date } | null;
    groupId: string;
    limit: number;
  }> = [];
  let now = 0;
  const scheduled: Array<{ cancel: () => void; delayMs: number; fn: () => void }> = [];

  const baseDecrypt: MapTrackingDeps["decryptPoint"] = async ({ groupId, point: row }) => ({
    status: "ok",
    entry: liveEntry({
      deviceId: row.senderDeviceId,
      serverUpdatedAt: row.updatedAt,
      sourceGroupId: groupId,
      timestamp: row.updatedAt.toISOString(),
      userId: row.senderUserId,
    }),
  });
  const baseGetLatest: MapTrackingDeps["getLatest"] = async () => ({ points: [] });
  const basePoll: MapTrackingDeps["poll"] = async () => ({ points: [] });

  const deps: MapTrackingDeps = {
    clearEpochKeys: overrides.clearEpochKeys ?? (() => {}),
    decryptPoint: overrides.decryptPoint ?? baseDecrypt,
    getLatest: async (groupId, signal) => {
      getLatestCalls.push(groupId);
      return (overrides.getLatest ?? baseGetLatest)(groupId, signal);
    },
    listGroups: overrides.listGroups ?? (async () => [{ id: "group-1" }]),
    now: () => now,
    poll: async (input, signal) => {
      pollCalls.push(input);
      return (overrides.poll ?? basePoll)(input, signal);
    },
    schedule:
      overrides.schedule ??
      ((fn, delayMs) => {
        let cancelled = false;
        const handle = {
          cancel: () => {
            cancelled = true;
          },
          delayMs,
          fn: () => {
            if (!cancelled) {
              fn();
            }
          },
        };
        scheduled.push(handle);
        return handle;
      }),
  };

  const session = createMapTrackingSession(deps);

  return {
    getLatestCalls,
    getNow: () => now,
    pollCalls,
    scheduled,
    session,
    settle: () => new Promise((resolve) => setTimeout(resolve, 0)),
    setNow: (value: number) => {
      now = value;
    },
    timeOutPendingRequests: async () => {
      for (let round = 0; round < 5; round += 1) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      for (const handle of scheduled.filter(({ delayMs }) => delayMs === REQUEST_TIMEOUT_MS)) {
        handle.fn();
      }
    },
  };
};

describe("createMapTrackingSession", () => {
  test("cold tick loads getLatest and exposes decryptable live positions", async () => {
    const row = point({
      createdAt: new Date("2026-07-17T12:00:00.000Z"),
      id: "point-1",
      senderUserId: "user-1",
    });
    const { getLatestCalls, pollCalls, session } = createSession({
      getLatest: async (groupId) => {
        expect(groupId).toBe("group-1");
        return { points: [row] };
      },
    });

    session.setActive(true);
    await session.tick();

    expect(getLatestCalls).toEqual(["group-1"]);
    expect(pollCalls).toEqual([]);
    expect(session.getLivePositions()).toEqual([
      {
        battery: { charging: false, level: 80 },
        deviceId: "device-user-1",
        latitude: 51.5,
        longitude: -0.12,
        sourceGroupId: "group-1",
        speed: null,
        timestamp: "2026-07-17T12:00:00.000Z",
        userId: "user-1",
      },
    ]);
  });

  test("a member who stopped telling this group about drives keeps that on their live position", async () => {
    const row = point({
      createdAt: new Date("2026-07-17T12:00:00.000Z"),
      id: "point-1",
      senderUserId: "user-1",
    });
    const { session } = createSession({
      getLatest: async () => ({ points: [row] }),
      decryptPoint: async ({ groupId, point: encrypted }) => ({
        status: "ok",
        entry: {
          ...liveEntry({
            serverUpdatedAt: encrypted.updatedAt,
            sourceGroupId: groupId,
            timestamp: encrypted.updatedAt.toISOString(),
            userId: encrypted.senderUserId,
          }),
          driveAlertsOff: true,
        },
      }),
    });

    session.setActive(true);
    await session.tick();

    expect(session.getLivePositions().map(({ driveAlertsOff }) => driveAlertsOff)).toEqual([true]);
  });

  test("empty cold start stays cold and retries getLatest on the next tick", async () => {
    const { getLatestCalls, pollCalls, session } = createSession({
      getLatest: async () => ({ points: [] }),
    });

    session.setActive(true);
    await session.tick();
    await session.tick();

    expect(getLatestCalls).toEqual(["group-1", "group-1"]);
    expect(pollCalls).toEqual([]);
    expect(session.getLivePositions()).toEqual([]);
  });

  test("after cold start, live ticks poll from the max cursor", async () => {
    const coldRows = [
      point({
        createdAt: new Date("2026-07-17T12:00:00.000Z"),
        id: "point-1",
        senderUserId: "user-1",
      }),
      point({
        createdAt: new Date("2026-07-17T12:00:01.000Z"),
        id: "point-2",
        senderUserId: "user-2",
      }),
    ];
    const liveRow = point({
      createdAt: new Date("2026-07-17T12:00:02.000Z"),
      id: "point-3",
      senderUserId: "user-1",
    });
    let coldDone = false;
    const { pollCalls, session } = createSession({
      getLatest: async () => {
        coldDone = true;
        return { points: coldRows };
      },
      poll: async () => ({ points: coldDone ? [liveRow] : [] }),
    });

    session.setActive(true);
    await session.tick();
    await session.tick();

    expect(pollCalls).toEqual([
      {
        cursor: {
          senderDeviceId: "device-user-2",
          updatedAt: new Date("2026-07-17T11:59:51.000Z"),
        },
        groupId: "group-1",
        limit: 100,
      },
    ]);
    expect(
      session.getLivePositions().find((position) => position.userId === "user-1")?.timestamp,
    ).toBe("2026-07-17T12:00:02.000Z");
  });

  test("starts known groups' polls alongside the group list so they share one request", async () => {
    const requests: string[] = [];
    const { session } = createSession({
      getLatest: async (groupId) => {
        requests.push(`latest:${groupId}`);
        return {
          points: [
            point({
              createdAt: new Date("2026-07-17T12:00:00.000Z"),
              id: `${groupId}-0`,
              senderUserId: "user-1",
            }),
          ],
        };
      },
      listGroups: async () => {
        requests.push("list");
        return [{ id: "group-1" }];
      },
      poll: async ({ groupId }) => {
        requests.push(`poll:${groupId}`);
        return { points: [] };
      },
    });

    session.setActive(true);
    await session.tick();
    requests.length = 0;

    const tick = session.tick();
    expect(requests).toEqual(["list", "poll:group-1"]);
    await tick;
  });

  test("polls a group that is new in the list in the same tick", async () => {
    let groups = [{ id: "group-1" }];
    const { getLatestCalls, pollCalls, session } = createSession({
      getLatest: async (groupId) => ({
        points: [
          point({
            createdAt: new Date("2026-07-17T12:00:00.000Z"),
            id: `${groupId}-0`,
            senderUserId: "user-1",
          }),
        ],
      }),
      listGroups: async () => groups,
    });

    session.setActive(true);
    await session.tick();
    groups = [{ id: "group-1" }, { id: "group-2" }];
    await session.tick();

    expect(getLatestCalls).toEqual(["group-1", "group-2"]);
    expect(pollCalls.map(({ groupId }) => groupId)).toEqual(["group-1"]);
  });

  test("loads a newly listed group in the same scheduled tick when the list is slow", async () => {
    let groups = [{ id: "group-1" }];
    const { getLatestCalls, scheduled, session, setNow, settle } = createSession({
      listGroups: async () => {
        if (groups.length > 1) {
          setNow(6_500);
        }
        return groups;
      },
    });
    const wakes = () => scheduled.filter(({ delayMs }) => delayMs !== REQUEST_TIMEOUT_MS);

    session.setActive(true);
    await session.tick();
    groups = [{ id: "group-1" }, { id: "group-2" }];
    setNow(5_000);
    wakes().at(-1)?.fn();
    await settle();

    expect(getLatestCalls).toEqual(["group-1", "group-1", "group-2"]);
    expect(wakes().at(-1)?.delayMs).toBe(3_500);
  });

  test("fetches the latest points instead of paging when a poll page is full", async () => {
    const coldRow = point({
      createdAt: new Date("2026-07-17T12:00:00.000Z"),
      id: "point-0",
      senderUserId: "user-1",
    });
    const latestRow = point({
      createdAt: new Date("2026-07-17T12:05:00.000Z"),
      id: "latest-1",
      senderUserId: "user-1",
    });
    const fullPage = Array.from({ length: 100 }, (_, index) =>
      point({
        createdAt: new Date(Date.UTC(2026, 6, 17, 12, 0, 1 + index)),
        id: `page-1-${index}`,
        senderUserId: "user-1",
      }),
    );
    const decrypted: string[] = [];
    let latest = coldRow;
    const { getLatestCalls, pollCalls, session } = createSession({
      decryptPoint: async ({ groupId, point: row }) => {
        decrypted.push(idOf(row));
        return {
          status: "ok",
          entry: liveEntry({
            serverUpdatedAt: row.updatedAt,
            sourceGroupId: groupId,
            timestamp: row.updatedAt.toISOString(),
            userId: row.senderUserId,
          }),
        };
      },
      getLatest: async () => ({ points: [latest] }),
      poll: async () => ({ points: pollCalls.length === 1 ? fullPage : [] }),
    });

    session.setActive(true);
    await session.tick();
    latest = latestRow;
    await session.tick();

    expect(getLatestCalls).toHaveLength(2);
    expect(decrypted).toEqual(["point-0", "latest-1"]);
    expect(session.getLivePositions()[0]?.timestamp).toBe("2026-07-17T12:05:00.000Z");

    await session.tick();
    expect(pollCalls[1]?.cursor?.updatedAt).toEqual(tenSecondsBefore(latestRow.updatedAt));
  });

  test("undecryptable points skip marker updates but still advance the cursor", async () => {
    const coldRow = point({
      createdAt: new Date("2026-07-17T12:00:00.000Z"),
      id: "point-0",
      senderUserId: "user-1",
    });
    const undecryptable = point({
      createdAt: new Date("2026-07-17T12:00:01.000Z"),
      id: "point-1",
      senderUserId: "user-2",
    });
    const later = point({
      createdAt: new Date("2026-07-17T12:00:02.000Z"),
      id: "point-2",
      senderUserId: "user-3",
    });
    let pollCount = 0;
    const { pollCalls, session } = createSession({
      decryptPoint: async ({ groupId, point: row }) => {
        if (idOf(row) === "point-1") {
          return { status: "undecryptable" };
        }
        return {
          status: "ok",
          entry: liveEntry({
            serverUpdatedAt: row.updatedAt,
            sourceGroupId: groupId,
            timestamp: row.updatedAt.toISOString(),
            userId: row.senderUserId,
          }),
        };
      },
      getLatest: async () => ({ points: [coldRow] }),
      poll: async () => {
        pollCount += 1;
        return { points: pollCount === 1 ? [undecryptable] : [later] };
      },
    });

    session.setActive(true);
    await session.tick();
    await session.tick();
    await session.tick();

    expect(
      session
        .getLivePositions()
        .map(({ userId }) => userId)
        .sort(),
    ).toEqual(["user-1", "user-3"]);
    expect(pollCalls[1]?.cursor).toEqual({
      senderDeviceId: "device-user-2",
      updatedAt: new Date("2026-07-17T11:59:51.000Z"),
    });
  });

  test("inactive sessions do not tick", async () => {
    const { getLatestCalls, session } = createSession({
      getLatest: async () => ({
        points: [
          point({
            createdAt: new Date("2026-07-17T12:00:00.000Z"),
            id: "point-1",
            senderUserId: "user-1",
          }),
        ],
      }),
    });

    await session.tick();
    expect(getLatestCalls).toEqual([]);

    session.setActive(true);
    await session.tick();
    session.setActive(false);
    getLatestCalls.length = 0;
    await session.tick();
    expect(getLatestCalls).toEqual([]);
  });

  test("network failures back off 5 → 10 → 20 → 40 → 60 and reset on success", async () => {
    let shouldFail = true;
    const { scheduled, session } = createSession({
      getLatest: async () => {
        if (shouldFail) {
          throw new Error("network");
        }
        return {
          points: [
            point({
              createdAt: new Date("2026-07-17T12:00:00.000Z"),
              id: "point-1",
              senderUserId: "user-1",
            }),
          ],
        };
      },
    });

    session.setActive(true);
    await session.tick();
    expect(scheduled.at(-1)?.delayMs).toBe(5_000);

    await session.tick();
    expect(scheduled.at(-1)?.delayMs).toBe(10_000);

    await session.tick();
    expect(scheduled.at(-1)?.delayMs).toBe(20_000);

    await session.tick();
    expect(scheduled.at(-1)?.delayMs).toBe(40_000);

    await session.tick();
    expect(scheduled.at(-1)?.delayMs).toBe(60_000);

    await session.tick();
    expect(scheduled.at(-1)?.delayMs).toBe(60_000);

    shouldFail = false;
    await session.tick();
    expect(scheduled.at(-1)?.delayMs).toBe(5_000);
  });

  test("backs off membership failures even when a group is already due", async () => {
    let fail = false;
    const { scheduled, session, setNow } = createSession({
      listGroups: async () => {
        if (fail) throw new Error("offline");
        return [{ id: "group-1" }];
      },
    });
    session.setActive(true);
    await session.tick();
    setNow(5_000);
    fail = true;
    await session.tick();
    expect(scheduled.at(-1)?.delayMs).toBe(5_000);
    await session.tick();
    expect(scheduled.at(-1)?.delayMs).toBe(10_000);
    fail = false;
    await session.tick();
    expect(scheduled.at(-1)?.delayMs).toBe(5_000);
  });

  test("every five minutes while live, getLatest reconcile runs alongside poll", async () => {
    const coldRow = point({
      createdAt: new Date("2026-07-17T12:00:00.000Z"),
      id: "point-0",
      senderUserId: "user-1",
    });
    const { getLatestCalls, pollCalls, session, setNow } = createSession({
      getLatest: async () => ({ points: [coldRow] }),
      poll: async () => ({ points: [] }),
    });

    session.setActive(true);
    await session.tick();
    expect(getLatestCalls).toEqual(["group-1"]);

    setNow(5 * 60_000 - 1);
    await session.tick();
    expect(getLatestCalls).toEqual(["group-1"]);
    expect(pollCalls).toHaveLength(1);

    setNow(5 * 60_000);
    const reconcileTick = session.tick();
    expect(getLatestCalls).toEqual(["group-1", "group-1"]);
    expect(pollCalls).toHaveLength(2);
    await reconcileTick;
  });

  test("a failed reconcile keeps the group busy until its poll finishes", async () => {
    let reconciling = false;
    let finishPoll: (() => void) | undefined;
    const { pollCalls, session, setNow } = createSession({
      getLatest: async () => {
        if (reconciling) throw new Error("offline");
        return {
          points: [
            point({
              createdAt: new Date("2026-07-17T12:00:00.000Z"),
              id: "point-0",
              senderUserId: "user-1",
            }),
          ],
        };
      },
      poll: () =>
        new Promise((resolve) => {
          finishPoll = () => resolve({ points: [] });
        }),
    });

    session.setActive(true);
    await session.tick();
    reconciling = true;
    setNow(5 * 60_000);
    const reconcileTick = session.tick();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const overlappingTick = session.tick();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(pollCalls).toHaveLength(1);
    finishPoll?.();
    await reconcileTick;
    await overlappingTick;
  });

  test("merges decryptable points across groups by senderUserId", async () => {
    const { session } = createSession({
      getLatest: async (groupId) => ({
        points: [
          point({
            createdAt: new Date(
              groupId === "group-1" ? "2026-07-17T12:00:00.000Z" : "2026-07-17T12:00:01.000Z",
            ),
            id: groupId,
            senderUserId: "user-1",
          }),
        ],
      }),
      listGroups: async () => [{ id: "group-1" }, { id: "group-2" }],
    });

    session.setActive(true);
    await session.tick();

    expect(session.getLivePositions()).toEqual([
      {
        battery: { charging: false, level: 80 },
        deviceId: "device-user-1",
        latitude: 51.5,
        longitude: -0.12,
        sourceGroupId: "group-2",
        speed: null,
        timestamp: "2026-07-17T12:00:01.000Z",
        userId: "user-1",
      },
    ]);
  });

  test("drops live positions whose source group is no longer in membership", async () => {
    let groups = [{ id: "group-1" }, { id: "group-2" }];
    const { session } = createSession({
      getLatest: async (groupId) => ({
        points: [
          point({
            createdAt: new Date("2026-07-17T12:00:00.000Z"),
            id: groupId,
            senderUserId: groupId === "group-1" ? "user-1" : "user-2",
          }),
        ],
      }),
      listGroups: async () => groups,
    });

    session.setActive(true);
    await session.tick();
    expect(
      session
        .getLivePositions()
        .map(({ userId }) => userId)
        .sort(),
    ).toEqual(["user-1", "user-2"]);

    groups = [{ id: "group-2" }];
    await session.tick();
    expect(session.getLivePositions()).toEqual([
      {
        battery: { charging: false, level: 80 },
        deviceId: "device-user-2",
        latitude: 51.5,
        longitude: -0.12,
        sourceGroupId: "group-2",
        speed: null,
        timestamp: "2026-07-17T12:00:00.000Z",
        userId: "user-2",
      },
    ]);
  });

  test("keeps a user's older position from a remaining group after the winning group leaves", async () => {
    let groups = [{ id: "group-1" }, { id: "group-2" }];
    const { session } = createSession({
      getLatest: async (groupId) => ({
        points: [
          point({
            createdAt: new Date(
              groupId === "group-1" ? "2026-07-17T12:00:00.000Z" : "2026-07-17T12:00:01.000Z",
            ),
            id: groupId,
            senderUserId: "user-1",
          }),
        ],
      }),
      listGroups: async () => groups,
      poll: async () => ({ points: [] }),
    });

    session.setActive(true);
    await session.tick();
    expect(session.getLivePositions()[0]?.sourceGroupId).toBe("group-2");

    groups = [{ id: "group-1" }];
    await session.tick();
    expect(session.getLivePositions()).toEqual([
      {
        battery: { charging: false, level: 80 },
        deviceId: "device-user-1",
        latitude: 51.5,
        longitude: -0.12,
        sourceGroupId: "group-1",
        speed: null,
        timestamp: "2026-07-17T12:00:00.000Z",
        userId: "user-1",
      },
    ]);
  });

  test("moves the cursor past a full page even when the latest points are older", async () => {
    const coldRow = point({
      createdAt: new Date("2026-07-17T12:00:00.000Z"),
      id: "point-0",
      senderUserId: "user-1",
    });
    const fullPage = Array.from({ length: 100 }, (_, index) =>
      point({
        createdAt: new Date(Date.UTC(2026, 6, 17, 12, 0, 1 + index)),
        id: `page-1-${index}`,
        senderUserId: "user-left",
      }),
    );
    const { pollCalls, session } = createSession({
      getLatest: async () => ({ points: [coldRow] }),
      poll: async () => ({ points: pollCalls.length === 1 ? fullPage : [] }),
    });

    session.setActive(true);
    await session.tick();
    await session.tick();
    await session.tick();

    expect(pollCalls[1]?.cursor?.updatedAt).toEqual(new Date(Date.UTC(2026, 6, 17, 12, 1, 30)));
  });

  test("stops catch-up when the session becomes inactive", async () => {
    const coldRow = point({
      createdAt: new Date("2026-07-17T12:00:00.000Z"),
      id: "point-0",
      senderUserId: "user-1",
    });
    const firstPoll = {
      resolve: null as null | ((value: { points: MapTrackingEncryptedPoint[] }) => void),
    };
    let pollCount = 0;
    const { session } = createSession({
      getLatest: async () => ({ points: [coldRow] }),
      poll: async () => {
        pollCount += 1;
        if (pollCount === 1) {
          return await new Promise<{ points: MapTrackingEncryptedPoint[] }>((resolve) => {
            firstPoll.resolve = resolve;
          });
        }
        return {
          points: Array.from({ length: 100 }, (_, index) =>
            point({
              createdAt: new Date(Date.UTC(2026, 6, 17, 12, 1, index)),
              id: `page-2-${index}`,
              senderUserId: "user-1",
            }),
          ),
        };
      },
    });

    session.setActive(true);
    await session.tick();
    const liveTickPromise = session.tick();
    for (let attempt = 0; attempt < 20 && pollCount === 0; attempt += 1) {
      await Promise.resolve();
    }
    expect(pollCount).toBe(1);
    session.setActive(false);
    firstPoll.resolve?.({
      points: Array.from({ length: 100 }, (_, index) =>
        point({
          createdAt: new Date(Date.UTC(2026, 6, 17, 12, 0, 1 + index)),
          id: `page-1-${index}`,
          senderUserId: "user-1",
        }),
      ),
    });
    await liveTickPromise;

    expect(pollCount).toBe(1);
  });

  test("a failing group does not slow the steady cadence of a healthy group", async () => {
    const coldByGroup: Record<string, MapTrackingEncryptedPoint> = {
      "group-fail": point({
        createdAt: new Date("2026-07-17T12:00:00.000Z"),
        id: "fail-0",
        senderUserId: "user-fail",
      }),
      "group-ok": point({
        createdAt: new Date("2026-07-17T12:00:00.000Z"),
        id: "ok-0",
        senderUserId: "user-ok",
      }),
    };
    const { pollCalls, scheduled, session, setNow } = createSession({
      getLatest: async (groupId) => {
        const row = coldByGroup[groupId];
        if (!row) {
          return { points: [] };
        }
        return { points: [row] };
      },
      listGroups: async () => [{ id: "group-fail" }, { id: "group-ok" }],
      poll: async ({ groupId }) => {
        if (groupId === "group-fail") {
          throw new Error("group-fail network");
        }
        return { points: [] };
      },
    });

    const flushScheduled = async () => {
      const pending = scheduled.splice(0, scheduled.length);
      for (const handle of pending) {
        handle.fn();
      }
      await Bun.sleep(0);
    };

    session.setActive(true);
    await session.tick();
    await session.tick();

    setNow(5_000);
    await flushScheduled();

    const failPollsAfterAlignedRetry = pollCalls.filter(
      (call) => call.groupId === "group-fail",
    ).length;
    const okPollsAfterAlignedRetry = pollCalls.filter((call) => call.groupId === "group-ok").length;
    expect(failPollsAfterAlignedRetry).toBe(2);
    expect(okPollsAfterAlignedRetry).toBe(2);

    setNow(10_000);
    await flushScheduled();

    expect(pollCalls.filter((call) => call.groupId === "group-ok").length).toBe(
      okPollsAfterAlignedRetry + 1,
    );
    expect(pollCalls.filter((call) => call.groupId === "group-fail").length).toBe(
      failPollsAfterAlignedRetry,
    );

    setNow(15_000);
    await flushScheduled();

    expect(pollCalls.filter((call) => call.groupId === "group-fail").length).toBe(
      failPollsAfterAlignedRetry + 1,
    );
  });

  test("polls groups whose polls finish at different times together on the next wake", async () => {
    const { getNow, pollCalls, scheduled, session, setNow, settle } = createSession({
      getLatest: async (groupId) => ({
        points: [
          point({
            createdAt: new Date("2026-07-17T12:00:00.000Z"),
            id: `${groupId}-0`,
            senderUserId: `user-${groupId}`,
          }),
        ],
      }),
      listGroups: async () => [{ id: "group-1" }, { id: "group-2" }],
      poll: async ({ groupId }) => {
        if (groupId === "group-2") {
          await settle();
          setNow(getNow() + 1_500);
        }
        return { points: [] };
      },
    });

    session.setActive(true);
    await session.tick();
    await session.tick();
    pollCalls.length = 0;

    setNow(5_000);
    scheduled.at(-1)?.fn();
    await settle();

    expect(pollCalls.map(({ groupId }) => groupId)).toEqual(["group-1", "group-2"]);
  });

  test("waits a full interval after a poll slower than the interval", async () => {
    const { getNow, scheduled, session, setNow } = createSession({
      getLatest: async () => ({
        points: [
          point({
            createdAt: new Date("2026-07-17T12:00:00.000Z"),
            id: "point-0",
            senderUserId: "user-1",
          }),
        ],
      }),
      poll: async () => {
        setNow(getNow() + 6_000);
        return { points: [] };
      },
    });

    session.setActive(true);
    await session.tick();
    await session.tick();

    expect(getNow()).toBe(6_000);
    expect(scheduled.at(-1)?.delayMs).toBe(5_000);
  });

  test("polls groups together again after failures that finish at slightly different times", async () => {
    let failing = false;
    const { getNow, pollCalls, scheduled, session, setNow, settle } = createSession({
      getLatest: async (groupId) => ({
        points: [
          point({
            createdAt: new Date("2026-07-17T12:00:00.000Z"),
            id: `${groupId}-0`,
            senderUserId: `user-${groupId}`,
          }),
        ],
      }),
      listGroups: async () => [{ id: "group-1" }, { id: "group-2" }],
      poll: async ({ groupId }) => {
        if (!failing) {
          return { points: [] };
        }
        if (groupId === "group-2") {
          await settle();
          setNow(getNow() + 5);
        }
        throw new Error("Server unreachable");
      },
    });

    session.setActive(true);
    await session.tick();
    failing = true;
    setNow(5_000);
    await session.tick();
    pollCalls.length = 0;

    failing = false;
    setNow(10_000);
    scheduled.at(-1)?.fn();
    await settle();

    expect(pollCalls.map(({ groupId }) => groupId)).toEqual(["group-1", "group-2"]);
  });

  test("failing group backoff resets to 5s after a successful poll", async () => {
    let shouldFail = true;
    const coldRow = point({
      createdAt: new Date("2026-07-17T12:00:00.000Z"),
      id: "point-0",
      senderUserId: "user-1",
    });
    const { pollCalls, scheduled, session, setNow } = createSession({
      getLatest: async () => ({ points: [coldRow] }),
      listGroups: async () => [{ id: "group-1" }, { id: "group-2" }],
      poll: async ({ groupId }) => {
        if (groupId === "group-1" && shouldFail) {
          throw new Error("network");
        }
        return { points: [] };
      },
    });

    const flushScheduled = async () => {
      const pending = scheduled.splice(0, scheduled.length);
      for (const handle of pending) {
        handle.fn();
      }
      await Bun.sleep(0);
    };

    session.setActive(true);
    await session.tick();
    await session.tick();

    setNow(5_000);
    await flushScheduled();

    const failPollsBeforeRecovery = pollCalls.filter((call) => call.groupId === "group-1").length;
    expect(failPollsBeforeRecovery).toBe(2);

    shouldFail = false;
    setNow(15_000);
    await flushScheduled();

    expect(pollCalls.filter((call) => call.groupId === "group-1").length).toBe(
      failPollsBeforeRecovery + 1,
    );
    expect(scheduled.at(-1)?.delayMs).toBe(5_000);
  });

  test("deactivation during listGroups prevents cold work from applying", async () => {
    const listGroups = {
      resolve: null as null | ((value: Array<{ id: string }>) => void),
    };
    const { getLatestCalls, session } = createSession({
      getLatest: async () => ({
        points: [
          point({
            createdAt: new Date("2026-07-17T12:00:00.000Z"),
            id: "point-1",
            senderUserId: "user-1",
          }),
        ],
      }),
      listGroups: async () =>
        await new Promise<Array<{ id: string }>>((resolve) => {
          listGroups.resolve = resolve;
        }),
    });

    session.setActive(true);
    const tickPromise = session.tick();
    await Promise.resolve();
    session.setActive(false);
    listGroups.resolve?.([{ id: "group-1" }]);
    await tickPromise;

    expect(getLatestCalls).toEqual([]);
    expect(session.getLivePositions()).toEqual([]);
  });

  test("deactivation during cold getLatest prevents decrypt and state updates", async () => {
    const getLatest = {
      resolve: null as null | ((value: { points: MapTrackingEncryptedPoint[] }) => void),
    };
    let decryptCalls = 0;
    const { session } = createSession({
      decryptPoint: async ({ groupId, point: row }) => {
        decryptCalls += 1;
        return {
          status: "ok",
          entry: liveEntry({
            serverUpdatedAt: row.updatedAt,
            sourceGroupId: groupId,
            timestamp: row.updatedAt.toISOString(),
            userId: row.senderUserId,
          }),
        };
      },
      getLatest: async () =>
        await new Promise<{ points: MapTrackingEncryptedPoint[] }>((resolve) => {
          getLatest.resolve = resolve;
        }),
    });

    session.setActive(true);
    const tickPromise = session.tick();
    await Promise.resolve();
    session.setActive(false);
    getLatest.resolve?.({
      points: [
        point({
          createdAt: new Date("2026-07-17T12:00:00.000Z"),
          id: "point-1",
          senderUserId: "user-1",
        }),
      ],
    });
    await tickPromise;

    expect(decryptCalls).toBe(0);
    expect(session.getLivePositions()).toEqual([]);
  });

  test("destroy during decrypt prevents live positions from repopulating", async () => {
    const decrypt = {
      resolve: null as null | ((value: { entry: LiveMapEntry; status: "ok" }) => void),
    };
    let decryptStarted = false;
    const { session } = createSession({
      decryptPoint: async () => {
        decryptStarted = true;
        return await new Promise<{ entry: LiveMapEntry; status: "ok" }>((resolve) => {
          decrypt.resolve = resolve;
        });
      },
      getLatest: async () => ({
        points: [
          point({
            createdAt: new Date("2026-07-17T12:00:00.000Z"),
            id: "point-1",
            senderUserId: "user-1",
          }),
        ],
      }),
    });

    session.setActive(true);
    const tickPromise = session.tick();
    for (let attempt = 0; attempt < 20 && !decryptStarted; attempt += 1) {
      await Promise.resolve();
    }
    expect(decryptStarted).toBe(true);

    session.destroy();
    decrypt.resolve?.({
      status: "ok",
      entry: liveEntry({
        serverUpdatedAt: new Date("2026-07-17T12:00:00.000Z"),
        sourceGroupId: "group-1",
        timestamp: "2026-07-17T12:00:00.000Z",
        userId: "user-1",
      }),
    });
    await tickPromise;

    expect(session.getLivePositions()).toEqual([]);
  });

  test("group removal ignores in-flight poll results for that group", async () => {
    let groups = [{ id: "group-1" }, { id: "group-2" }];
    const pollGroup1 = {
      resolve: null as null | ((value: { points: MapTrackingEncryptedPoint[] }) => void),
    };
    let group1PollStarted = false;
    let removedMembershipSeen = false;
    const { session, settle } = createSession({
      getLatest: async (groupId) => ({
        points: [
          point({
            createdAt: new Date("2026-07-17T12:00:00.000Z"),
            id: `${groupId}-0`,
            senderUserId: groupId === "group-1" ? "user-1" : "user-2",
          }),
        ],
      }),
      listGroups: async () => {
        if (groups.length === 1) {
          removedMembershipSeen = true;
        }
        return groups;
      },
      poll: async ({ groupId }) => {
        if (groupId === "group-1") {
          group1PollStarted = true;
          return await new Promise<{ points: MapTrackingEncryptedPoint[] }>((resolve) => {
            pollGroup1.resolve = resolve;
          });
        }
        return { points: [] };
      },
    });

    session.setActive(true);
    await session.tick();
    expect(
      session
        .getLivePositions()
        .map(({ userId }) => userId)
        .sort(),
    ).toEqual(["user-1", "user-2"]);

    const liveTickPromise = session.tick();
    for (let attempt = 0; attempt < 20 && !group1PollStarted; attempt += 1) {
      await Promise.resolve();
    }
    expect(group1PollStarted).toBe(true);
    await settle();

    groups = [{ id: "group-2" }];
    const membershipTick = session.tick();
    for (let attempt = 0; attempt < 40; attempt += 1) {
      await Promise.resolve();
      if (
        removedMembershipSeen &&
        session.getLivePositions().every((position) => position.userId !== "user-1")
      ) {
        break;
      }
    }
    expect(removedMembershipSeen).toBe(true);
    expect(
      session
        .getLivePositions()
        .map(({ userId }) => userId)
        .sort(),
    ).toEqual(["user-2"]);

    pollGroup1.resolve?.({
      points: [
        point({
          createdAt: new Date("2026-07-17T12:00:05.000Z"),
          id: "group-1-late",
          senderUserId: "user-1",
        }),
      ],
    });
    await liveTickPromise;
    await membershipTick;

    expect(
      session
        .getLivePositions()
        .map(({ userId }) => userId)
        .sort(),
    ).toEqual(["user-2"]);
  });

  test("resume after pause polls each group from where it left off", async () => {
    const { getLatestCalls, pollCalls, session } = createSession({
      getLatest: async (groupId) => ({
        points: [
          point({
            createdAt: new Date("2026-07-17T12:00:00.000Z"),
            id: `${groupId}-0`,
            senderUserId: `user-${groupId}`,
          }),
        ],
      }),
      listGroups: async () => [{ id: "group-1" }, { id: "group-2" }],
      poll: async ({ groupId }) => ({
        points:
          groupId === "group-1"
            ? [
                point({
                  createdAt: new Date("2026-07-17T12:03:00.000Z"),
                  id: "group-1-1",
                  senderUserId: "user-group-1",
                }),
              ]
            : [],
      }),
    });

    session.setActive(true);
    await session.tick();
    getLatestCalls.length = 0;

    session.setActive(false);
    session.setActive(true);
    await session.tick();

    expect(getLatestCalls).toEqual([]);
    expect(
      pollCalls.map(({ cursor, groupId }) => [groupId, cursor?.senderDeviceId]).sort(),
    ).toEqual([
      ["group-1", "device-user-group-1"],
      ["group-2", "device-user-group-2"],
    ]);
    expect(
      session.getLivePositions().find(({ userId }) => userId === "user-group-1")?.timestamp,
    ).toBe("2026-07-17T12:03:00.000Z");
  });

  test("ignores a request from before its group was removed and added again", async () => {
    let groups = [{ id: "group-1" }];
    const pendingLatest: Array<() => void> = [];
    const { getLatestCalls, pollCalls, session, settle } = createSession({
      getLatest: (groupId) =>
        new Promise((resolve) => {
          pendingLatest.push(() =>
            resolve({
              points: [
                point({
                  createdAt: new Date("2026-07-17T12:00:00.000Z"),
                  id: `${groupId}-${pendingLatest.length}`,
                  senderUserId: "user-1",
                }),
              ],
            }),
          );
        }),
      listGroups: async () => groups,
    });

    session.setActive(true);
    await settle();
    groups = [];
    void session.tick();
    await settle();
    groups = [{ id: "group-1" }];
    void session.tick();
    await settle();

    pendingLatest[0]?.();
    await settle();
    expect(session.getLivePositions()).toEqual([]);

    void session.tick();
    await settle();
    expect(getLatestCalls).toEqual(["group-1", "group-1"]);
    expect(pollCalls).toEqual([]);
  });

  test("clears epoch keys for removed groups and on destroy", async () => {
    const cleared: Array<string | undefined> = [];
    const coldRow = point({
      createdAt: new Date("2026-07-17T12:00:00.000Z"),
      id: "point-0",
      senderUserId: "user-1",
    });
    let groups = [{ id: "group-1" }, { id: "group-2" }];
    const { session } = createSession({
      clearEpochKeys: (groupId) => {
        cleared.push(groupId);
      },
      getLatest: async () => ({ points: [coldRow] }),
      listGroups: async () => groups,
    });

    session.setActive(true);
    await session.tick();

    groups = [{ id: "group-1" }];
    await session.tick();
    expect(cleared).toEqual(["group-2"]);

    session.destroy();
    expect(cleared).toEqual(["group-2", undefined]);
  });
});

describe("createMapTrackingSession status", () => {
  test("starts loading and marks the membership and group loaded after the first fetch", async () => {
    const { session } = createSession();
    expect(session.getStatus()).toEqual({
      connection: "ok",
      groups: {},
      membership: "loading",
      undecryptable: [],
    });

    session.setActive(true);
    await session.tick();

    expect(session.getStatus()).toEqual({
      connection: "ok",
      groups: { "group-1": "loaded" },
      membership: "loaded",
      undecryptable: [],
    });
  });

  test("marks a group failed when its first fetch errors, then loaded once it recovers", async () => {
    let fail = true;
    const { session } = createSession({
      getLatest: async () => {
        if (fail) throw new Error("offline");
        return { points: [] };
      },
    });

    session.setActive(true);
    await session.tick();
    expect(session.getStatus().groups).toEqual({ "group-1": "failed" });

    fail = false;
    await session.tick();
    expect(session.getStatus().groups).toEqual({ "group-1": "loaded" });
  });

  test("keeps a loaded group loaded when a later fetch fails", async () => {
    let fail = false;
    const { session } = createSession({
      getLatest: async () => {
        if (fail) throw new Error("offline");
        return { points: [] };
      },
    });

    session.setActive(true);
    await session.tick();
    fail = true;
    await session.tick();

    expect(session.getStatus().groups).toEqual({ "group-1": "loaded" });
  });

  test("marks membership failed when the group list can't be fetched", async () => {
    const { session } = createSession({
      listGroups: async () => {
        throw new Error("offline");
      },
    });

    session.setActive(true);
    await session.tick();

    expect(session.getStatus().membership).toBe("failed");
    expect(session.getStatus().connection).toBe("failing");
  });

  test("flags the connection when fetches start failing after a successful load and clears it once a tick succeeds", async () => {
    let offline = false;
    const { session } = createSession({
      getLatest: async () => {
        if (offline) throw new Error("offline");
        return { points: [] };
      },
    });
    const seen: string[] = [];
    session.subscribe(() => {
      seen.push(session.getStatus().connection);
    });

    session.setActive(true);
    await session.tick();
    expect(session.getStatus().connection).toBe("ok");

    offline = true;
    await session.tick();
    expect(session.getStatus()).toMatchObject({
      connection: "failing",
      groups: { "group-1": "loaded" },
    });

    offline = false;
    await session.tick();
    expect(session.getStatus().connection).toBe("ok");
    expect(seen.slice(-2)).toEqual(["failing", "ok"]);
  });

  test("flags the connection when the group list fails after it loaded once", async () => {
    let offline = false;
    const { session } = createSession({
      listGroups: async () => {
        if (offline) throw new Error("offline");
        return [{ id: "group-1" }];
      },
    });

    session.setActive(true);
    await session.tick();
    offline = true;
    await session.tick();
    expect(session.getStatus()).toMatchObject({ connection: "failing", membership: "loaded" });

    offline = false;
    await session.tick();
    expect(session.getStatus().connection).toBe("ok");
  });

  test("gives up on a latest fetch the server never answers, backs off, and recovers once it answers", async () => {
    let hanging = false;
    const signals: AbortSignal[] = [];
    const { scheduled, session, timeOutPendingRequests } = createSession({
      getLatest: async (_groupId, signal) => {
        signals.push(signal);
        return hanging ? new Promise(() => {}) : { points: [] };
      },
    });

    session.setActive(true);
    await session.tick();
    expect(session.getStatus().connection).toBe("ok");
    expect(signals[0]?.aborted).toBe(false);

    hanging = true;
    const stuckTick = session.tick();
    await timeOutPendingRequests();
    await stuckTick;

    expect(signals[0]?.aborted).toBe(false);
    expect(signals[1]?.aborted).toBe(true);
    expect(session.getStatus().connection).toBe("failing");
    expect(scheduled.at(-1)?.delayMs).toBe(5_000);

    hanging = false;
    await session.tick();
    expect(session.getStatus().connection).toBe("ok");
  });

  test("gives up on a poll the server never answers so the tick still finishes the other group", async () => {
    const row = (id: string, senderUserId: string, createdAt: string) =>
      point({ createdAt: new Date(createdAt), id, senderUserId });
    let pollHangs = false;
    let group2Point = row("point-2", "user-2", "2026-07-17T12:00:00.000Z");
    const { session, timeOutPendingRequests } = createSession({
      getLatest: async (groupId) => ({
        points: [
          groupId === "group-1"
            ? row("point-1", "user-1", "2026-07-17T12:00:00.000Z")
            : group2Point,
        ],
      }),
      listGroups: async () => [{ id: "group-1" }, { id: "group-2" }],
      poll: async ({ groupId }) => {
        if (groupId === "group-1" && pollHangs) {
          return new Promise(() => {});
        }
        return { points: groupId === "group-2" ? [group2Point] : [] };
      },
    });

    session.setActive(true);
    await session.tick();

    pollHangs = true;
    group2Point = row("point-3", "user-2", "2026-07-17T12:01:00.000Z");
    const stuckTick = session.tick();
    await timeOutPendingRequests();
    await stuckTick;

    expect(session.getStatus()).toMatchObject({
      connection: "failing",
      groups: { "group-1": "loaded", "group-2": "loaded" },
    });
    expect(session.getLivePositions().find(({ userId }) => userId === "user-2")?.timestamp).toBe(
      "2026-07-17T12:01:00.000Z",
    );
  });

  test("gives up on a group list the server never answers and recovers once it answers", async () => {
    let hanging = false;
    const { session, timeOutPendingRequests } = createSession({
      listGroups: async () => (hanging ? new Promise(() => {}) : [{ id: "group-1" }]),
    });

    session.setActive(true);
    await session.tick();

    hanging = true;
    const stuckTick = session.tick();
    await timeOutPendingRequests();
    await stuckTick;
    expect(session.getStatus()).toMatchObject({ connection: "failing", membership: "loaded" });

    hanging = false;
    await session.tick();
    expect(session.getStatus().connection).toBe("ok");
  });

  test("aborts a hung request when the session goes inactive and refetches straight away on return", async () => {
    let hanging = true;
    const signals: AbortSignal[] = [];
    const { getLatestCalls, session } = createSession({
      getLatest: async (_groupId, signal) => {
        signals.push(signal);
        return hanging ? new Promise(() => {}) : { points: [] };
      },
    });

    session.setActive(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(getLatestCalls).toEqual(["group-1"]);

    session.setActive(false);
    expect(signals[0]?.aborted).toBe(true);

    hanging = false;
    session.setActive(true);
    await session.tick();

    expect(getLatestCalls).toEqual(["group-1", "group-1"]);
    expect(signals.at(-1)?.aborted).toBe(false);
    expect(session.getStatus()).toMatchObject({
      connection: "ok",
      groups: { "group-1": "loaded" },
      membership: "loaded",
    });
  });

  test("does not report a group list aborted by going inactive as a failure", async () => {
    let hanging = true;
    const connections: string[] = [];
    const { session } = createSession({
      listGroups: async () => (hanging ? new Promise(() => {}) : [{ id: "group-1" }]),
    });
    session.subscribe(() => connections.push(session.getStatus().connection));

    session.setActive(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    session.setActive(false);
    hanging = false;
    session.setActive(true);
    await session.tick();

    expect(connections).not.toContain("failing");
    expect(session.getStatus()).toMatchObject({ connection: "ok", membership: "loaded" });
  });

  test("aborts a hung request when the session is destroyed", async () => {
    const signals: AbortSignal[] = [];
    const { session } = createSession({
      getLatest: async (_groupId, signal) => {
        signals.push(signal);
        return new Promise(() => {});
      },
    });

    session.setActive(true);
    const stuckTick = session.tick();
    await new Promise((resolve) => setTimeout(resolve, 0));

    session.destroy();
    await stuckTick;
    expect(signals[0]?.aborted).toBe(true);
  });

  test("stays failing while any one group's latest fetch failed", async () => {
    let failing = new Set(["group-1", "group-2"]);
    const { session } = createSession({
      getLatest: async (groupId) => {
        if (failing.has(groupId)) throw new Error("offline");
        return { points: [] };
      },
      listGroups: async () => [{ id: "group-1" }, { id: "group-2" }],
    });

    session.setActive(true);
    await session.tick();
    failing = new Set(["group-2"]);
    await session.tick();
    expect(session.getStatus().connection).toBe("failing");

    failing = new Set();
    await session.tick();
    expect(session.getStatus().connection).toBe("ok");
  });

  test("records senders whose latest point can't be decrypted and clears them once one decrypts", async () => {
    let readable = false;
    const { session } = createSession({
      getLatest: async () => ({
        points: [
          point({
            createdAt: new Date("2026-07-17T12:00:00.000Z"),
            id: "point-1",
            senderUserId: "user-1",
          }),
        ],
      }),
      poll: async () =>
        readable
          ? {
              points: [
                point({
                  createdAt: new Date("2026-07-17T12:01:00.000Z"),
                  id: "point-2",
                  senderUserId: "user-1",
                }),
              ],
            }
          : { points: [] },
      decryptPoint: async ({ groupId, point: row }) =>
        readable
          ? {
              status: "ok",
              entry: liveEntry({
                deviceId: row.senderDeviceId,
                serverUpdatedAt: row.updatedAt,
                sourceGroupId: groupId,
                timestamp: row.updatedAt.toISOString(),
                userId: row.senderUserId,
              }),
            }
          : { status: "undecryptable" },
    });
    let notifications = 0;
    session.subscribe(() => {
      notifications += 1;
    });

    session.setActive(true);
    await session.tick();
    expect(session.getStatus().undecryptable).toEqual([
      { deviceId: "device-user-1", groupId: "group-1", userId: "user-1" },
    ]);
    expect(notifications).toBeGreaterThan(0);

    readable = true;
    await session.tick();
    expect(session.getStatus().undecryptable).toEqual([]);
  });

  test("forgets the status of groups the user has left", async () => {
    let groups = [{ id: "group-1" }, { id: "group-2" }];
    const { session } = createSession({
      decryptPoint: async () => ({ status: "undecryptable" }),
      getLatest: async (groupId) => ({
        points: [
          point({
            createdAt: new Date("2026-07-17T12:00:00.000Z"),
            id: `point-${groupId}`,
            senderUserId: "user-1",
          }),
        ],
      }),
      listGroups: async () => groups,
    });

    session.setActive(true);
    await session.tick();
    groups = [{ id: "group-2" }];
    await session.tick();

    expect(session.getStatus()).toEqual({
      connection: "ok",
      groups: { "group-2": "loaded" },
      membership: "loaded",
      undecryptable: [{ deviceId: "device-user-1", groupId: "group-2", userId: "user-1" }],
    });
  });

  test("keeps each device of a user and marks only the unreadable device", async () => {
    const { session } = createSession({
      getLatest: async () => ({
        points: [
          point({
            createdAt: new Date("2026-07-17T12:00:00.000Z"),
            id: "phone-point",
            senderDeviceId: "phone",
            senderUserId: "user-1",
          }),
          point({
            createdAt: new Date("2026-07-17T12:01:00.000Z"),
            id: "tablet-point",
            senderDeviceId: "tablet",
            senderUserId: "user-1",
          }),
          point({
            createdAt: new Date("2026-07-17T12:02:00.000Z"),
            id: "watch-point",
            senderDeviceId: "watch",
            senderUserId: "user-1",
          }),
        ],
      }),
      decryptPoint: async ({ groupId, point: row }) =>
        row.senderDeviceId === "watch"
          ? { status: "undecryptable" }
          : {
              status: "ok",
              entry: liveEntry({
                deviceId: row.senderDeviceId,
                serverUpdatedAt: row.updatedAt,
                sourceGroupId: groupId,
                timestamp: row.updatedAt.toISOString(),
                userId: row.senderUserId,
              }),
            },
    });

    session.setActive(true);
    await session.tick();

    expect(
      session
        .getLivePositions()
        .map(({ deviceId, timestamp, userId }) => ({ deviceId, timestamp, userId })),
    ).toEqual([
      { deviceId: "phone", timestamp: "2026-07-17T12:00:00.000Z", userId: "user-1" },
      { deviceId: "tablet", timestamp: "2026-07-17T12:01:00.000Z", userId: "user-1" },
    ]);
    expect(session.getStatus().undecryptable).toEqual([
      { deviceId: "watch", groupId: "group-1", userId: "user-1" },
    ]);
  });
});

describe("createMapTrackingSession removed devices", () => {
  const quietPoint = point({
    createdAt: new Date("2026-05-01T08:00:00.000Z"),
    id: "quiet-point",
    senderDeviceId: "quiet",
    senderUserId: "user-1",
  });
  const removedPoint = point({
    createdAt: new Date("2026-07-17T12:00:00.000Z"),
    id: "removed-point",
    senderDeviceId: "removed",
    senderUserId: "user-1",
  });
  const deviceIds = (session: ReturnType<typeof createMapTrackingSession>) =>
    session
      .getLivePositions()
      .map(({ deviceId }) => deviceId)
      .sort();

  test("the five-minute reconcile drops devices the server no longer lists and keeps quiet ones", async () => {
    let latest = [quietPoint, removedPoint];
    const { session, setNow } = createSession({ getLatest: async () => ({ points: latest }) });

    session.setActive(true);
    await session.tick();
    expect(deviceIds(session)).toEqual(["quiet", "removed"]);

    latest = [quietPoint];
    setNow(5 * 60_000);
    await session.tick();

    expect(deviceIds(session)).toEqual(["quiet"]);
  });

  test("a reconcile with no points left clears the group's pins", async () => {
    let latest = [removedPoint];
    const { session, setNow } = createSession({ getLatest: async () => ({ points: latest }) });

    session.setActive(true);
    await session.tick();
    latest = [];
    setNow(5 * 60_000);
    await session.tick();

    expect(deviceIds(session)).toEqual([]);
  });

  test("keeps a device whose first point arrives by poll while the reconcile is in flight", async () => {
    let releaseLatest: (() => void) | null = null;
    let latestCalls = 0;
    const newPoint = point({
      createdAt: new Date("2026-07-17T12:05:00.000Z"),
      id: "new-point",
      senderDeviceId: "new",
      senderUserId: "user-2",
    });
    const { session, setNow, settle } = createSession({
      getLatest: async () => {
        latestCalls += 1;
        if (latestCalls === 1) return { points: [quietPoint] };
        await new Promise<void>((resolve) => {
          releaseLatest = resolve;
        });
        return { points: [quietPoint] };
      },
      poll: async () => ({ points: latestCalls > 1 ? [newPoint] : [] }),
    });

    session.setActive(true);
    await session.tick();
    setNow(5 * 60_000);
    const reconcile = session.tick();
    await settle();
    await settle();
    expect(deviceIds(session)).toEqual(["new", "quiet"]);
    releaseLatest!();
    await reconcile;

    expect(deviceIds(session)).toEqual(["new", "quiet"]);
  });

  test("forgets an unreadable device once the server no longer lists it", async () => {
    let latest = [quietPoint, removedPoint];
    const { session, setNow } = createSession({
      decryptPoint: async ({ groupId, point: row }) =>
        row.senderDeviceId === "removed"
          ? { status: "undecryptable" }
          : {
              status: "ok",
              entry: liveEntry({
                deviceId: row.senderDeviceId,
                serverUpdatedAt: row.updatedAt,
                sourceGroupId: groupId,
                timestamp: row.updatedAt.toISOString(),
                userId: row.senderUserId,
              }),
            },
      getLatest: async () => ({ points: latest }),
    });

    session.setActive(true);
    await session.tick();
    expect(session.getStatus().undecryptable).toHaveLength(1);

    latest = [quietPoint];
    setNow(5 * 60_000);
    await session.tick();

    expect(session.getStatus().undecryptable).toEqual([]);
  });

  test("drops devices missing from the group's active device list without a request", async () => {
    const { getLatestCalls, pollCalls, session } = createSession({
      decryptPoint: async ({ groupId, point: row }) =>
        row.senderDeviceId === "unreadable"
          ? { status: "undecryptable" }
          : {
              status: "ok",
              entry: liveEntry({
                deviceId: row.senderDeviceId,
                serverUpdatedAt: row.updatedAt,
                sourceGroupId: groupId,
                timestamp: row.updatedAt.toISOString(),
                userId: row.senderUserId,
              }),
            },
      getLatest: async () => ({
        points: [
          quietPoint,
          removedPoint,
          point({
            createdAt: new Date("2026-07-17T12:00:00.000Z"),
            id: "unreadable-point",
            senderDeviceId: "unreadable",
            senderUserId: "user-2",
          }),
        ],
      }),
    });
    let notifications = 0;
    session.subscribe(() => {
      notifications += 1;
    });

    session.setActive(true);
    await session.tick();
    const requests = getLatestCalls.length + pollCalls.length;
    notifications = 0;

    session.dropRemovedDevices({ activeDeviceIds: new Set(["quiet"]), groupId: "group-1" });

    expect(deviceIds(session)).toEqual(["quiet"]);
    expect(session.getStatus().undecryptable).toEqual([]);
    expect(notifications).toBe(1);
    expect(getLatestCalls.length + pollCalls.length).toBe(requests);

    session.dropRemovedDevices({ activeDeviceIds: new Set(["quiet"]), groupId: "group-1" });
    expect(notifications).toBe(1);
  });
});

describe("createMapTrackingSession poll overlap", () => {
  const latestPointTable = () => {
    const rows = new Map<string, MapTrackingEncryptedPoint>();
    const ordered = () =>
      [...rows.values()].sort((a, b) => (isCursorAfter(a, b) ? 1 : isCursorAfter(b, a) ? -1 : 0));
    const getLatest: MapTrackingDeps["getLatest"] = async () => ({ points: ordered() });
    const poll: MapTrackingDeps["poll"] = async ({ cursor, limit }) => {
      const page = ordered()
        .filter((row) => !cursor || isCursorAfter(row, cursor))
        .slice(0, limit);
      const last = page.at(-1);
      return {
        points: page,
        cursor: last ? { senderDeviceId: last.senderDeviceId, updatedAt: last.updatedAt } : null,
        hasMore: page.length === limit,
      };
    };
    return {
      commit: (row: MapTrackingEncryptedPoint) => rows.set(row.senderDeviceId, row),
      getLatest,
      poll,
    };
  };

  test("picks up an upload that commits after a later one with an earlier updatedAt", async () => {
    const table = latestPointTable();
    table.commit(
      point({ createdAt: new Date("2026-07-17T12:00:00Z"), id: "a-0", senderUserId: "a" }),
    );
    table.commit(
      point({ createdAt: new Date("2026-07-17T12:00:00Z"), id: "b-0", senderUserId: "b" }),
    );
    const { pollCalls, session } = createSession({
      getLatest: table.getLatest,
      poll: table.poll,
    });
    const timestampOf = (userId: string) =>
      session.getLivePositions().find((position) => position.userId === userId)?.timestamp;

    session.setActive(true);
    await session.tick();
    table.commit(
      point({ createdAt: new Date("2026-07-17T12:00:03Z"), id: "b-1", senderUserId: "b" }),
    );
    await session.tick();
    expect(timestampOf("b")).toBe("2026-07-17T12:00:03.000Z");

    table.commit(
      point({ createdAt: new Date("2026-07-17T12:00:01Z"), id: "a-1", senderUserId: "a" }),
    );
    await session.tick();
    await session.tick();

    expect(timestampOf("a")).toBe("2026-07-17T12:00:01.000Z");
    expect(pollCalls.map(({ cursor }) => cursor)).toEqual([
      { senderDeviceId: "device-b", updatedAt: new Date("2026-07-17T11:59:50Z") },
      { senderDeviceId: "device-b", updatedAt: new Date("2026-07-17T11:59:53Z") },
      { senderDeviceId: "device-b", updatedAt: new Date("2026-07-17T11:59:53Z") },
    ]);
  });

  test("makes one request per round when more rows than the limit fall in the overlap", async () => {
    const table = latestPointTable();
    const startedAt = Date.parse("2026-07-17T12:00:00Z");
    for (let index = 0; index < 150; index += 1) {
      table.commit(
        point({
          createdAt: new Date(startedAt),
          id: `row-${index}`,
          senderUserId: `user-${String(index).padStart(3, "0")}`,
        }),
      );
    }
    const { getLatestCalls, pollCalls, session } = createSession({
      getLatest: table.getLatest,
      poll: table.poll,
    });

    session.setActive(true);
    await session.tick();
    await session.tick();
    expect(pollCalls).toHaveLength(1);
    expect(getLatestCalls).toHaveLength(2);

    table.commit(
      point({ createdAt: new Date(startedAt + 20_000), id: "moved", senderUserId: "user-000" }),
    );
    await session.tick();
    await session.tick();

    expect(pollCalls.map(({ cursor }) => cursor?.updatedAt)).toEqual([
      new Date(startedAt - 10_000),
      new Date(startedAt - 10_000),
      new Date(startedAt + 10_000),
    ]);
    expect(getLatestCalls).toHaveLength(3);
    expect(session.getLivePositions()).toHaveLength(150);
    expect(
      session.getLivePositions().find((position) => position.userId === "user-000")?.timestamp,
    ).toBe("2026-07-17T12:00:20.000Z");
  });

  test("repeated rows leave pins, unreadable senders and listeners untouched", async () => {
    const table = latestPointTable();
    table.commit(
      point({ createdAt: new Date("2026-07-17T12:00:00Z"), id: "ok", senderUserId: "ok" }),
    );
    table.commit(
      point({ createdAt: new Date("2026-07-17T12:00:01Z"), id: "bad", senderUserId: "bad" }),
    );
    const decrypted: string[] = [];
    const { session } = createSession({
      decryptPoint: async ({ groupId, point: row }) => {
        decrypted.push(idOf(row));
        if (idOf(row) === "bad") return { status: "undecryptable" };
        return {
          status: "ok",
          entry: liveEntry({
            serverUpdatedAt: row.updatedAt,
            sourceGroupId: groupId,
            timestamp: row.updatedAt.toISOString(),
            userId: row.senderUserId,
          }),
        };
      },
      getLatest: table.getLatest,
      poll: table.poll,
    });

    session.setActive(true);
    await session.tick();
    const status = session.getStatus();
    const positions = session.getLivePositions();
    let notifications = 0;
    session.subscribe(() => {
      notifications += 1;
    });
    await session.tick();
    await session.tick();

    expect(decrypted).toEqual(["ok", "bad", "ok", "bad", "ok", "bad"]);
    expect(notifications).toBe(0);
    expect(session.getStatus()).toBe(status);
    expect(status.undecryptable).toEqual([
      { deviceId: "device-bad", groupId: "group-1", userId: "bad" },
    ]);
    expect(session.getLivePositions()).toEqual(positions);
  });
});

describe("paused map devices", () => {
  test("tells listeners about sharing when it first loads and when it changes, not on every poll", async () => {
    let paused = false;
    const latest = point({
      createdAt: new Date("2026-11-12T10:00:00Z"),
      id: "phone",
      senderDeviceId: "phone",
      senderUserId: "alex",
    });
    const sharing = () => [
      { deviceId: "phone", userId: "alex", paused, revisionPrefix: paused ? "s0.1:" : "" },
    ];
    const { session, setNow, settle } = createSession({
      getLatest: async () => ({ points: [latest], sharing: sharing() }),
      poll: async () => ({ points: [], sharing: sharing() }),
    });
    let notifications = 0;
    const seen: (boolean | undefined)[] = [];
    session.subscribe(() => {
      notifications += 1;
      seen.push(session.getStatus().sharing?.[0]?.paused);
    });
    const tickAt = async (now: number) => {
      setNow(now);
      await session.tick();
    };

    session.setActive(true);
    await settle();
    expect(seen).toContain(false);
    expect(session.getStatus().groups).toEqual({ "group-1": "loaded" });

    notifications = 0;
    await tickAt(5_000);
    await tickAt(10_000);
    await tickAt(6 * 60_000);
    expect(notifications).toBe(0);

    paused = true;
    await tickAt(6 * 60_000 + 5_000);
    expect(notifications).toBe(1);
    expect(session.getStatus().sharing?.[0]?.paused).toBe(true);
    expect(session.getLivePositions()).toEqual([]);
    session.destroy();
  });

  test("removes cached tablet pins on an empty poll and rejects older sharing snapshots", async () => {
    const old = point({
      createdAt: new Date("2026-11-12T10:00:00Z"),
      id: "old",
      senderDeviceId: "tablet",
      senderUserId: "alex",
    });
    const resumedAt = new Date("2026-11-12T12:00:00Z");
    let sharing = [
      {
        deviceId: "tablet",
        userId: "alex",
        paused: false,
        revisionPrefix: "",
      },
    ];
    let points: MapTrackingEncryptedPoint[] = [];
    const { session } = createSession({
      getLatest: async () => ({ points: [old], sharing }),
      poll: async () => ({ points, sharing }),
      decryptPoint: async ({ groupId, point: row }) => ({
        status: "ok",
        entry: liveEntry({
          deviceId: row.senderDeviceId,
          userId: row.senderUserId,
          sourceGroupId: groupId,
          serverUpdatedAt: row.updatedAt,
          timestamp: idOf(row) === "old" ? "2030-01-01T00:00:00.000Z" : row.updatedAt.toISOString(),
        }),
      }),
    });
    session.setActive(true);
    await session.tick();
    expect(session.getLivePositions()).toHaveLength(1);
    sharing = [{ ...sharing[0]!, paused: true, revisionPrefix: "s0.1:" }];
    await session.tick();
    expect(session.getLivePositions()).toEqual([]);
    expect(session.getStatus().sharing?.[0]?.paused).toBe(true);
    sharing = [{ ...sharing[0]!, paused: false, revisionPrefix: "" }];
    await session.tick();
    expect(session.getLivePositions()).toEqual([]);
    sharing = [{ ...sharing[0]!, paused: false, revisionPrefix: "s0.2:" }];
    await session.tick();
    expect(session.getLivePositions()).toEqual([]);
    points = [
      point({
        createdAt: new Date(resumedAt.getTime() + 1),
        id: "fresh",
        senderDeviceId: "tablet",
        senderUserId: "alex",
      }),
    ];
    points[0]!.revisionPrefix = "s0.2:";
    await session.tick();
    expect(session.getLivePositions()).toHaveLength(1);
    expect(session.getLivePositions()[0]?.timestamp).toBe(points[0]!.updatedAt.toISOString());
    session.destroy();
  });

  test("a revision change forgets an unreadable point from before it", async () => {
    let sharing = [{ deviceId: "tablet", userId: "alex", paused: false, revisionPrefix: "" }];
    const { session } = createSession({
      getLatest: async () => ({
        points: [
          point({
            createdAt: new Date("2026-11-12T10:00:00Z"),
            id: "unreadable",
            senderDeviceId: "tablet",
            senderUserId: "alex",
          }),
        ],
        sharing,
      }),
      poll: async () => ({ points: [], sharing }),
      decryptPoint: async () => ({ status: "undecryptable" }),
    });
    session.setActive(true);
    await session.tick();
    expect(session.getStatus().undecryptable).toEqual([
      { deviceId: "tablet", groupId: "group-1", userId: "alex" },
    ]);
    sharing = [{ ...sharing[0]!, revisionPrefix: "s0.2:" }];
    await session.tick();
    expect(session.getStatus().undecryptable).toEqual([]);
    session.destroy();
  });

  test("shows a resumed sender with a slow clock but never its pin from before the pause", async () => {
    const sharing = [
      {
        deviceId: "tablet",
        userId: "alex",
        paused: false,
        revisionPrefix: "s0.2:",
      },
    ];
    const beforePause = point({
      createdAt: new Date("2026-11-12T11:00:00Z"),
      id: "before-pause",
      senderDeviceId: "tablet",
      senderUserId: "alex",
    });
    beforePause.revisionPrefix = "s0.1:";
    const slowClock = point({
      createdAt: new Date("2026-11-12T12:00:05Z"),
      id: "slow-clock",
      senderDeviceId: "tablet",
      senderUserId: "alex",
    });
    slowClock.revisionPrefix = "s0.2:";
    const livePositionsFrom = async (latest: MapTrackingEncryptedPoint[]) => {
      const { session } = createSession({
        getLatest: async () => ({ points: latest, sharing }),
        poll: async () => ({ points: [], sharing }),
        decryptPoint: async ({ groupId, point: row }) => ({
          status: "ok",
          entry: liveEntry({
            deviceId: row.senderDeviceId,
            userId: row.senderUserId,
            sourceGroupId: groupId,
            serverUpdatedAt: row.updatedAt,
            timestamp:
              idOf(row) === "before-pause"
                ? "2030-01-01T00:00:00.000Z"
                : "2026-11-12T11:50:00.000Z",
          }),
        }),
      });
      session.setActive(true);
      await session.tick();
      const positions = session.getLivePositions().map((location) => location.deviceId);
      session.destroy();
      return positions;
    };
    expect(await livePositionsFrom([beforePause])).toEqual([]);
    expect(await livePositionsFrom([slowClock])).toEqual(["tablet"]);
  });

  test("advances past discarded points even when a page has no visible locations", async () => {
    const initial = point({
      createdAt: new Date("2026-11-12T10:00:00Z"),
      id: "first",
      senderUserId: "alex",
    });
    const cursor = { senderDeviceId: "discarded", updatedAt: new Date("2026-11-12T11:00:00Z") };
    const { session, pollCalls } = createSession({
      getLatest: async () => ({ points: [initial] }),
      poll: async () => ({ points: [], cursor }),
    });
    session.setActive(true);
    await session.tick();
    await session.tick();
    await session.tick();
    expect(pollCalls.at(-1)?.cursor).toEqual({
      ...cursor,
      updatedAt: tenSecondsBefore(cursor.updatedAt),
    });
    session.destroy();
  });
});

test("does not commit an earlier decrypted pin after another group reports a resume revision", async () => {
  const tablet = point({
    createdAt: new Date("2026-11-12T10:00:00Z"),
    id: "tablet-old",
    senderDeviceId: "tablet",
    senderUserId: "alex",
  });
  const slow = point({
    createdAt: new Date("2026-11-12T10:00:01Z"),
    id: "slow",
    senderUserId: "other",
  });
  const sharing = {
    deviceId: "tablet",
    userId: "alex",
    paused: false,
    revisionPrefix: "",
  };
  let blocked = () => {};
  let resume = () => {};
  const decryptBlocked = new Promise<void>((resolve) => {
    blocked = resolve;
  });
  const resumeApplied = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const { session } = createSession({
    listGroups: async () => [{ id: "group-1" }, { id: "group-2" }],
    getLatest: async (groupId) => {
      if (groupId === "group-1") return { points: [tablet, slow], sharing: [sharing] };
      await decryptBlocked;
      return {
        points: [],
        sharing: [{ ...sharing, revisionPrefix: "s0.2:" }],
      };
    },
    decryptPoint: async ({ groupId, point: row }) => {
      if (idOf(row) === "slow") {
        blocked();
        await resumeApplied;
      }
      return {
        status: "ok",
        entry: liveEntry({
          deviceId: row.senderDeviceId,
          userId: row.senderUserId,
          sourceGroupId: groupId,
          serverUpdatedAt: row.updatedAt,
          timestamp:
            idOf(row) === "tablet-old" ? "2030-01-01T00:00:00.000Z" : row.updatedAt.toISOString(),
        }),
      };
    },
  });
  session.subscribe(() => {
    if (session.getStatus().sharing?.some((device) => device.revisionPrefix === "s0.2:")) resume();
  });
  session.setActive(true);
  await session.tick();
  expect(session.getLivePositions().map((location) => location.deviceId)).toEqual(["device-other"]);
  session.destroy();
});

test("fetches latest after a full scanned page even when paused points were filtered out", async () => {
  const first = point({
    createdAt: new Date("2026-11-12T10:00:00Z"),
    id: "first",
    senderUserId: "alex",
  });
  const latest = point({
    createdAt: new Date("2026-11-12T12:00:00Z"),
    id: "latest",
    senderUserId: "alex",
  });
  let latestPoint = first;
  const { session, getLatestCalls } = createSession({
    getLatest: async () => ({ points: [latestPoint] }),
    poll: async () => ({
      points: [],
      cursor: { senderDeviceId: "filtered", updatedAt: new Date("2026-11-12T11:00:00Z") },
      hasMore: true,
    }),
  });
  session.setActive(true);
  await session.tick();
  latestPoint = latest;
  await session.tick();
  expect(getLatestCalls).toHaveLength(2);
  expect(session.getLivePositions()[0]?.timestamp).toBe(latest.updatedAt.toISOString());
  session.destroy();
});

test("a slower group's stale snapshot cannot bring back a pin another group reported paused", async () => {
  const sharing = {
    deviceId: "tablet",
    userId: "alex",
    paused: false,
    revisionPrefix: "",
  };
  const tabletPoint = (id: string, createdAt: Date) =>
    point({ createdAt, id, senderDeviceId: "tablet", senderUserId: "alex" });
  let pausedReported = () => {};
  const pauseSeen = new Promise<void>((resolve) => {
    pausedReported = resolve;
  });
  const { session } = createSession({
    listGroups: async () => [{ id: "group-1" }, { id: "group-2" }],
    getLatest: async () => ({
      points: [tabletPoint("before", new Date("2026-11-12T10:00:00Z"))],
      sharing: [sharing],
    }),
    poll: async ({ groupId }) => {
      if (groupId === "group-1") {
        return {
          points: [],
          cursor: { senderDeviceId: "discarded", updatedAt: new Date("2026-11-12T10:05:00Z") },
          sharing: [
            {
              ...sharing,
              paused: true,
              revisionPrefix: "s0.1:",
            },
          ],
        };
      }
      await pauseSeen;
      return {
        points: [tabletPoint("stale", new Date("2026-11-12T10:03:00Z"))],
        sharing: [sharing],
      };
    },
  });
  session.subscribe(() => {
    if (session.getStatus().sharing?.some((device) => device.paused)) pausedReported();
  });
  session.setActive(true);
  await session.tick();
  expect(session.getLivePositions()).toHaveLength(1);
  await session.tick();
  expect(session.getStatus().sharing?.[0]?.paused).toBe(true);
  expect(session.getLivePositions()).toEqual([]);
  session.destroy();
});
