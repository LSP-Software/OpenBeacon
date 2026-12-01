import {
  decodeTrackingPoint,
  decryptGroupPayload,
  type EpochKeyMaterial,
  PAYLOAD_ENCRYPTION_ALGORITHM,
  TRACKING_POINT_KIND,
} from "@openbeacon/encryption";
import type { RouterInputs, RouterOutputs } from "@openbeacon/api";
import type {
  TimelineDay,
  TimelineDecryptProgress,
  TimelineDeviceData,
  TimelinePoint,
} from "./timelineTypes.ts";

type EpochWraps = RouterOutputs["groupEpoch"]["listEpochKeyWraps"];
type RangePage = RouterOutputs["groupTracking"]["historyRange"];
type RangeStream = RangePage["streams"][number];
type SealedPoint = RangePage["points"][number];
type FetchRange = (input: RouterInputs["groupTracking"]["historyRange"]) => Promise<RangePage>;
type ListEpochs = (cursor: number | null) => Promise<EpochWraps>;
type ServerHours = RouterOutputs["groupTracking"]["historyDays"]["devices"];
type UnwrapEpoch = (epoch: EpochWraps["epochs"][number]) => Promise<EpochKeyMaterial | null>;

const HOUR_MS = 60 * 60_000;

export const timelineFetchWindow = (day: TimelineDay) => ({
  fromHour: Math.floor(day.start / HOUR_MS),
  toHour: Math.ceil(day.end / HOUR_MS),
});

const fetchHistoryRows = async ({
  cursor: firstCursor,
  fetchRange,
  fromHour,
  groupId,
  stopIfCancelled,
  toHour,
}: {
  cursor: RangePage["cursor"];
  fetchRange: FetchRange;
  fromHour: number;
  groupId: string;
  stopIfCancelled: () => void;
  toHour: number;
}) => {
  const streams = new Map<string, RangeStream>();
  const rows: (SealedPoint & { lookback: boolean })[] = [];
  const seen = new Set<string>();
  let cursor = firstCursor;
  for (;;) {
    stopIfCancelled();
    const page: RangePage = await fetchRange({
      cursor: cursor ?? undefined,
      fromHour,
      groupId,
      limit: 2_000,
      toHour,
    });
    for (const stream of page.streams) streams.set(stream.id, stream);
    for (const [lookback, points] of [
      [true, page.lookback],
      [false, page.points],
    ] as const) {
      for (const point of points) {
        const key = `${point.streamId}:${point.pointId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push({ ...point, lookback });
      }
    }
    if (!page.hasMore || !page.cursor) break;
    cursor = page.cursor;
  }
  return { rows, streams };
};

const openEpochKeys = async ({
  day,
  known,
  listEpochs,
  needed,
  stopIfCancelled,
  unwrapEpoch,
}: {
  day: TimelineDay;
  known: ReadonlyMap<string, EpochKeyMaterial>;
  listEpochs: ListEpochs;
  needed: Set<string>;
  stopIfCancelled: () => void;
  unwrapEpoch: UnwrapEpoch;
}) => {
  const epochKeys = new Map<string, EpochKeyMaterial>();
  let joinStart: number | null = null;
  let epochCursor: number | null = null;
  for (;;) {
    stopIfCancelled();
    const page = await listEpochs(epochCursor);
    for (const epoch of page.epochs) {
      if (!needed.delete(epoch.epochId)) continue;
      const epochKey = known.get(epoch.epochId) ?? (await unwrapEpoch(epoch));
      if (epochKey) epochKeys.set(epoch.epochId, epochKey);
    }
    const oldest = page.epochs.at(-1);
    if (page.nextCursor === null) {
      joinStart = oldest ? oldest.createdAt.getTime() : null;
      break;
    }
    if (needed.size === 0 && oldest && oldest.createdAt.getTime() <= day.start) break;
    epochCursor = page.nextCursor;
  }
  return { epochKeys, joinStart };
};

const decryptTimelinePoint = ({
  epochKey,
  groupId,
  point,
  stream,
}: {
  epochKey: EpochKeyMaterial;
  groupId: string;
  point: SealedPoint;
  stream: RangeStream;
}): TimelinePoint | null => {
  try {
    const metadata = {
      epochId: stream.epochId,
      groupId,
      kind: TRACKING_POINT_KIND,
      senderDeviceId: stream.senderDeviceId,
    };
    const decrypted = decryptGroupPayload({
      encryptedPayload: {
        ...metadata,
        algorithm: PAYLOAD_ENCRYPTION_ALGORITHM,
        ciphertext: point.ciphertext,
        createdAt: new Date(point.capturedHour * HOUR_MS),
        nonce: point.nonce,
      },
      epochKey,
      expectedMetadata: metadata,
    });
    const decoded = decodeTrackingPoint(decrypted.bytes.expose());
    if (Math.floor(decoded.time / HOUR_MS) !== point.capturedHour) return null;
    return {
      ...decoded,
      pointId: point.pointId,
      revisionPrefix: stream.revisionPrefix,
      streamId: stream.id,
    };
  } catch {
    return null;
  }
};

const byTimeThenId = (a: TimelinePoint, b: TimelinePoint) =>
  a.time - b.time || a.pointId.localeCompare(b.pointId);

export const loadTimelineDay = async ({
  chunkSize = 250,
  day,
  fetchRange,
  groupId,
  listEpochs,
  onPersonReady,
  onProgress,
  signal,
  unwrapEpoch,
  userIds,
  yieldToUi,
}: {
  chunkSize?: number;
  day: TimelineDay;
  fetchRange: FetchRange;
  groupId: string;
  listEpochs: ListEpochs;
  onPersonReady?: (ready: {
    devices: TimelineDeviceData[];
    joinStart: number | null;
    userId: string;
  }) => void;
  onProgress?: (people: TimelineDecryptProgress[]) => void;
  signal?: AbortSignal;
  unwrapEpoch: UnwrapEpoch;
  userIds: readonly string[];
  yieldToUi: () => Promise<void>;
}): Promise<{ devices: TimelineDeviceData[]; joinStart: number | null }> => {
  const stopIfCancelled = () => {
    if (signal?.aborted) throw new Error("Timeline load cancelled.");
  };

  const { rows: encrypted, streams } = await fetchHistoryRows({
    ...timelineFetchWindow(day),
    cursor: null,
    fetchRange,
    groupId,
    stopIfCancelled,
  });

  const wanted = new Set(userIds);
  const byPerson = new Map<string, SealedPoint[]>();
  for (const point of encrypted) {
    const userId = streams.get(point.streamId)?.senderUserId;
    if (userId === undefined || !wanted.has(userId)) continue;
    const points = byPerson.get(userId) ?? [];
    points.push(point);
    byPerson.set(userId, points);
  }
  const { epochKeys, joinStart } = await openEpochKeys({
    day,
    known: new Map(),
    listEpochs,
    needed: new Set(
      [...streams.values()]
        .filter((stream) => wanted.has(stream.senderUserId))
        .map((stream) => stream.epochId),
    ),
    stopIfCancelled,
    unwrapEpoch,
  });

  const progress: TimelineDecryptProgress[] = [...new Set(userIds)].flatMap((userId) => {
    const total = byPerson.get(userId)?.length ?? 0;
    return total > 0 ? [{ decrypted: 0, done: false, total, userId }] : [];
  });
  stopIfCancelled();
  onProgress?.(progress.map((person) => ({ ...person })));

  const ready: TimelineDeviceData[] = [];
  for (const person of progress) {
    const points = byPerson.get(person.userId) ?? [];
    const devices = new Map<string, TimelineDeviceData>();
    for (let index = 0; index < points.length; index += chunkSize) {
      stopIfCancelled();
      for (const point of points.slice(index, index + chunkSize)) {
        const stream = streams.get(point.streamId);
        if (!stream) continue;
        const device = devices.get(stream.senderDeviceId) ?? {
          deviceId: stream.senderDeviceId,
          points: [],
          undecryptable: 0,
          userId: stream.senderUserId,
        };
        devices.set(stream.senderDeviceId, device);
        const epochKey = epochKeys.get(stream.epochId);
        const decrypted = epochKey
          ? decryptTimelinePoint({ epochKey, groupId, point, stream })
          : null;
        if (decrypted) device.points.push(decrypted);
        else device.undecryptable += 1;
      }
      person.decrypted = Math.min(index + chunkSize, points.length);
      person.done = person.decrypted === points.length;
      if (person.done) {
        for (const device of devices.values()) device.points.sort(byTimeThenId);
      }
      stopIfCancelled();
      onProgress?.(progress.map((item) => ({ ...item })));
      if (person.done) {
        ready.push(...devices.values());
        onPersonReady?.({ devices: [...devices.values()], joinStart, userId: person.userId });
      }
      await yieldToUi();
    }
  }

  stopIfCancelled();
  return { devices: ready, joinStart };
};

type HeldRow = {
  capturedHour: number;
  lookback: boolean;
  point: TimelinePoint | null;
  sealed: SealedPoint | null;
  stream: RangeStream;
};

type TimelineDayHeld = {
  dayKey: string;
  epochKeys: ReadonlyMap<string, EpochKeyMaterial>;
  fetchedHour: number;
  joinStart: number | null;
  rows: ReadonlyMap<string, HeldRow>;
};

const firstChangedHour = ({
  dayFromHour,
  fromHour,
  held,
  serverHours,
}: {
  dayFromHour: number;
  fromHour: number;
  held: TimelineDayHeld;
  serverHours: ServerHours;
}) => {
  const deviceKey = (userId: string, deviceId: string) => JSON.stringify([userId, deviceId]);
  const counts = new Map<string, { count: number; hour: number }>();
  const heldLookback = new Map<string, { count: number; hour: number }>();
  for (const row of held.rows.values()) {
    const device = deviceKey(row.stream.senderUserId, row.stream.senderDeviceId);
    if (row.lookback) {
      const current = heldLookback.get(device);
      heldLookback.set(device, {
        count: (current?.count ?? 0) + 1,
        hour: Math.max(current?.hour ?? row.capturedHour, row.capturedHour),
      });
    } else if (row.capturedHour < fromHour) {
      const key = JSON.stringify([device, row.capturedHour]);
      counts.set(key, { count: (counts.get(key)?.count ?? 0) + 1, hour: row.capturedHour });
    }
  }
  const serverLookback = new Map<string, { count: number; hour: number }>();
  let changed = fromHour;
  for (const { hours, senderDeviceId, senderUserId } of serverHours) {
    const device = deviceKey(senderUserId, senderDeviceId);
    for (const { count, hour } of hours) {
      if (hour < dayFromHour) {
        if (hour >= (serverLookback.get(device)?.hour ?? -Infinity)) {
          serverLookback.set(device, { count, hour });
        }
        continue;
      }
      if (hour >= fromHour) continue;
      const key = JSON.stringify([device, hour]);
      if (counts.get(key)?.count !== count) changed = Math.min(changed, hour);
      counts.delete(key);
    }
  }
  for (const { hour } of counts.values()) changed = Math.min(changed, hour);
  const lookbackChanged =
    heldLookback.size !== serverLookback.size ||
    [...serverLookback].some(([device, server]) => {
      const kept = heldLookback.get(device);
      return kept?.hour !== server.hour || kept.count !== server.count;
    });
  return lookbackChanged ? dayFromHour : changed;
};

export const refreshTimelineDay = async ({
  chunkSize = 250,
  day,
  fetchRange,
  groupId,
  held: previous,
  listEpochs,
  now,
  serverHours,
  signal,
  unwrapEpoch,
  userIds,
  yieldToUi,
}: {
  chunkSize?: number;
  day: TimelineDay;
  fetchRange: FetchRange;
  groupId: string;
  held: TimelineDayHeld | undefined;
  listEpochs: ListEpochs;
  now: number;
  serverHours: ServerHours;
  signal?: AbortSignal;
  unwrapEpoch: UnwrapEpoch;
  userIds: readonly string[];
  yieldToUi: () => Promise<void>;
}): Promise<{ devices: TimelineDeviceData[]; held: TimelineDayHeld; joinStart: number | null }> => {
  const stopIfCancelled = () => {
    if (signal?.aborted) throw new Error("Timeline load cancelled.");
  };
  const dayWindow = timelineFetchWindow(day);
  const held = previous?.dayKey === day.key ? previous : undefined;
  const fromHour = held
    ? firstChangedHour({
        dayFromHour: dayWindow.fromHour,
        fromHour: Math.min(Math.max(held.fetchedHour, dayWindow.fromHour), dayWindow.toHour),
        held,
        serverHours,
      })
    : dayWindow.fromHour;
  const whole = fromHour === dayWindow.fromHour;

  const fetched =
    fromHour < dayWindow.toHour
      ? await fetchHistoryRows({
          cursor: whole ? null : { capturedHour: fromHour - 1, pointId: "0", streamId: "0" },
          fetchRange,
          fromHour,
          groupId,
          stopIfCancelled,
          toHour: dayWindow.toHour,
        })
      : { rows: [], streams: new Map<string, RangeStream>() };

  const wanted = new Set(userIds);
  const rows = new Map<string, HeldRow>();
  if (held && !whole) {
    for (const [key, row] of held.rows) {
      if (row.lookback || row.capturedHour < fromHour) rows.set(key, row);
    }
  }
  for (const point of fetched.rows) {
    const stream = fetched.streams.get(point.streamId);
    if (!stream) continue;
    const key = `${point.streamId}:${point.pointId}`;
    const kept = held?.rows.get(key);
    const row: HeldRow = kept
      ? { ...kept, lookback: point.lookback }
      : {
          capturedHour: point.capturedHour,
          lookback: point.lookback,
          point: null,
          sealed: wanted.has(stream.senderUserId) ? point : null,
          stream,
        };
    rows.set(key, row);
  }
  const toOpen = [...rows].filter(([, row]) => row.sealed);
  const known = held?.epochKeys ?? new Map<string, EpochKeyMaterial>();
  const missingKey = toOpen.some(([, row]) => !known.has(row.stream.epochId));
  const { epochKeys, joinStart } =
    held && !missingKey
      ? { epochKeys: known, joinStart: held.joinStart }
      : await openEpochKeys({
          day,
          known,
          listEpochs,
          needed: new Set(
            [...rows.values()]
              .filter((row) => wanted.has(row.stream.senderUserId))
              .map((row) => row.stream.epochId),
          ),
          stopIfCancelled,
          unwrapEpoch,
        });

  for (let index = 0; index < toOpen.length; index += chunkSize) {
    stopIfCancelled();
    for (const [key, row] of toOpen.slice(index, index + chunkSize)) {
      if (!row.sealed) continue;
      const epochKey = epochKeys.get(row.stream.epochId);
      if (!epochKey) continue;
      rows.set(key, {
        ...row,
        point: decryptTimelinePoint({ epochKey, groupId, point: row.sealed, stream: row.stream }),
        sealed: null,
      });
    }
    await yieldToUi();
  }
  stopIfCancelled();

  const devices = new Map<string, TimelineDeviceData>();
  for (const row of rows.values()) {
    if (!wanted.has(row.stream.senderUserId)) continue;
    const device = devices.get(row.stream.senderDeviceId) ?? {
      deviceId: row.stream.senderDeviceId,
      points: [],
      undecryptable: 0,
      userId: row.stream.senderUserId,
    };
    devices.set(row.stream.senderDeviceId, device);
    if (row.point) device.points.push(row.point);
    else device.undecryptable += 1;
  }
  for (const device of devices.values()) device.points.sort(byTimeThenId);

  return {
    devices: [...devices.values()],
    held: { dayKey: day.key, epochKeys, fetchedHour: Math.floor(now / HOUR_MS), joinStart, rows },
    joinStart,
  };
};
