import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { GroupPlace } from "@openbeacon/client-core/places.ts";

const HOUR = 3_600_000;
const day = { start: Date.UTC(2026, 10, 30), end: Date.UTC(2026, 11, 1), key: "2026-11-30" };
const dayHour = day.start / HOUR;
const home = { latitude: 51.5, longitude: -0.12 };

type DaysFixture = {
  devices: { firstHour: number; hours: { count: number; hour: number }[]; senderUserId: string }[];
  senders: { firstHour: number | null; historyShare: string; userId: string }[];
  windowStart: Date;
};

let historyDays = new Map<string, DaysFixture>();
let loadedDays = new Map<string, unknown>();
let failedDays = new Set<string>();
let dayQueries: {
  enabled: (query: { state: { data: unknown } }) => boolean;
  queryKey: unknown[];
  refetchInterval: (query: { state: { data: unknown; status: string } }) => number | false;
}[] = [];

mock.module("react", () => ({ useMemo: (make: () => unknown) => make() }));
mock.module("./viewer.tsx", () => ({
  useViewer: () => ({
    api: {},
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
          dataUpdatedAt: day.end,
          isError: kind === "viewerDay" && failedDays.has(groupId),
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
    senderUserId: person.userId,
  })),
  senders: people.map((person) => ({
    firstHour: person.firstHour ?? null,
    historyShare: "MAXIMUM",
    userId: person.userId,
  })),
  windowStart: new Date(day.start - 14 * 24 * HOUR),
});

const loadedFor = (userIds: string[], hours = [8, 9, 10]) => ({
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
  joinStart: null,
  loadedAt: day.end,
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
    isToday: true,
    pausedDeviceIds: new Set(),
    places,
    reload,
  });

beforeEach(() => {
  historyDays = new Map();
  loadedDays = new Map();
  failedDays = new Set();
  dayQueries = [];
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

    rowsFor({ groups, reload: false });
    const [quiet] = dayQueries;
    expect(quiet?.refetchInterval({ state: { data: loadedFor(["bob"]), status: "success" } })).toBe(
      false,
    );
    expect(quiet?.enabled({ state: { data: undefined } })).toBe(true);
    expect(quiet?.enabled({ state: { data: loadedFor(["bob"]) } })).toBe(false);

    rowsFor({ groups, reload: true });
    const [shown] = dayQueries;
    expect(shown?.refetchInterval({ state: { data: loadedFor(["bob"]), status: "success" } })).toBe(
      60_000,
    );
    expect(shown?.enabled({ state: { data: loadedFor(["bob"]) } })).toBe(true);
  });
});
