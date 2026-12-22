import { afterEach, beforeEach, expect, mock, setSystemTime, test } from "bun:test";
import type { RouterInputs, RouterOutputs } from "@openbeacon/api";
import {
  encodeTrackingPoint,
  encryptGroupPayload,
  generateGroupEpochKey,
  TRACKING_POINT_KIND,
} from "@openbeacon/encryption";
import { focusManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "test-renderer";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

type RangeInput = RouterInputs["groupTracking"]["historyRange"];
type RangePage = RouterOutputs["groupTracking"]["historyRange"];
type Days = RouterOutputs["groupTracking"]["historyDays"];

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
const groupId = "group-1";
const epochKey = generateGroupEpochKey();
const dayStart = new Date(2026, 6, 14).getTime();
const at = (hours: number, minutes = 0) => dayStart + hours * HOUR_MS + minutes * MINUTE_MS;

let points: RangePage["points"] = [];
let historyShare: Days["senders"][number]["historyShare"] = "MAXIMUM";
let ranges: RangeInput[] = [];
let daysFail = false;
let rangeFails = false;

const streams = ["user-1", "user-2"].map((senderUserId) => ({
  epochId: "epoch-1",
  epochNumber: 1,
  id: senderUserId.slice(-1),
  revisionPrefix: "rev-1",
  senderDeviceId: `${senderUserId}-phone`,
  senderUserId,
}));

const send = (streamId: string, time: number) => {
  const { ciphertext, nonce } = encryptGroupPayload({
    epochId: "epoch-1",
    epochKey,
    groupId,
    kind: TRACKING_POINT_KIND,
    payload: encodeTrackingPoint({
      accuracy: 8,
      battery: { charging: false, level: 60 },
      latitude: 51.5,
      longitude: -0.12,
      speed: 2,
      stayUntil: null,
      time,
    }),
    senderDeviceId: `user-${streamId}-phone`,
  });
  points.push({
    capturedHour: Math.floor(time / HOUR_MS),
    ciphertext,
    nonce,
    pointId: String(points.length + 1),
    streamId,
  });
};

const historyDays = async (): Promise<Days> => {
  if (daysFail) throw new Error("offline");
  return {
    devices: streams.flatMap(({ id, senderDeviceId, senderUserId }) => {
      const hours = points
        .filter((point) => point.streamId === id)
        .map((point) => point.capturedHour)
        .sort((first, second) => first - second);
      const [firstHour] = hours;
      if (firstHour === undefined) return [];
      return [
        {
          firstHour,
          hours: [...new Set(hours)].map((hour) => ({
            count: hours.filter((item) => item === hour).length,
            hour,
          })),
          senderDeviceId,
          senderUserId,
        },
      ];
    }),
    senders: streams.map(({ senderUserId }) => ({
      firstHour: null,
      historyShare,
      userId: senderUserId,
    })),
    windowStart: new Date(dayStart - 14 * 24 * HOUR_MS),
  };
};

const historyRange = async (input: RangeInput): Promise<RangePage> => {
  ranges.push(input);
  if (rangeFails) throw new Error("offline");
  return {
    cursor: null,
    hasMore: false,
    lookback: [],
    points: points.filter(
      (point) => point.capturedHour >= input.fromHour && point.capturedHour < input.toHour,
    ),
    streams,
  };
};

mock.module("../lib/api.ts", () => ({
  trpc: {
    groupTracking: {
      historyDays: {
        queryOptions: () => ({ queryKey: ["historyDays"], queryFn: historyDays }),
      },
      getLatest: {
        queryOptions: () => ({
          queryKey: ["getLatest"],
          queryFn: async () => ({ points: [], sharing: [] }),
        }),
      },
    },
  },
  trpcClient: {
    groupEpoch: {
      listEpochKeyWraps: {
        query: async () => ({
          epochs: [
            {
              createdAt: new Date(dayStart - 30 * 24 * HOUR_MS),
              deviceWrap: null,
              epochId: "epoch-1",
              epochNumber: 1,
              historyWraps: [],
            },
          ],
          nextCursor: null,
        }),
      },
    },
    groupTracking: { historyRange: { query: historyRange } },
  },
}));
mock.module("../lib/deviceKeys.ts", () => ({
  ensureDeviceKeyRegistration: async () => ({ deviceId: "user-1-phone", userId: "user-1" }),
}));
mock.module("../lib/epochKeys.ts", () => ({ createHistoryKeyReader: () => async () => null }));
mock.module("@openbeacon/client-core/epochKeys.ts", () => ({
  unwrapEpochKeyFromWraps: async () => epochKey,
}));

const { useTimelineDay, useTimelineDays } = await import("./useTimeline.ts");

const userIds = ["user-1", "user-2"];
const seen: ReturnType<typeof useTimelineDay>["timeline"][] = [];

const Probe = ({ personId }: { personId?: string }) => {
  const { days, query, windowStart } = useTimelineDays(groupId, personId);
  const { timeline } = useTimelineDay({
    day: days?.at(-1) ?? null,
    groupId,
    senders: query.data?.senders ?? [],
    userIds,
    windowStart,
  });
  if (timeline !== seen.at(-1)) seen.push(timeline);
  return null;
};

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 60)));

const openTimeline = async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRoot();
  const show = (personId?: string) =>
    act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <Probe {...(personId ? { personId } : {})} />
        </QueryClientProvider>,
      ),
    );
  await show();
  await settle();
  await settle();
  return {
    close: () => act(async () => root.unmount()),
    poll: async () => {
      await act(async () => void (await client.refetchQueries({ queryKey: ["historyDays"] })));
      await settle();
    },
    returnToApp: async () => {
      act(() => focusManager.setFocused(false));
      act(() => focusManager.setFocused(true));
      await settle();
      await settle();
    },
    show,
  };
};

const pointCounts = () => seen.at(-1)?.devices.map((device) => device.pointCount);

beforeEach(() => {
  points = [];
  historyShare = "MAXIMUM";
  daysFail = false;
  rangeFails = false;
  setSystemTime(new Date(at(9, 30)));
  for (let hour = 6; hour <= 9; hour += 1) {
    send("1", at(hour, 5));
    send("2", at(hour, 10));
  }
});

afterEach(() => {
  setSystemTime();
  focusManager.setFocused(undefined);
});

test("an identical poll or picking a person doesn't rebuild the day", async () => {
  const screen = await openTimeline();
  const before = seen.at(-1);
  const builds = seen.length;
  setSystemTime(new Date(at(9, 31)));
  await screen.poll();
  await screen.show("user-2");
  await settle();
  expect(before?.devices).toHaveLength(2);
  expect(seen).toHaveLength(builds);
  await screen.close();
});

test("a poll after midnight moves on to the new day", async () => {
  const screen = await openTimeline();
  const today = seen.at(-1)?.day.key;
  setSystemTime(new Date(at(24, 5)));
  send("1", at(24, 1));
  await screen.poll();
  await settle();
  expect(seen.at(-1)?.day.key).not.toBe(today);
  expect(pointCounts()).toEqual([1]);
  await screen.close();
});

test("returning to the app asks only for hours that changed and rebuilds today once", async () => {
  const screen = await openTimeline();
  expect(pointCounts()).toEqual([4, 4]);
  ranges = [];
  const builds = seen.length;
  setSystemTime(new Date(at(9, 35)));
  send("1", at(9, 32));
  await screen.returnToApp();
  expect(ranges.map(({ fromHour }) => fromHour)).toEqual([Math.floor(at(9) / HOUR_MS)]);
  expect(pointCounts()).toEqual([5, 4]);
  expect(seen.at(-1)?.to).toBe(at(9, 35));
  expect(seen).toHaveLength(builds + 1);

  ranges = [];
  setSystemTime(new Date(at(9, 40)));
  send("2", at(7, 40));
  await screen.returnToApp();
  expect(ranges.map(({ fromHour }) => fromHour)).toEqual([Math.floor(at(7) / HOUR_MS)]);
  expect(pointCounts()).toEqual([5, 5]);
  await screen.close();
});

test("returning to the app drops a removed device's points", async () => {
  const screen = await openTimeline();
  setSystemTime(new Date(at(9, 35)));
  points = points.filter((point) => point.streamId !== "2");
  await screen.returnToApp();
  expect(seen.at(-1)?.devices.map((device) => device.userId)).toEqual(["user-1"]);
  await screen.close();
});

test("returning to the app loads the whole day when the hour counts can't be read", async () => {
  const screen = await openTimeline();
  ranges = [];
  setSystemTime(new Date(at(9, 35)));
  daysFail = true;
  send("1", at(6, 40));
  await screen.returnToApp();
  expect(ranges.map(({ fromHour }) => fromHour)).toEqual([Math.floor(dayStart / HOUR_MS)]);
  expect(pointCounts()).toEqual([5, 4]);
  await screen.close();
});

test("a new history-sharing choice loads the day again from nothing", async () => {
  const screen = await openTimeline();
  ranges = [];
  setSystemTime(new Date(at(9, 35)));
  historyShare = "DAY_1";
  points = points.filter((point) => point.capturedHour >= Math.floor(at(8) / HOUR_MS));
  await screen.returnToApp();
  expect(ranges.at(-1)?.fromHour).toBe(Math.floor(dayStart / HOUR_MS));
  expect(pointCounts()).toEqual([2, 2]);
  await screen.close();
});

test("a new history-sharing choice hides the old route even when the day can't be loaded again", async () => {
  send("1", at(9));
  send("2", at(9));
  const timeline = await openTimeline();
  expect(seen.at(-1)).not.toBeNull();
  historyShare = "LAST_LOCATION";
  rangeFails = true;
  await timeline.poll();
  await settle();
  expect(seen.at(-1)).toBeNull();
  await timeline.close();
});
