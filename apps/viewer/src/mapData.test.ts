import { expect, mock, test } from "bun:test";

type RecordedQuery = {
  enabled?: boolean;
  queryKey: readonly unknown[];
  refetchInterval?: number | ((query: { state: { data: unknown } }) => number | false);
};

const recorded: RecordedQuery[] = [];

const group = {
  id: "family",
  latestEpochId: null,
  latestEpochKey: null,
  members: [
    { id: "m-alice", image: null, name: "Alice", role: "OWNER", userId: "alice" },
    { id: "m-bob", image: null, name: "Bob", role: "MEMBER", userId: "bob" },
  ],
  name: "Family",
};

mock.module("react", () => ({
  useEffect: () => {},
  useMemo: (make: () => unknown) => make(),
  useRef: (current: unknown) => ({ current }),
  useState: (initial: unknown) => [
    typeof initial === "function" ? (initial as () => unknown)() : initial,
    () => {},
  ],
}));
mock.module("@tanstack/react-query", () => ({
  useQueries: ({
    combine,
    queries,
  }: {
    combine: (results: unknown[]) => unknown;
    queries: RecordedQuery[];
  }) => {
    recorded.push(...queries);
    return combine(queries.map(() => ({ data: undefined, isError: false, isFetching: false })));
  },
  useQuery: (options: RecordedQuery) => {
    recorded.push(options);
    return { data: undefined };
  },
  useQueryClient: () => ({ setQueryData: () => {} }),
}));
mock.module("./viewer.tsx", () => ({
  useViewer: () => ({
    api: {},
    groups: [group],
    keys: { deviceId: "alice-phone", devicePrivateKey: "", historyKeys: [], userId: "alice" },
    reportError: () => {},
    resolveEpochKey: async () => null,
    trpc: {
      groupMembership: {
        list: {
          queryKey: () => ["groupMembership.list"],
          queryOptions: () => ({ queryKey: ["groupMembership.list"] }),
        },
        listMemberDevices: {
          queryOptions: (input: { groupId: string }) => ({
            queryKey: ["groupMembership.listMemberDevices", input.groupId],
          }),
        },
      },
    },
  }),
}));
mock.module("./liveTracking.ts", () => ({
  useLiveTracking: () => ({
    dropRemovedDevices: () => {},
    positions: [],
    status: { connection: "ok", groups: {}, membership: "ok", undecryptable: [] },
  }),
}));
mock.module("./settings.ts", () => ({
  useSettings: () => ({ hiddenGroups: [] }),
}));

const { useMapData } = await import("./mapData.ts");

test("everything the map reads keeps refreshing while the viewer is open", () => {
  useMapData();
  const polled = recorded.filter((query) => query.enabled !== false);
  expect(polled.map((query) => query.queryKey[0])).toEqual([
    "viewerNicknames",
    "viewerGroupColors",
    "viewerPlaces",
    "groupMembership.listMemberDevices",
  ]);
  for (const query of polled) expect(query.refetchInterval).toBeDefined();
});

test("Places still syncing refresh every minute, settled Places every five minutes", () => {
  recorded.length = 0;
  useMapData();
  const places = recorded.find((query) => query.queryKey[0] === "viewerPlaces");
  const interval = places?.refetchInterval;
  if (typeof interval !== "function") throw new Error("Places need a refresh interval.");
  expect(interval({ state: { data: [{ geometry: null }] } })).toBe(60_000);
  expect(interval({ state: { data: [{ geometry: {} }] } })).toBe(5 * 60_000);
});
