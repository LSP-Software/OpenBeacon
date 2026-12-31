import { describe, expect, test } from "bun:test";
import {
  type DriveRecord,
  generateGroupEpochKey,
  markPassengerDrive,
  sealDriveRecord,
} from "@openbeacon/encryption";
import type { RouterInputs, RouterOutputs } from "@openbeacon/api";
import { createDriveCache, loadGroupDrives, refreshGroupDrives } from "./driveLoad.ts";

type DrivesPage = RouterOutputs["groupTracking"]["drives"];
type ListedDrive = DrivesPage["drives"][number];

const HOUR_MS = 3_600_000;
const groupId = "group-1";
const epochKey = generateGroupEpochKey();
const startHour = Math.floor(Date.parse("2026-11-24T08:00:00Z") / HOUR_MS);
const range = { fromHour: startHour - 24, toHour: startHour + 24 };

const record = (driveId: string, hour = startHour): DriveRecord => ({
  driveId,
  start: { time: hour * HOUR_MS + 60_000, latitude: 51.5, longitude: -0.12 },
  end: { time: hour * HOUR_MS + 1_260_000, latitude: 51.55, longitude: -0.07 },
  distance: 9_000,
  checkedDistance: 9_000,
  duration: 1_200,
  topSpeed: 20,
  averageSpeed: 7.5,
  utcOffsetMinutes: 0,
  counts: { HARD_BRAKING: 1, RAPID_ACCELERATION: 0, SPEEDING: 0, PHONE_USE: 0 },
  passenger: false,
  speedLimitsChecked: false,
  tellGroup: true,
  events: [
    {
      type: "HARD_BRAKING",
      timeOffset: 30,
      duration: 2,
      latitude: 51.51,
      longitude: -0.11,
      peak: 3.5,
      limit: null,
    },
  ],
});

const listed = (
  drive: DriveRecord,
  overrides: Partial<ListedDrive> = {},
  key = epochKey,
): ListedDrive => {
  const sealed = sealDriveRecord({
    epochId: "epoch-1",
    epochKey: key,
    groupId,
    record: drive,
    senderDeviceId: "alice-phone",
  });
  return {
    ...sealed,
    epochId: "epoch-1",
    epochNumber: 1,
    receivedAt: new Date(drive.end.time + 60_000),
    replacedAt: null,
    senderDeviceId: "alice-phone",
    senderUserId: "alice",
    ...overrides,
  };
};

const server = (pages: ListedDrive[][]) => {
  const calls: RouterInputs["groupTracking"]["drives"][] = [];
  return {
    calls,
    fetchDrives: async (input: RouterInputs["groupTracking"]["drives"]): Promise<DrivesPage> => {
      calls.push(input);
      const index = calls.length - 1;
      const drives = pages[index] ?? [];
      const last = drives.at(-1);
      return {
        drives,
        cursor: last
          ? { driveId: last.driveId, senderUserId: last.senderUserId, startHour: last.startHour }
          : null,
        hasMore: index < pages.length - 1,
      };
    },
  };
};

const epochKeyFor = async (epochId: string) => (epochId === "epoch-1" ? epochKey : null);

describe("loading a Group's Drives", () => {
  test("reads every page and decrypts each Drive, newest first", async () => {
    const first = record("a".repeat(32), startHour - 3);
    const second = record("b".repeat(32), startHour);
    const { calls, fetchDrives } = server([[listed(first)], [listed(second)]]);

    const drives = await loadGroupDrives({
      cache: createDriveCache(),
      epochKeyFor,
      fetchDrives,
      groupId,
      ...range,
    });

    expect(calls).toHaveLength(2);
    expect(calls[1]?.cursor).toEqual({
      driveId: first.driveId,
      senderUserId: "alice",
      startHour: startHour - 3,
    });
    expect(drives.map(({ record: read }) => read)).toEqual([second, first]);
    expect(drives[0]).toMatchObject({ senderUserId: "alice", senderDeviceId: "alice-phone" });
  });

  test("marks a Drive unreadable without its Epoch key or when its start isn't in its hour", async () => {
    const elsewhere = listed(record("c".repeat(32)), { startHour: startHour + 1 });
    const otherKey = listed(record("d".repeat(32)), {}, generateGroupEpochKey());
    const noKey = listed(record("e".repeat(32)), { epochId: "epoch-2" });
    const { fetchDrives } = server([[elsewhere, otherKey, noKey]]);

    const drives = await loadGroupDrives({
      cache: createDriveCache(),
      epochKeyFor,
      fetchDrives,
      groupId,
      ...range,
    });

    expect(drives.map(({ record: read }) => read)).toEqual([null, null, null]);
  });

  test("lets the UI run between batches of decrypted Drives, but not for cached ones", async () => {
    const cache = createDriveCache();
    const drives = Array.from({ length: 25 }, (_, index) =>
      listed(record(index.toString(16).padStart(32, "0"))),
    );
    let yields = 0;
    const load = () =>
      loadGroupDrives({
        cache,
        epochKeyFor,
        fetchDrives: server([drives]).fetchDrives,
        groupId,
        ...range,
        yieldToUi: async () => {
          yields += 1;
        },
      });

    expect((await load()).every(({ record: read }) => read !== null)).toBe(true);
    expect(yields).toBe(2);
    await load();
    expect(yields).toBe(2);
  });

  test("drops cached Drives that are no longer listed and shows a passenger mark", async () => {
    const cache = createDriveCache();
    const kept = record("f".repeat(32));
    const deleted = record("0".repeat(32));
    await loadGroupDrives({
      cache,
      epochKeyFor,
      ...server([[listed(kept), listed(deleted)]]),
      groupId,
      ...range,
    });
    expect(
      cache
        .list(groupId)
        .map(({ driveId }) => driveId)
        .sort(),
    ).toEqual([deleted.driveId, kept.driveId].sort());

    const marked = markPassengerDrive(kept);
    const drives = await loadGroupDrives({
      cache,
      epochKeyFor,
      ...server([[listed(marked, { replacedAt: new Date() })]]),
      groupId,
      ...range,
    });

    expect(drives.map(({ record: read }) => read)).toEqual([marked]);
    expect(cache.list(groupId).map(({ driveId }) => driveId)).toEqual([kept.driveId]);
    expect(cache.list(groupId)[0]?.record?.passenger).toBe(true);
  });

  test("another member's copy with the same Drive ID doesn't hide the real one", async () => {
    const cache = createDriveCache();
    const real = record("2".repeat(32));
    const reused = listed(real, { senderUserId: "mallory", senderDeviceId: "mallory-phone" });
    const drives = await loadGroupDrives({
      cache,
      epochKeyFor,
      ...server([[listed(real), reused]]),
      groupId,
      ...range,
    });

    expect(drives.map(({ senderUserId, record: read }) => [senderUserId, read])).toEqual(
      expect.arrayContaining([
        ["alice", real],
        ["mallory", null],
      ]),
    );
    expect(cache.list(groupId)).toHaveLength(2);
  });

  test("keeps cached Drives outside the loaded hours", async () => {
    const cache = createDriveCache();
    const older = record("1".repeat(32), startHour - 100);
    await loadGroupDrives({
      cache,
      epochKeyFor,
      ...server([[listed(older)]]),
      groupId,
      fromHour: startHour - 120,
      toHour: startHour - 90,
    });
    await loadGroupDrives({ cache, epochKeyFor, ...server([[]]), groupId, ...range });
    expect(cache.list(groupId).map(({ driveId }) => driveId)).toEqual([older.driveId]);
  });
});

describe("refreshing a Group's Drives", () => {
  const now = (startHour + 5) * HOUR_MS + 20 * 60_000;
  const windowFromHour = startHour - 24 * 30;

  const hostedDrives = (initial: ListedDrive[]) => {
    let drives = initial;
    const calls: RouterInputs["groupTracking"]["drives"][] = [];
    return {
      calls,
      fetchDrives: async (input: RouterInputs["groupTracking"]["drives"]): Promise<DrivesPage> => {
        calls.push(input);
        return {
          drives: drives.filter(
            (drive) => drive.startHour >= input.fromHour && drive.startHour < input.toHour,
          ),
          cursor: null,
          hasMore: false,
        };
      },
      set: (next: ListedDrive[]) => {
        drives = next;
      },
    };
  };

  const refresh = (
    cache: ReturnType<typeof createDriveCache>,
    hosted: ReturnType<typeof hostedDrives>,
    at: number,
    fromHour = windowFromHour,
  ) =>
    refreshGroupDrives({
      cache,
      epochKeyFor,
      fetchDrives: hosted.fetchDrives,
      fromHour,
      groupId,
      now: at,
    });

  const ids = (drives: Array<{ driveId: string }>) => drives.map(({ driveId }) => driveId);

  test("loads the whole window first, then only the last 12 hours", async () => {
    const cache = createDriveCache();
    const old = record("1".repeat(32), startHour - 48);
    const hosted = hostedDrives([listed(old)]);
    expect(ids(await refresh(cache, hosted, now))).toEqual([old.driveId]);
    expect(hosted.calls.at(-1)).toMatchObject({ fromHour: windowFromHour, toHour: startHour + 6 });

    const fresh = record("2".repeat(32), startHour + 4);
    hosted.set([listed(old), listed(fresh)]);
    const drives = await refresh(cache, hosted, now + 60_000);
    expect(hosted.calls.at(-1)).toMatchObject({ fromHour: startHour - 7, toHour: startHour + 6 });
    expect(ids(drives)).toEqual([fresh.driveId, old.driveId]);
  });

  test("a recent-hours refresh shows deletions and passenger marks within those hours", async () => {
    const cache = createDriveCache();
    const deleted = record("3".repeat(32), startHour + 2);
    const marked = record("4".repeat(32), startHour + 1);
    const hosted = hostedDrives([listed(deleted), listed(marked)]);
    await refresh(cache, hosted, now);

    hosted.set([listed(markPassengerDrive(marked), { replacedAt: new Date() })]);
    const drives = await refresh(cache, hosted, now + 60_000);
    expect(hosted.calls.at(-1)?.fromHour).toBe(startHour - 7);
    expect(drives.map(({ driveId, record: read }) => [driveId, read?.passenger])).toEqual([
      [marked.driveId, true],
    ]);
  });

  test("a load replaced part-way never brings a deleted Drive back", async () => {
    const cache = createDriveCache();
    const deleted = record("8".repeat(32), startHour - 30);
    const hosted = hostedDrives([listed(deleted)]);
    const replaced = new AbortController();
    const slow = refreshGroupDrives({
      cache,
      epochKeyFor: async (epochId) => {
        hosted.set([]);
        cache.expire(groupId);
        replaced.abort();
        await refresh(cache, hosted, now);
        return epochKeyFor(epochId);
      },
      fetchDrives: hosted.fetchDrives,
      fromHour: windowFromHour,
      groupId,
      now,
      signal: replaced.signal,
    });
    await expect(slow).rejects.toThrow();
    expect(await refresh(cache, hosted, now + 60_000)).toEqual([]);
  });

  test("changes to older Drives show at the next full refresh, 15 minutes later", async () => {
    const cache = createDriveCache();
    const deleted = record("5".repeat(32), startHour - 30);
    const marked = record("6".repeat(32), startHour - 50);
    const hosted = hostedDrives([listed(deleted), listed(marked)]);
    await refresh(cache, hosted, now);

    hosted.set([listed(markPassengerDrive(marked), { replacedAt: new Date() })]);
    expect(ids(await refresh(cache, hosted, now + 14 * 60_000))).toEqual([
      deleted.driveId,
      marked.driveId,
    ]);

    const drives = await refresh(cache, hosted, now + 15 * 60_000);
    expect(hosted.calls.at(-1)?.fromHour).toBe(windowFromHour);
    expect(drives.map(({ driveId, record: read }) => [driveId, read?.passenger])).toEqual([
      [marked.driveId, true],
    ]);
  });

  test("loads the whole window again once it's expired, as when the screen is focused", async () => {
    const cache = createDriveCache();
    const deleted = record("7".repeat(32), startHour - 30);
    const hosted = hostedDrives([listed(deleted)]);
    await refresh(cache, hosted, now);

    hosted.set([]);
    cache.expire(groupId);
    expect(await refresh(cache, hosted, now + 60_000)).toEqual([]);
    expect(hosted.calls.at(-1)?.fromHour).toBe(windowFromHour);
  });

  test("loads the whole window when it reaches further back than what's loaded", async () => {
    const cache = createDriveCache();
    const older = record("8".repeat(32), startHour - 24 * 20);
    const hosted = hostedDrives([listed(older)]);
    expect(await refresh(cache, hosted, now, startHour - 24 * 14)).toEqual([]);

    expect(ids(await refresh(cache, hosted, now + 60_000))).toEqual([older.driveId]);
    expect(hosted.calls.at(-1)?.fromHour).toBe(windowFromHour);

    await refresh(cache, hosted, now + 2 * 60_000, startHour - 24 * 14);
    expect(hosted.calls.at(-1)?.fromHour).toBe(startHour - 7);
  });

  test("leaves out cached Drives from before the window", async () => {
    const cache = createDriveCache();
    const older = record("9".repeat(32), startHour - 24 * 20);
    const hosted = hostedDrives([listed(older)]);
    await refresh(cache, hosted, now);
    expect(await refresh(cache, hosted, now + 60_000, startHour - 24 * 14)).toEqual([]);
    expect(ids(cache.list(groupId))).toEqual([older.driveId]);
  });
});
