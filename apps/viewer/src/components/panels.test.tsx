import { beforeEach, describe, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

type RecordedQuery = { enabled?: boolean; queryKey: readonly unknown[]; refetchInterval?: number };

const recorded: RecordedQuery[] = [];
const family = {
  id: "family",
  members: [{ id: "m-alice", image: null, name: "Alice", names: ["Alice"], userId: "alice" }],
  name: "Family",
};
let groups: (typeof family)[] = [];

mock.module("@tanstack/react-query", () => ({
  queryOptions: <Options,>(options: Options) => options,
  useInfiniteQuery: (options: RecordedQuery) => {
    recorded.push(options);
    return options.enabled === false
      ? { data: undefined, fetchStatus: "idle", isError: false, isPending: true }
      : {
          data: { pages: [{ items: [], nextBefore: null }] },
          hasNextPage: false,
          isError: false,
          isPending: false,
        };
  },
  useQueries: () => [],
  useQuery: (options: RecordedQuery) => {
    recorded.push(options);
    return { data: undefined };
  },
}));
mock.module("../viewer.tsx", () => ({
  useViewer: () => ({ api: {}, keys: { userId: "alice" }, resolveEpochKey: async () => null }),
}));
mock.module("../settings.ts", () => ({
  resolveUnits: () => ({ distance: "km", speed: "kmh" }),
  useSettings: () => ({}),
}));
mock.module("../frame.tsx", () => ({
  placeKey: (place: { groupId: string; id: string }) => `${place.groupId}:${place.id}`,
  useFrame: () => ({
    data: {
      getGroupColor: () => "#000000",
      groups,
      now: Date.now(),
      pins: [],
      placePins: [],
      places: groups.map(() => []),
      placesFailed: groups.map(() => false),
      placesFetching: false,
      rows: [],
      shownGroups: groups,
    },
    selectedPlaceKey: null,
    showDrive: () => {},
    showPlace: () => {},
  }),
}));
mock.module("./Panel.tsx", () => ({
  Panel: ({ actions, children }: { actions?: React.ReactNode; children?: React.ReactNode }) => (
    <section>
      {actions}
      {children}
    </section>
  ),
}));

const { HistoryPanel } = await import("./HistoryPanel.tsx");
const { PlacesPanel } = await import("./PlacesPanel.tsx");

beforeEach(() => {
  recorded.length = 0;
  groups = [];
});

describe("an account with no groups", () => {
  test("History says so instead of loading forever", () => {
    const html = renderToStaticMarkup(<HistoryPanel />);
    expect(html).toContain("You’re not in any groups yet. Join or create one in the app.");
    expect(html).not.toContain('aria-label="Loading"');
  });

  test("Places says so instead of showing an empty panel", () => {
    expect(renderToStaticMarkup(<PlacesPanel />)).toContain(
      "You’re not in any groups yet. Join or create one in the app.",
    );
  });
});

describe("an open History panel", () => {
  test("keeps the list and Crash alerts up to date", () => {
    groups = [family];
    renderToStaticMarkup(<HistoryPanel />);
    const intervals = new Map(recorded.map((query) => [query.queryKey[0], query.refetchInterval]));
    expect(intervals.get("viewerHistory")).toBe(60_000);
    expect(intervals.get("viewerCrashAlerts")).toBe(60_000);
    expect(intervals.get("viewerDrives")).toBe(60_000);
  });

  test("filters are toggle buttons, not tabs without panels", () => {
    groups = [family];
    const html = renderToStaticMarkup(<HistoryPanel />);
    expect(html).not.toContain('role="tab"');
    expect(html).toContain('aria-pressed="true"');
  });
});
