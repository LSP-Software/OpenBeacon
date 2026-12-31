import { afterEach, beforeEach, describe, expect, mock, setSystemTime, test } from "bun:test";
import type { GroupPlace } from "@openbeacon/client-core/places.ts";

const { QueryClient, QueryObserver } = await import("@tanstack/react-query");

const HOUR = 3_600_000;
const day = { start: Date.UTC(2026, 10, 30), end: Date.UTC(2026, 11, 1), key: "2026-11-30" };
const dayHour = day.start / HOUR;
const home = { latitude: 51.5, longitude: -0.12 };

type DaysFixture = {
  devices: {
    firstHour: number;
    hours: { count: number; hour: number }[];
    senderDeviceId: string;
    senderUserId: string;
  }[];
  senders: { firstHour: number | null; historyShare: string; userId: string }[];
  windowStart: Date;
};

let historyDays = new Map<string, DaysFixture>();
let loadedDays = new Map<string, unknown>();
let failedDays = new Set<string>();
let failedHistoryDays = new Set<string>();
let historyDaysUpdatedAt = day.end;
let dayQueries: {
  enabled: (query: { state: { data: unknown } }) => boolean;
  queryFn: (context: { queryKey: unknown[]; signal: AbortSignal }) => Promise<unknown>;
  queryKey: unknown[];
  refetchInterval: (query: { state: { data: unknown; status: string } }) => number | false;
  staleTime: (query: { state: { data: unknown } }) => number;
}[] = [];
let queryClient = new QueryClient();
let rangeRequests: { cursor?: { capturedHour: number }; fromHour: number; toHour: number }[] = [];
const api = {
  groupEpoch: {
    listEpochKeyWraps: { query: async () => ({ epochs: [], nextCursor: null }) },
  },
  groupTracking: {
    historyRange: {
      query: async (input: (typeof rangeRequests)[number]) => {
        rangeRequests.push(input);
        return { cursor: null, hasMore: false, lookback: [], points: [], streams: [] };
      },
    },
  },
};

mock.module("react", () => ({ useMemo: (make: () => unknown) => make() }));
mock.module("./viewer.tsx", () => ({
  useViewer: () => ({
    api,
    keys: { deviceId: "alice-phone", devicePrivateKey: "", historyKeys: [], userId: "alice" },
    trpc: {
      groupTracking: {
        historyDays: {
          queryOptions: (input: { groupId: string }) => ({
            queryKey: ["historyDays", input.groupId],
          }),
        },
      },
    },
  }),
}));
mock.module("@tanstack/react-query", () => ({
  useQueryClient: () => queryClient,
  useQueries: ({
    combine,
    queries,
  }: {
    combine: (results: unknown[]) => unknown;
    queries: { queryKey: unknown[] }[];
  }) => {
    if (queries.some((query) => query.queryKey[0] === "viewerDay")) {
      dayQueries = queries as typeof dayQueries;
    }
    return combine(
      queries.map((query) => {
        const [kind, groupId] = query.queryKey as [string, string];
        const data = kind === "viewerDay" ? loadedDays.get(groupId) : historyDays.get(groupId);
        return {
          data,
          dataUpdatedAt: kind === "viewerDay" ? day.end : historyDaysUpdatedAt,
          isError: (kind === "viewerDay" ? failedDays : failedHistoryDays).has(groupId),
        };
      }),
    );
  },
}));

const { useDayRows } = await import("./dayBoard.ts");

const place = (id: string, name: string): GroupPlace => ({
  algorithm: "a",
  ciphertext: "c",
  createdAt: new Date(day.start),
  createdByUserId: "alice",
  emoji: "📍",
  epochId: "e",
  geometry: { ...home, radiusMeters: 150, v: 1 },
  id,
  kind: "placeGeometry",
  name,
  nonce: "n",
  senderDeviceId: "alice-phone",
  updatedAt: new Date(day.start),
  updatedByUserId: null,
});

const daysFor = (
  people: { firstHour?: number | null; points: number; userId: string }[],
): DaysFixture => ({
  devices: people.map((person) => ({
    firstHour: dayHour - 24 * 14,
    hours: [{ count: person.points, hour: dayHour + 8 }],
    senderDeviceId: `${person.userId}-phone`,
    senderUserId: person.userId,
  })),
  senders: people.map((person) => ({
    firstHour: person.firstHour ?? null,
    historyShare: "MAXIMUM",
    userId: person.userId,
  })),
  windowStart: new Date(day.start - 14 * 24 * HOUR),
});

const loadedFor = (userIds: string[], hours = [8, 9, 10], loadedAt = day.end) => ({
  devices: userIds.map((userId) => ({
    deviceId: `${userId}-phone`,
    points: hours.map((hour) => ({
      ...home,
      accuracy: 5,
      battery: null,
      pointId: `${userId}-${hour}`,
      revisionPrefix: "r",
      speed: 0,
      streamId: "s",
      time: day.start + hour * HOUR,
    })),
    undecryptable: 0,
    userId,
  })),
  held: { fetchedHour: Math.floor(loadedAt / HOUR) },
  joinStart: null,
  loadedAt,
});

const rowsFor = ({
  groups,
  places = new Map(),
  reload = true,
}: {
  groups: { id: string; members: { userId: string }[] }[];
  places?: Map<string, GroupPlace[]>;
  reload?: boolean;
}) =>
  useDayRows({
    day,
    groups,
    pausedDeviceIds: new Set(),
    places,
    reload,
  });

beforeEach(() => {
  queryClient = new QueryClient();
  rangeRequests = [];
  historyDays = new Map();
  loadedDays = new Map();
  failedDays = new Set();
  failedHistoryDays = new Set();
  historyDaysUpdatedAt = day.end;
  dayQueries = [];
});

afterEach(() => {
  setSystemTime();
  queryClient.clear();
});

describe("day board rows", () => {
  test("use the Places of the person's own group when an earlier group is hidden", () => {
    historyDays.set("family", daysFor([{ points: 3, userId: "bob" }]));
    loadedDays.set("family", loadedFor(["bob"]));
    const { rows } = rowsFor({
      groups: [{ id: "family", members: [{ userId: "bob" }] }],
      places: new Map([
        ["football", [place("pitch", "Football pitch")]],
        ["family", [place("home", "Home")]],
      ]),
    });
    expect(rows.get("bob")?.places.map((item) => item.name)).toEqual(["Home"]);
  });

  test("take a person in two groups from the group that shows the most of their history", () => {
    historyDays.set("football", daysFor([{ firstHour: dayHour + 6, points: 3, userId: "bob" }]));
    historyDays.set("family", daysFor([{ points: 3, userId: "bob" }]));
    loadedDays.set("football", loadedFor(["bob"]));
    loadedDays.set("family", loadedFor(["bob"]));
    const { rows } = rowsFor({
      groups: [
        { id: "football", members: [{ userId: "bob" }] },
        { id: "family", members: [{ userId: "bob" }] },
      ],
      places: new Map([
        ["football", [place("pitch", "Football pitch")]],
        ["family", [place("home", "Home")]],
      ]),
    });
    expect(rows.get("bob")?.historyStart).toBe(day.start - 14 * 24 * HOUR);
    expect(rows.get("bob")?.places.map((item) => item.name)).toEqual(["Home"]);
  });

  test("take a person whose whole day two groups cover from the group with more of it", () => {
    historyDays.set(
      "football",
      daysFor([{ firstHour: dayHour - 24 * 20, points: 1, userId: "bob" }]),
    );
    historyDays.set("family", daysFor([{ firstHour: dayHour - 24, points: 3, userId: "bob" }]));
    loadedDays.set("football", loadedFor(["bob"], [8]));
    loadedDays.set("family", loadedFor(["bob"]));
    const { rows } = rowsFor({
      groups: [
        { id: "football", members: [{ userId: "bob" }] },
        { id: "family", members: [{ userId: "bob" }] },
      ],
      places: new Map([
        ["football", [place("pitch", "Football pitch")]],
        ["family", [place("home", "Home")]],
      ]),
    });
    expect(rows.get("bob")?.places.map((item) => item.name)).toEqual(["Home"]);
  });

  test("load and show every member of a group whose day is over the old point budget", () => {
    historyDays.set(
      "family",
      daysFor([
        { points: 11_000, userId: "alice" },
        { points: 5_000, userId: "bob" },
        { points: 4_000, userId: "carol" },
      ]),
    );
    loadedDays.set("family", loadedFor(["alice", "bob", "carol"]));
    const { failed, rows } = rowsFor({
      groups: [
        { id: "family", members: [{ userId: "bob" }, { userId: "carol" }, { userId: "alice" }] },
      ],
    });
    expect(dayQueries[0]?.queryKey[3]).toEqual(["alice", "bob", "carol"]);
    expect([...rows.keys()].toSorted()).toEqual(["alice", "bob", "carol"]);
    expect(failed.size).toBe(0);
  });

  test("flag people whose day couldn't load unless another group shows them, and retry", () => {
    historyDays.set(
      "family",
      daysFor([
        { points: 3, userId: "bob" },
        { points: 3, userId: "carol" },
      ]),
    );
    historyDays.set("football", daysFor([{ points: 3, userId: "bob" }]));
    failedDays.add("family");
    loadedDays.set("football", loadedFor(["bob"]));
    const { failed, rows } = rowsFor({
      groups: [
        { id: "family", members: [{ userId: "bob" }, { userId: "carol" }] },
        { id: "football", members: [{ userId: "bob" }] },
      ],
      reload: false,
    });
    expect([...failed]).toEqual(["carol"]);
    expect(rows.has("bob")).toBe(true);
    expect(dayQueries[0]?.refetchInterval({ state: { data: undefined, status: "error" } })).toBe(
      60_000,
    );
  });

  test("stop reloading today once loaded while nothing shows the rows", () => {
    historyDays.set("family", daysFor([{ points: 3, userId: "bob" }]));
    const groups = [{ id: "family", members: [{ userId: "bob" }] }];
    const today = loadedFor(["bob"], [8, 9, 10], day.start + 10.5 * HOUR);

    rowsFor({ groups, reload: false });
    const [quiet] = dayQueries;
    expect(quiet?.refetchInterval({ state: { data: today, status: "success" } })).toBe(false);
    expect(quiet?.enabled({ state: { data: undefined } })).toBe(true);
    expect(quiet?.enabled({ state: { data: today } })).toBe(false);

    rowsFor({ groups, reload: true });
    const [shown] = dayQueries;
    expect(shown?.refetchInterval({ state: { data: today, status: "success" } })).toBe(60_000);
    expect(shown?.enabled({ state: { data: today } })).toBe(true);
  });

  test("keep loading a day until phones have had time to upload its end, then leave it alone", () => {
    historyDays.set("family", daysFor([{ points: 3, userId: "bob" }]));
    rowsFor({ groups: [{ id: "family", members: [{ userId: "bob" }] }] });
    const [query] = dayQueries;
    const loadedAt = (minutesAfterMidnight: number) => ({
      state: {
        data: loadedFor(["bob"], [8], day.end + minutesAfterMidnight * 60_000),
        status: "success",
      },
    });

    for (const minutes of [-1, 0, 1, 14]) {
      expect(query?.staleTime(loadedAt(minutes))).toBe(60_000);
      expect(query?.refetchInterval(loadedAt(minutes))).toBe(60_000);
    }
    expect(query?.staleTime(loadedAt(15))).toBe(Infinity);
    expect(query?.refetchInterval(loadedAt(15))).toBe(false);
  });

  test("keep loading a finished day until a late upload has been filled in", () => {
    historyDays.set("family", daysFor([{ points: 3, userId: "bob" }]));
    rowsFor({ groups: [{ id: "family", members: [{ userId: "bob" }] }] });
    const [query] = dayQueries;
    const loadedFrom = (fetchedHour: number) => ({
      state: {
        data: { ...loadedFor(["bob"], [8], day.end + 15 * 60_000), held: { fetchedHour } },
        status: "success",
      },
    });

    expect(query?.staleTime(loadedFrom(dayHour + 9))).toBe(60_000);
    expect(query?.refetchInterval(loadedFrom(dayHour + 9))).toBe(60_000);
    expect(query?.staleTime(loadedFrom(dayHour + 23))).toBe(Infinity);
    expect(query?.refetchInterval(loadedFrom(dayHour + 23))).toBe(false);
  });

  test("reload today from the last loaded hour, keeping the day already loaded", async () => {
    setSystemTime(new Date(day.start + 10.5 * HOUR));
    historyDays.set("family", { ...daysFor([]), devices: [] });
    rowsFor({ groups: [{ id: "family", members: [{ userId: "bob" }] }] });
    const [query] = dayQueries;
    if (!query) throw new Error("No day query");
    const options = { queryFn: query.queryFn, queryKey: query.queryKey };

    await queryClient.fetchQuery(options);
    setSystemTime(new Date(day.start + 10.6 * HOUR));
    await queryClient.fetchQuery({ ...options, staleTime: 0 });

    expect(rangeRequests.map(({ cursor, fromHour }) => [fromHour, cursor?.capturedHour])).toEqual([
      [dayHour, undefined],
      [dayHour + 10, dayHour + 9],
    ]);
  });

  test("make no request while folded and live, and reload as soon as the board shows", async () => {
    setSystemTime(new Date(day.start + 10.5 * HOUR));
    historyDays.set("family", daysFor([{ points: 3, userId: "bob" }]));
    const groups = [{ id: "family", members: [{ userId: "bob" }] }];
    let loads = 0;
    const counted = (query: (typeof dayQueries)[number] | undefined) => {
      if (!query) throw new Error("No day query");
      return {
        ...query,
        queryFn: async () => {
          loads += 1;
          return loadedFor(["bob"]);
        },
      };
    };
    rowsFor({ groups, reload: false });
    const folded = counted(dayQueries[0]);
    queryClient.setQueryData(folded.queryKey, loadedFor(["bob"], [8], Date.now() - 5 * 60_000), {
      updatedAt: Date.now() - 5 * 60_000,
    });

    const observer = new QueryObserver(queryClient, folded);
    const unsubscribe = observer.subscribe(() => {});
    await Bun.sleep(0);
    expect(loads).toBe(0);

    rowsFor({ groups, reload: true });
    observer.setOptions(counted(dayQueries[0]));
    await Bun.sleep(0);
    expect(loads).toBe(1);
    unsubscribe();
  });

  test("reload the whole day while the group's hour counts fail or haven't refreshed since the last load", async () => {
    historyDays.set("family", { ...daysFor([]), devices: [] });
    const groups = [{ id: "family", members: [{ userId: "bob" }] }];
    const loadAt = async (hours: number) => {
      setSystemTime(new Date(day.start + hours * HOUR));
      rowsFor({ groups });
      const [query] = dayQueries;
      if (!query) throw new Error("No day query");
      await queryClient.fetchQuery({
        queryFn: query.queryFn,
        queryKey: query.queryKey,
        staleTime: 0,
      });
      const last = rangeRequests.at(-1);
      return [last?.fromHour, last?.cursor?.capturedHour];
    };

    expect(await loadAt(10.5)).toEqual([dayHour, undefined]);
    failedHistoryDays.add("family");
    expect(await loadAt(10.6)).toEqual([dayHour, undefined]);
    failedHistoryDays.clear();
    historyDaysUpdatedAt = day.start + 10.55 * HOUR;
    expect(await loadAt(10.7)).toEqual([dayHour, undefined]);
    historyDaysUpdatedAt = day.start + 10.75 * HOUR;
    expect(await loadAt(10.8)).toEqual([dayHour + 10, dayHour + 9]);
  });
});
