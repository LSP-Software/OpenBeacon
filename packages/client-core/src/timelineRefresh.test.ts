import { describe, expect, mock, test } from "bun:test";
import * as encryption from "@openbeacon/encryption";
import type { RouterInputs, RouterOutputs } from "@openbeacon/api";
import type { TimelineDay, TimelineDeviceData } from "./timelineTypes.ts";

const realDecrypt = encryption.decryptGroupPayload;
let decrypts = 0;
mock.module("@openbeacon/encryption", () => ({
  ...encryption,
  decryptGroupPayload: (...args: Parameters<typeof realDecrypt>) => {
    decrypts += 1;
    return realDecrypt(...args);
  },
}));

const { buildTimeline, timelineDayStats } = await import("./timeline.ts");
const { loadTimelineDay, refreshTimelineDay } = await import("./timelineLoad.ts");

type RangePage = RouterOutputs["groupTracking"]["historyRange"];
type RangeInput = RouterInputs["groupTracking"]["historyRange"];
type EpochWraps = RouterOutputs["groupEpoch"]["listEpochKeyWraps"];
type Held = Awaited<ReturnType<typeof refreshTimelineDay>>["held"];

const HOUR_MS = 60 * 60_000;
const MINUTE_MS = 60_000;
const LOOKBACK_CAP = 2_880;
const groupId = "group-1";
const dayAt = (iso: string): TimelineDay => {
  const start = Date.parse(`${iso}T00:00:00Z`);
  return { end: start + 24 * HOUR_MS, key: iso, start };
};
const day = dayAt("2026-07-14");
const at = (hours: number, minutes = 0) => day.start + hours * HOUR_MS + minutes * MINUTE_MS;

const fakeServer = () => {
  const streams = new Map<string, RangePage["streams"][number]>();
  const points: RangePage["points"] = [];
  const epochs: EpochWraps["epochs"] = [];
  const epochKeys = new Map<string, encryption.EpochKeyMaterial>();
  const ranges: RangeInput[] = [];
  let nextPointId = 1;
  let epochLists = 0;
  let unwraps = 0;

  const order = (
    a: { capturedHour: number; pointId: string; streamId: string },
    b: { capturedHour: number; pointId: string; streamId: string },
  ) =>
    a.capturedHour - b.capturedHour ||
    Number(BigInt(a.streamId) - BigInt(b.streamId)) ||
    Number(BigInt(a.pointId) - BigInt(b.pointId));
  const deviceOf = (point: RangePage["points"][number]) => {
    const stream = streams.get(point.streamId);
    return JSON.stringify([stream?.senderUserId, stream?.senderDeviceId]);
  };

  const server = {
    addEpoch: (epochId: string, createdAt: number) => {
      epochKeys.set(epochId, encryption.generateGroupEpochKey());
      epochs.unshift({
        createdAt: new Date(createdAt),
        deviceWrap: null,
        epochId,
        epochNumber: epochs.length + 1,
        historyWraps: [],
      });
    },
    addStream: (
      id: string,
      senderUserId: string,
      epochId: string,
      revisionPrefix = "rev-1",
      senderDeviceId = `${senderUserId}-phone`,
    ) => {
      streams.set(id, {
        epochId,
        epochNumber: epochs.find((epoch) => epoch.epochId === epochId)?.epochNumber ?? 1,
        id,
        revisionPrefix,
        senderDeviceId,
        senderUserId,
      });
    },
    send: (
      streamId: string,
      time: number,
      latitude = 51.5,
      stay: { pointId?: string; until: number } | null = null,
    ) => {
      const stream = streams.get(streamId);
      const epochKey = stream ? epochKeys.get(stream.epochId) : undefined;
      if (!stream || !epochKey) throw new Error(`No stream ${streamId}`);
      const sealed = encryption.encryptGroupPayload({
        epochId: stream.epochId,
        epochKey,
        groupId,
        kind: encryption.TRACKING_POINT_KIND,
        payload: encryption.encodeTrackingPoint({
          accuracy: 8,
          battery: { charging: false, level: 60 },
          latitude,
          longitude: -0.12,
          speed: 2,
          stayUntil: stay?.until ?? null,
          time,
        }),
        senderDeviceId: stream.senderDeviceId,
      });
      const pointId = stay?.pointId ?? String(nextPointId++);
      const replaced = points.findIndex((point) => point.pointId === pointId);
      if (replaced !== -1) points.splice(replaced, 1);
      points.push({
        capturedHour: Math.floor(time / HOUR_MS),
        ciphertext: sealed.ciphertext,
        nonce: sealed.nonce,
        pointId,
        streamId,
      });
      return pointId;
    },
    sendEvery: (streamId: string, from: number, to: number, stepMs: number) => {
      for (let time = from; time < to; time += stepMs) {
        server.send(streamId, time, 51.5 + (time - day.start) / 1e9);
      }
    },
    dropStream: (streamId: string) => {
      streams.delete(streamId);
      for (let index = points.length - 1; index >= 0; index -= 1) {
        if (points[index]?.streamId === streamId) points.splice(index, 1);
      }
    },
    fetchRange: async (input: RangeInput): Promise<RangePage> => {
      ranges.push(input);
      const { cursor, fromHour, toHour } = input;
      const limit = input.limit ?? 1_000;
      const startHour = cursor && cursor.capturedHour > fromHour ? cursor.capturedHour : fromHour;
      const rows = points
        .filter(
          (point) =>
            point.capturedHour >= startHour &&
            point.capturedHour < toHour &&
            (!cursor || order(point, cursor) > 0),
        )
        .toSorted(order)
        .slice(0, limit);
      const lookback = cursor
        ? []
        : [...new Set(points.map(deviceOf))].flatMap((device) => {
            const before = points.filter(
              (point) => deviceOf(point) === device && point.capturedHour < fromHour,
            );
            const lastHour = Math.max(...before.map((point) => point.capturedHour));
            return before
              .filter((point) => point.capturedHour === lastHour)
              .toSorted(order)
              .slice(0, LOOKBACK_CAP);
          });
      const involved = new Set([...rows, ...lookback].map((point) => point.streamId));
      const last = rows.at(-1);
      return {
        cursor: last
          ? { capturedHour: last.capturedHour, pointId: last.pointId, streamId: last.streamId }
          : null,
        hasMore: rows.length === limit,
        lookback,
        points: rows,
        streams: [...streams.values()].filter((stream) => involved.has(stream.id)),
      };
    },
    historyHours: () => {
      const devices = new Map<
        string,
        RouterOutputs["groupTracking"]["historyDays"]["devices"][number]
      >();
      for (const point of points.toSorted(order)) {
        const stream = streams.get(point.streamId);
        if (!stream) continue;
        const key = deviceOf(point);
        const device = devices.get(key) ?? {
          firstHour: point.capturedHour,
          hours: [],
          senderDeviceId: stream.senderDeviceId,
          senderUserId: stream.senderUserId,
        };
        const last = device.hours.at(-1);
        if (last?.hour === point.capturedHour) last.count += 1;
        else device.hours.push({ count: 1, hour: point.capturedHour });
        devices.set(key, device);
      }
      return [...devices.values()];
    },
    listEpochs: async (cursor: number | null): Promise<EpochWraps> => {
      epochLists += 1;
      const start = cursor ?? 0;
      return {
        epochs: epochs.slice(start, start + 2),
        nextCursor: start + 2 < epochs.length ? start + 2 : null,
      };
    },
    unwrapEpoch: async (epoch: EpochWraps["epochs"][number]) => {
      unwraps += 1;
      return epochKeys.get(epoch.epochId) ?? null;
    },
    counts: () => ({ epochLists, ranges: ranges.length, unwraps }),
    ranges,
    resetCounts: () => {
      ranges.length = 0;
      epochLists = 0;
      unwraps = 0;
    },
  };
  return server;
};

type Server = ReturnType<typeof fakeServer>;

const userIds = ["alice", "bob"];
const yieldToUi = async () => {};

const fullLoad = (server: Server, loadDay = day) =>
  loadTimelineDay({
    day: loadDay,
    fetchRange: server.fetchRange,
    groupId,
    listEpochs: server.listEpochs,
    unwrapEpoch: server.unwrapEpoch,
    userIds,
    yieldToUi,
  });

const refresh = (
  server: Server,
  held: Held | undefined,
  now: number,
  loadDay = day,
  serverHours = server.historyHours(),
) =>
  refreshTimelineDay({
    day: loadDay,
    fetchRange: server.fetchRange,
    groupId,
    held,
    listEpochs: server.listEpochs,
    now,
    serverHours,
    unwrapEpoch: server.unwrapEpoch,
    userIds,
    yieldToUi,
  });

const sorted = (devices: readonly TimelineDeviceData[]) =>
  devices.toSorted((a, b) => a.deviceId.localeCompare(b.deviceId));

const rowsOf = (
  loaded: { devices: TimelineDeviceData[]; joinStart: number | null },
  now: number,
) => {
  const timeline = buildTimeline({
    day,
    devices: sorted(loaded.devices),
    joinStart: loaded.joinStart,
    now,
    windowStart: day.start - 14 * 24 * HOUR_MS,
  });
  return timeline.devices.map((device) => ({
    ...device,
    stats: timelineDayStats({ places: [], segments: device.segments }),
  }));
};

const expectSameAsFullLoad = async (
  server: Server,
  refreshed: Awaited<ReturnType<typeof refreshTimelineDay>>,
  now: number,
) => {
  const full = await fullLoad(server);
  expect(sorted(refreshed.devices)).toEqual(sorted(full.devices));
  expect(rowsOf(refreshed, now)).toEqual(rowsOf(full, now));
  expect(refreshed.joinStart).toBe(full.joinStart);
};

const startedServer = () => {
  const server = fakeServer();
  server.addEpoch("epoch-1", day.start - 40 * HOUR_MS);
  server.addStream("10", "alice", "epoch-1");
  server.addStream("20", "bob", "epoch-1");
  server.addStream("30", "carol", "epoch-1");
  server.sendEvery("10", at(-2), at(8, 30), 10 * MINUTE_MS);
  server.sendEvery("20", at(-1, 30), at(8, 30), 15 * MINUTE_MS);
  server.sendEvery("30", at(6), at(8, 30), 30 * MINUTE_MS);
  return server;
};

describe("refreshTimelineDay", () => {
  test("a minute-by-minute day of refreshes gives the same rows as one full load", async () => {
    const server = startedServer();
    let now = at(8, 30);
    let loaded = await refresh(server, undefined, now);
    await expectSameAsFullLoad(server, loaded, now);

    const step = async (minutes: number) => {
      now += minutes * MINUTE_MS;
      server.resetCounts();
      loaded = await refresh(server, loaded.held, now);
      const counts = server.counts();
      await expectSameAsFullLoad(server, loaded, now);
      return counts;
    };

    server.send("10", at(8, 31));
    server.send("20", at(8, 31));
    expect(await step(1)).toEqual({ epochLists: 0, ranges: 1, unwraps: 0 });
    expect(server.ranges[0]?.fromHour).toBe(day.start / HOUR_MS + 8);

    server.sendEvery("10", at(8, 40), at(8, 59), 5 * MINUTE_MS);
    server.send("20", at(8, 45));
    await step(28);
    server.send("20", at(8, 59.5));
    server.send("10", at(9, 0));
    await step(1);
    expect(server.ranges[0]?.fromHour).toBe(day.start / HOUR_MS + 8);
    server.send("10", at(9, 1));
    await step(1);
    expect(server.ranges[0]).toMatchObject({
      cursor: { capturedHour: day.start / HOUR_MS + 8, pointId: "0", streamId: "0" },
      fromHour: day.start / HOUR_MS + 9,
    });

    server.addStream("21", "bob", "epoch-1", "rev-2");
    server.sendEvery("21", at(10, 10), at(10, 30), 5 * MINUTE_MS);
    await step(89);

    server.addEpoch("epoch-2", at(10, 30));
    server.addStream("11", "alice", "epoch-2");
    server.addStream("22", "bob", "epoch-2", "rev-2");
    server.sendEvery("11", at(10, 30), at(10, 45), 5 * MINUTE_MS);
    server.send("22", at(10, 40));
    const newEpoch = await step(15);
    expect(newEpoch.epochLists).toBeGreaterThan(0);
    expect(newEpoch.unwraps).toBe(1);

    server.send("11", at(10, 46));
    expect(await step(1)).toEqual({ epochLists: 0, ranges: 1, unwraps: 0 });

    server.send("11", at(5, 7), 52);
    server.send("22", at(10, 47));
    await step(1);
    expect(server.ranges[0]?.fromHour).toBe(day.start / HOUR_MS + 5);
    await step(1);
    expect(server.ranges[0]?.fromHour).toBe(day.start / HOUR_MS + 10);
  });

  test("decrypts only points it hasn't seen and asks only from the last loaded hour", async () => {
    const server = startedServer();
    const first = await refresh(server, undefined, at(8, 30));
    const before = decrypts;
    server.send("10", at(8, 31));
    server.send("10", at(8, 32));
    const next = await refresh(server, first.held, at(8, 33));
    expect(decrypts - before).toBe(2);
    const alicePoints = (loaded: typeof first) =>
      loaded.devices.find((device) => device.deviceId === "alice-phone")?.points ?? [];
    expect(alicePoints(next)[0]).toBe(alicePoints(first)[0]);
    expect(alicePoints(next).at(-3)).toBe(alicePoints(first).at(-1));
    expect(server.ranges.at(-1)).toMatchObject({ fromHour: day.start / HOUR_MS + 8 });
    expect(server.ranges.at(-1)?.cursor?.capturedHour).toBe(day.start / HOUR_MS + 7);
    await expectSameAsFullLoad(server, next, at(8, 33));
  });

  test("carries on from a first load, asking and decrypting only what changed since", async () => {
    const server = startedServer();
    const first = await loadTimelineDay({
      day,
      fetchRange: server.fetchRange,
      groupId,
      listEpochs: server.listEpochs,
      now: at(8, 30),
      unwrapEpoch: server.unwrapEpoch,
      userIds,
      yieldToUi,
    });
    server.send("10", at(8, 31));
    server.resetCounts();
    const before = decrypts;
    const next = await refresh(server, first.held, at(8, 32));
    expect(decrypts - before).toBe(1);
    expect(server.counts()).toEqual({ epochLists: 0, ranges: 1, unwraps: 0 });
    expect(server.ranges[0]?.fromHour).toBe(day.start / HOUR_MS + 8);
    await expectSameAsFullLoad(server, next, at(8, 32));

    server.send("20", at(5, 7));
    server.resetCounts();
    const late = await refresh(server, next.held, at(8, 33));
    expect(server.ranges[0]?.fromHour).toBe(day.start / HOUR_MS + 5);
    await expectSameAsFullLoad(server, late, at(8, 33));
  });

  test("a first load without an epoch's key opens its points once the key arrives", async () => {
    const server = startedServer();
    server.addEpoch("epoch-2", at(7));
    server.addStream("13", "alice", "epoch-2");
    server.sendEvery("13", at(7), at(8), 10 * MINUTE_MS);
    const first = await fullLoad({ ...server, unwrapEpoch: async () => null });
    const next = await refresh(server, { ...first.held, fetchedHour: at(8) / HOUR_MS }, at(8, 31));
    expect(next.devices.map((device) => device.undecryptable)).toEqual([0, 0]);
    await expectSameAsFullLoad(server, next, at(8, 31));
  });

  test("follows a stop that the phone keeps extending in place", async () => {
    const server = startedServer();
    const pointId = server.send("10", at(8, 31), 51.5, { until: at(8, 34) });
    const first = await refresh(server, undefined, at(8, 35));
    server.send("10", at(8, 31), 51.5, { pointId, until: at(8, 49) });
    const before = decrypts;
    const next = await refresh(server, first.held, at(8, 50));
    expect(decrypts - before).toBe(1);
    await expectSameAsFullLoad(server, next, at(8, 50));
  });

  test("picks up a stop closed at the end of its hour after that hour was last loaded", async () => {
    const server = startedServer();
    const pointId = server.send("10", at(8, 31), 51.5, { until: at(8, 36) });
    const first = await refresh(server, undefined, at(9, 1));
    server.send("10", at(8, 31), 51.5, { pointId, until: at(9) });
    server.send("10", at(9), 51.5, { until: at(9, 2) });
    const next = await refresh(server, first.held, at(9, 3));
    await expectSameAsFullLoad(server, next, at(9, 3));
    server.resetCounts();
    await refresh(server, next.held, at(9, 4));
    expect(server.ranges[0]?.fromHour).toBe(day.start / HOUR_MS + 9);
  });

  test("picks up the end of the day's last stop when it is uploaded after midnight", async () => {
    const server = startedServer();
    const pointId = server.send("10", at(23, 20), 51.5, { until: at(23, 52) });
    const first = await refresh(server, undefined, at(24, 0.5));
    server.send("10", at(23, 20), 51.5, { pointId, until: at(24) });
    const next = await refresh(server, first.held, at(24, 5));
    expect(server.ranges.at(-1)?.fromHour).toBe(day.start / HOUR_MS + 23);
    await expectSameAsFullLoad(server, next, at(24, 5));
  });

  test("picks up a stop closed between asking for the hour counts and asking for the points", async () => {
    const server = startedServer();
    const pointId = server.send("10", at(8, 31), 51.5, { until: at(8, 56) });
    const first = await refresh(server, undefined, at(9, 1));
    const countsBeforeUpload = server.historyHours();
    server.send("10", at(8, 31), 51.5, { pointId, until: at(9) });
    server.send("10", at(9), 51.5, { until: at(9, 2) });
    const second = await refresh(server, first.held, at(9, 2), day, countsBeforeUpload);
    const third = await refresh(server, second.held, at(9, 3));
    await expectSameAsFullLoad(server, third, at(9, 3));
    server.resetCounts();
    await refresh(server, third.held, at(9, 4));
    expect(server.ranges[0]?.fromHour).toBe(day.start / HOUR_MS + 9);
  });

  test("without hour counts, fetches the whole day again but decrypts only new points", async () => {
    const server = startedServer();
    server.addStream("12", "alice", "epoch-1", "rev-1", "alice-tablet");
    server.sendEvery("12", at(3), at(4), 10 * MINUTE_MS);
    const first = await refresh(server, undefined, at(8, 30));
    server.dropStream("12");
    server.send("10", at(8, 31));
    server.resetCounts();
    const before = decrypts;
    const next = await refreshTimelineDay({
      day,
      fetchRange: server.fetchRange,
      groupId,
      held: first.held,
      listEpochs: server.listEpochs,
      now: at(8, 32),
      serverHours: null,
      unwrapEpoch: server.unwrapEpoch,
      userIds,
      yieldToUi,
    });
    expect(server.ranges[0]).toMatchObject({ fromHour: day.start / HOUR_MS });
    expect(server.ranges[0]?.cursor).toBeUndefined();
    expect(decrypts - before).toBe(1);
    await expectSameAsFullLoad(server, next, at(8, 32));
  });

  test("drops points the server no longer has", async () => {
    const server = startedServer();
    server.addStream("12", "alice", "epoch-1", "rev-1", "alice-tablet");
    server.sendEvery("12", at(3), at(4), 10 * MINUTE_MS);
    const first = await refresh(server, undefined, at(8, 30));
    expect(first.devices.map((device) => device.deviceId)).toContain("alice-tablet");

    server.dropStream("12");
    const next = await refresh(server, first.held, at(8, 31));
    expect(next.devices.map((device) => device.deviceId)).not.toContain("alice-tablet");
    await expectSameAsFullLoad(server, next, at(8, 31));
  });

  test("refetches the hour before the day when late points change it", async () => {
    const server = startedServer();
    const first = await refresh(server, undefined, at(8, 30));
    server.send("20", at(-1, 50));
    server.resetCounts();
    const next = await refresh(server, first.held, at(8, 31));
    expect(server.ranges[0]).toMatchObject({ fromHour: day.start / HOUR_MS });
    expect(server.ranges[0]?.cursor).toBeUndefined();
    await expectSameAsFullLoad(server, next, at(8, 31));
  });

  test("refetches the whole day when the last hour before the day moves with the same count", async () => {
    const server = fakeServer();
    server.addEpoch("epoch-1", day.start - 40 * HOUR_MS);
    server.addStream("10", "alice", "epoch-1");
    server.send("10", at(-3));
    server.send("10", at(-3, 30));
    server.sendEvery("10", at(6), at(8, 30), 10 * MINUTE_MS);
    const first = await refresh(server, undefined, at(8, 30));
    server.send("10", at(-2));
    server.send("10", at(-2, 30));
    server.resetCounts();
    const next = await refresh(server, first.held, at(8, 31));
    expect(server.ranges[0]).toMatchObject({ fromHour: day.start / HOUR_MS });
    expect(server.ranges[0]?.cursor).toBeUndefined();
    await expectSameAsFullLoad(server, next, at(8, 31));
  });

  test("keeps trying an epoch it can't open and counts its points as undecryptable", async () => {
    const server = startedServer();
    server.addEpoch("epoch-2", at(7));
    server.addStream("13", "alice", "epoch-2");
    server.sendEvery("13", at(7), at(8), 10 * MINUTE_MS);
    const unreadable = { ...server, unwrapEpoch: async () => null };
    const first = await refresh(unreadable, undefined, at(8, 30));
    expect(
      first.devices.find((device) => device.deviceId === "alice-phone")?.undecryptable,
    ).toBeGreaterThan(0);
    const sealedIn = (held: Held) =>
      [...held.streams.values()]
        .flatMap(({ hours }) => [...hours.values()].flat())
        .filter((point) => point.sealed !== null).length;
    const sealedBefore = sealedIn(first.held);
    server.resetCounts();
    const next = await refresh(server, first.held, at(8, 31));
    expect(server.counts().epochLists).toBeGreaterThan(0);
    expect(next.devices.find((device) => device.deviceId === "alice-phone")?.undecryptable).toBe(0);
    expect(sealedIn(first.held)).toBe(sealedBefore);
    expect(sealedIn(next.held)).toBe(0);
    await expectSameAsFullLoad(server, next, at(8, 31));
  });

  test("measures a busy day: refreshes cost a page, a full reload costs the whole day", async () => {
    const server = fakeServer();
    server.addEpoch("epoch-1", day.start - 40 * HOUR_MS);
    const busy = ["alice", "bob", "carol", "dan", "erin"];
    busy.forEach((userId, index) => {
      server.addStream(String(index + 1), userId, "epoch-1");
      server.sendEvery(String(index + 1), at(0), at(18), 60_000);
    });
    const busyLoad = { userIds: busy, yieldToUi };
    let now = at(18);

    server.resetCounts();
    const startDecrypts = decrypts;
    await loadTimelineDay({
      ...busyLoad,
      day,
      fetchRange: server.fetchRange,
      groupId,
      listEpochs: server.listEpochs,
      unwrapEpoch: server.unwrapEpoch,
    });
    const fullCost = { ...server.counts(), decrypts: decrypts - startDecrypts };

    let loaded = await refreshTimelineDay({
      ...busyLoad,
      day,
      fetchRange: server.fetchRange,
      groupId,
      held: undefined,
      listEpochs: server.listEpochs,
      now,
      serverHours: server.historyHours(),
      unwrapEpoch: server.unwrapEpoch,
    });
    const minutes = 10;
    server.resetCounts();
    const refreshDecrypts = decrypts;
    for (let minute = 0; minute < minutes; minute += 1) {
      for (const index of busy.keys()) {
        server.sendEvery(String(index + 1), now, now + MINUTE_MS, 60_000);
      }
      now += MINUTE_MS;
      loaded = await refreshTimelineDay({
        ...busyLoad,
        day,
        fetchRange: server.fetchRange,
        groupId,
        held: loaded.held,
        listEpochs: server.listEpochs,
        now,
        serverHours: server.historyHours(),
        unwrapEpoch: server.unwrapEpoch,
      });
    }
    const refreshCost = {
      ...server.counts(),
      decrypts: (decrypts - refreshDecrypts) / minutes,
      ranges: server.counts().ranges / minutes,
    };
    console.log("busy day, 5 people every minute until 18:00", { fullCost, refreshCost });
    expect(fullCost).toEqual({ decrypts: 5_400, epochLists: 1, ranges: 3, unwraps: 1 });
    expect(refreshCost).toEqual({ decrypts: 5, epochLists: 0, ranges: 1, unwraps: 0 });
    expect(loaded.devices.reduce((total, device) => total + device.points.length, 0)).toBe(
      5_400 + 50,
    );
  });

  test("starts a new day afresh even when handed the day before", async () => {
    const server = startedServer();
    const first = await refresh(server, undefined, at(23, 59));
    const nextDay = dayAt("2026-07-15");
    server.send("10", nextDay.start + 5 * MINUTE_MS);
    server.resetCounts();
    const next = await refresh(server, first.held, nextDay.start + 6 * MINUTE_MS, nextDay);
    expect(server.ranges[0]).toMatchObject({ fromHour: nextDay.start / HOUR_MS });
    expect(server.ranges[0]?.cursor).toBeUndefined();
    expect(server.counts().epochLists).toBe(1);
    expect(next.held.dayKey).toBe("2026-07-15");
    const full = await fullLoad(server, nextDay);
    expect(sorted(next.devices)).toEqual(sorted(full.devices));
    expect(next.devices.flatMap((device) => device.points.map((point) => point.time))).toEqual(
      expect.arrayContaining([nextDay.start + 5 * MINUTE_MS]),
    );
  });
});
