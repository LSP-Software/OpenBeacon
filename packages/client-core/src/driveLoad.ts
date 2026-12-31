import { type DriveRecord, type EpochKeyMaterial, openDriveRecord } from "@openbeacon/encryption";
import type { RouterInputs, RouterOutputs } from "@openbeacon/api";

type DrivesPage = RouterOutputs["groupTracking"]["drives"];

const HOUR_MS = 3_600_000;
const RECENT_HOURS = 12;
const FULL_REFRESH_MS = 15 * 60_000;
const DRIVES_PER_YIELD = 10;

export type LoadedDrive = Omit<DrivesPage["drives"][number], "ciphertext" | "nonce"> & {
  groupId: string;
  record: DriveRecord | null;
};

export const driveKey = ({ driveId, senderUserId }: { driveId: string; senderUserId: string }) =>
  `${senderUserId}:${driveId}`;

export const createDriveCache = () => {
  const groups = new Map<string, Map<string, LoadedDrive & { nonce: string }>>();
  const loadedHours = new Map<string, { fromHour: number; fullAt: number; toHour: number }>();
  const group = (groupId: string) => {
    const drives = groups.get(groupId) ?? new Map<string, LoadedDrive & { nonce: string }>();
    groups.set(groupId, drives);
    return drives;
  };
  return {
    find: (groupId: string, drive: { driveId: string; senderUserId: string }) =>
      groups.get(groupId)?.get(driveKey(drive)),
    list: (groupId: string): LoadedDrive[] =>
      [...(groups.get(groupId)?.values() ?? [])].map(({ nonce: _nonce, ...drive }) => drive),
    replaceHours: (
      groupId: string,
      { fromHour, toHour }: { fromHour: number; toHour: number },
      drives: Array<LoadedDrive & { nonce: string }>,
    ) => {
      const cached = group(groupId);
      for (const [driveKey, drive] of cached) {
        if (drive.startHour >= fromHour && drive.startHour < toHour) cached.delete(driveKey);
      }
      for (const drive of drives) cached.set(driveKey(drive), drive);
    },
    loadedHours: (groupId: string) => loadedHours.get(groupId),
    setLoadedHours: (
      groupId: string,
      hours: { fromHour: number; fullAt: number; toHour: number },
    ) => loadedHours.set(groupId, hours),
    extendLoadedHours: (groupId: string, toHour: number) => {
      const hours = loadedHours.get(groupId);
      if (hours) loadedHours.set(groupId, { ...hours, toHour: Math.max(hours.toHour, toHour) });
    },
    expire: (groupId: string) => loadedHours.delete(groupId),
    clear: () => {
      groups.clear();
      loadedHours.clear();
    },
  };
};

const newestFirst = (first: LoadedDrive, second: LoadedDrive) =>
  second.startHour - first.startHour ||
  (second.record?.start.time ?? 0) - (first.record?.start.time ?? 0);

export const loadGroupDrives = async ({
  cache,
  epochKeyFor,
  fetchDrives,
  fromHour,
  groupId,
  signal,
  toHour,
  yieldToUi = () => new Promise((resolve) => setTimeout(resolve, 0)),
}: {
  cache: ReturnType<typeof createDriveCache>;
  epochKeyFor: (epochId: string) => Promise<EpochKeyMaterial | null>;
  fetchDrives: (input: RouterInputs["groupTracking"]["drives"]) => Promise<DrivesPage>;
  fromHour: number;
  groupId: string;
  signal?: AbortSignal;
  toHour: number;
  yieldToUi?: () => Promise<void>;
}) => {
  const listed: DrivesPage["drives"] = [];
  let cursor: DrivesPage["cursor"] = null;
  for (;;) {
    const page: DrivesPage = await fetchDrives({
      groupId,
      fromHour,
      toHour,
      limit: 200,
      ...(cursor ? { cursor } : {}),
    });
    listed.push(...page.drives);
    if (!page.hasMore || !page.cursor) break;
    cursor = page.cursor;
  }

  const keys = new Map<string, EpochKeyMaterial | null>();
  const loaded: Array<LoadedDrive & { nonce: string }> = [];
  let opened = 0;
  for (const { ciphertext, ...drive } of listed) {
    const cached = cache.find(groupId, drive);
    if (
      cached?.record &&
      cached.nonce === drive.nonce &&
      cached.epochId === drive.epochId &&
      cached.startHour === drive.startHour
    ) {
      loaded.push({ ...cached, replacedAt: drive.replacedAt });
      continue;
    }
    if (!keys.has(drive.epochId)) keys.set(drive.epochId, await epochKeyFor(drive.epochId));
    const epochKey = keys.get(drive.epochId);
    let record: DriveRecord | null = null;
    if (epochKey) {
      if (opened > 0 && opened % DRIVES_PER_YIELD === 0) await yieldToUi();
      opened += 1;
      try {
        record = openDriveRecord({
          epochId: drive.epochId,
          epochKey,
          groupId,
          sealed: {
            ciphertext,
            driveId: drive.driveId,
            nonce: drive.nonce,
            startHour: drive.startHour,
          },
          senderDeviceId: drive.senderDeviceId,
        });
      } catch {
        record = null;
      }
    }
    loaded.push({ ...drive, groupId, record });
  }
  if (signal?.aborted) throw new Error("A newer load replaced this one.");
  cache.replaceHours(groupId, { fromHour, toHour }, loaded);
  return loaded.map(({ nonce: _nonce, ...drive }) => drive).sort(newestFirst);
};

export const refreshGroupDrives = async ({
  cache,
  epochKeyFor,
  fetchDrives,
  fromHour,
  groupId,
  now,
  signal,
}: {
  cache: ReturnType<typeof createDriveCache>;
  epochKeyFor: (epochId: string) => Promise<EpochKeyMaterial | null>;
  fetchDrives: (input: RouterInputs["groupTracking"]["drives"]) => Promise<DrivesPage>;
  fromHour: number;
  groupId: string;
  now: number;
  signal?: AbortSignal;
}) => {
  const toHour = Math.floor(now / HOUR_MS) + 1;
  const recentFromHour = Math.max(fromHour, Math.floor(now / HOUR_MS) - RECENT_HOURS);
  const loaded = cache.loadedHours(groupId);
  const full =
    !loaded ||
    loaded.fromHour > fromHour ||
    loaded.toHour < recentFromHour ||
    now - loaded.fullAt >= FULL_REFRESH_MS;
  await loadGroupDrives({
    cache,
    epochKeyFor,
    fetchDrives,
    fromHour: full ? fromHour : recentFromHour,
    groupId,
    toHour,
    ...(signal ? { signal } : {}),
  });
  if (full) cache.setLoadedHours(groupId, { fromHour, fullAt: now, toHour });
  else cache.extendLoadedHours(groupId, toHour);
  return cache
    .list(groupId)
    .filter((drive) => drive.startHour >= fromHour && drive.startHour < toHour)
    .sort(newestFirst);
};

const userDriveCaches = new Map<string, ReturnType<typeof createDriveCache>>();

export const driveCacheFor = (userId: string) => {
  const cache = userDriveCaches.get(userId) ?? createDriveCache();
  userDriveCaches.set(userId, cache);
  return cache;
};

export const expireDriveCaches = (groupId: string) => {
  for (const cache of userDriveCaches.values()) cache.expire(groupId);
};

export const clearDriveCaches = () => userDriveCaches.clear();
