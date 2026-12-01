import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import React, { act } from "react";
import { createRoot, type Root } from "test-renderer";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

type Viewer = {
  id: string;
  browser: string | null;
  linkedAt: Date;
  lastUsedAt: Date;
  linkedBy: { name: string; isCurrent: boolean };
};

const refetchViewers = mock(async () => {});
let viewers: { data: Viewer[] | undefined; isError: boolean; isPending: boolean } = {
  data: [],
  isError: false,
  isPending: false,
};
let pendingSignOuts: { isPaused: boolean; variables: { sessionId: string } }[] = [];
let focused = true;
let viewerQueryOptions: { refetchInterval?: number; subscribed?: boolean } | null = null;

const View = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
mock.module("expo-router", () => ({
  Link: View,
  router: { dismissTo: () => {} },
  useFocusEffect: () => {},
}));
mock.module("@react-navigation/native", () => ({ useIsFocused: () => focused }));
mock.module("lucide-react-native", () => ({ MonitorIcon: () => null, PlusIcon: () => null }));
mock.module("react-hook-form", () => ({
  useForm: () => ({
    control: {},
    handleSubmit: () => () => {},
    reset: () => {},
    setValue: () => {},
    watch: () => "phone",
  }),
}));
mock.module("@hookform/resolvers/zod", () => ({ zodResolver: () => {} }));
mock.module("@tanstack/react-query", () => ({
  useMutation: () => ({ isPending: false, mutateAsync: async () => {} }),
  useMutationState: ({
    select,
  }: {
    select: (mutation: { state: (typeof pendingSignOuts)[number] }) => unknown;
  }) => pendingSignOuts.map((state) => select({ state })),
  useQuery: (options: { key?: string; refetchInterval?: number; subscribed?: boolean }) => {
    if (options.key === "viewers") viewerQueryOptions = options;
    return options.key === "viewers"
      ? { ...viewers, refetch: refetchViewers }
      : options.key === "devices"
        ? { data: [], isError: false, isPending: false, refetch: async () => {} }
        : { data: undefined, isError: false, isPending: false, refetch: async () => {} };
  },
  useQueryClient: () => ({ invalidateQueries: async () => {} }),
}));
mock.module("react-native", () => ({ Pressable: View, ScrollView: View, View }));
mock.module("../components/headers/ScreenHeader.tsx", () => ({ ScreenHeader: () => null }));
mock.module("../components/LocationSharingCard.tsx", () => ({ LocationSharingCard: () => null }));
mock.module("../components/LoadingIndicator.tsx", () => ({ LoadingIndicator: () => null }));
mock.module("../components/ui/Button.tsx", () => ({
  Button: ({
    children,
    disabled,
    onPress,
  }: {
    children?: React.ReactNode;
    disabled?: boolean;
    onPress?: () => void;
  }) => React.createElement("mock-button", { disabled: disabled ?? false, onPress }, children),
}));
mock.module("../components/ui/Dialog.tsx", () => ({
  Dialog: () => null,
  DialogContent: View,
  DialogHeader: View,
  DialogTitle: View,
}));
mock.module("../components/ui/Icon.tsx", () => ({ Icon: () => null }));
mock.module("../components/ui/Input.tsx", () => ({ Input: () => null }));
mock.module("../components/ui/List.tsx", () => ({
  ListSection: View,
  ListRow: ({
    onPress,
    subtitle,
    title,
    trailing,
  }: {
    onPress?: () => void;
    subtitle?: string;
    title: string;
    trailing?: React.ReactNode;
  }) => React.createElement("mock-row", { onPress, subtitle, title }, trailing),
}));
mock.module("../components/ui/Text.tsx", () => ({ Text: View }));
mock.module("../hooks/useLiveTrackingPositions.ts", () => ({
  useLiveTrackingPositions: () => ({ positions: [] }),
}));
mock.module("../lib/alert.ts", () => ({ Alert: { alert: () => {} } }));
mock.module("../lib/api.ts", () => ({
  trpc: {
    account: {
      listDevices: { queryKey: () => [], queryOptions: () => ({ key: "devices" }) },
      locationSharing: { queryOptions: () => ({ key: "sharing" }) },
      updateDevice: { mutationOptions: () => ({}) },
    },
    groupMembership: {
      list: { queryOptions: () => ({ key: "groups" }) },
      listMemberDevices: { pathKey: () => [] },
    },
    viewerLink: {
      list: { queryKey: () => [], queryOptions: () => ({ key: "viewers" }) },
      signOut: { mutationKey: () => ["viewerLink.signOut"], mutationOptions: () => ({}) },
    },
  },
}));
mock.module("../lib/auth-client.ts", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "user-1" } } }) },
}));
mock.module("../lib/deviceIcons.ts", () => ({
  deviceIconFor: () => ({ icon: () => null, label: "Phone" }),
  selectableDeviceIcons: [],
}));
mock.module("../lib/locationSharing.ts", () => ({ serverNow: () => Date.now() }));
mock.module("../lib/thisDeviceNoun.ts", () => ({ thisDeviceNoun: () => "phone" }));

const { default: DevicesScreen } = await import("../app/account/devices.tsx");
const { takeScannerOpening } = await import("../lib/scannerEntry.ts");

let root: Root | null = null;

const renderScreen = async () => {
  root = createRoot();
  await act(async () => root?.render(<DevicesScreen />));
};

const rows = () =>
  (root?.container.queryAll((item) => item.type === "mock-row") ?? []).map((row) => ({
    ...(row.props as { onPress?: () => void; subtitle?: string; title: string }),
    button: row.queryAll((item) => item.type === "mock-button")[0],
  }));

const viewerRows = () =>
  rows().filter(({ title }) => !["Add a device", "Link a web viewer"].includes(title));

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

const viewer = (overrides: Partial<Viewer>): Viewer => ({
  id: "viewer-1",
  browser: "Chrome on Windows",
  linkedAt: new Date("2026-12-01T21:04:00"),
  lastUsedAt: minutesAgo(5),
  linkedBy: { name: "Alice’s Pixel", isCurrent: false },
  ...overrides,
});

beforeEach(() => {
  viewers = { data: [], isError: false, isPending: false };
  pendingSignOuts = [];
  focused = true;
  viewerQueryOptions = null;
  refetchViewers.mockClear();
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
});

test("the Web viewers list says it's loading instead of looking empty", async () => {
  viewers = { data: undefined, isError: false, isPending: true };
  await renderScreen();

  expect(viewerRows().map(({ title }) => title)).toEqual(["Loading web viewers…"]);
});

test("a Web viewers list that couldn't load says so and can be tried again", async () => {
  viewers = { data: undefined, isError: true, isPending: false };
  await renderScreen();

  const [failed] = viewerRows();
  expect(failed?.title).toBe("Couldn’t load web viewers");
  const tryAgain = failed?.button;
  if (!tryAgain) throw new Error("Missing Try again");
  await act(async () => (tryAgain.props as { onPress: () => void }).onPress());
  expect(refetchViewers).toHaveBeenCalledTimes(1);
});

test("web viewer rows show the browser, which phone linked it and when, and coarse use", async () => {
  viewers = {
    data: [
      viewer({
        id: "viewer-1",
        browser: "a browser on Windows",
        lastUsedAt: minutesAgo(59),
        linkedBy: { name: "Sam’s Pixel", isCurrent: true },
      }),
      viewer({ id: "viewer-2", browser: null, lastUsedAt: minutesAgo(185) }),
    ],
    isError: false,
    isPending: false,
  };
  await renderScreen();

  const [first, second] = viewerRows();
  expect(first?.title).toBe("A browser on Windows");
  expect(first?.subtitle).toMatch(/^Linked by this phone on .+ at .+\nUsed in the last hour$/);
  expect(first?.subtitle).toContain(
    new Date("2026-12-01T21:04:00").toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
    }),
  );
  expect(second?.title).toBe("Web viewer");
  expect(second?.subtitle).toMatch(/^Linked by Alice’s Pixel on .+\nLast used 3h ago$/);
});

test("a sign-out waiting for a connection says so and disables only that row", async () => {
  viewers = {
    data: [viewer({ id: "viewer-1" }), viewer({ id: "viewer-2" })],
    isError: false,
    isPending: false,
  };
  pendingSignOuts = [{ isPaused: true, variables: { sessionId: "viewer-1" } }];
  await renderScreen();

  const [waiting, other] = viewerRows();
  expect(waiting?.subtitle).toContain(
    "Waiting for connection. This web viewer will be signed out when you’re back online.",
  );
  expect(waiting?.button?.props).toMatchObject({ disabled: true });
  expect(other?.subtitle).not.toContain("Waiting for connection");
  expect(other?.button?.props).toMatchObject({ disabled: false });
});

test("Add a device and Link a web viewer open their scanners from the app", async () => {
  await renderScreen();
  const press = (title: string) =>
    rows()
      .find((row) => row.title === title)
      ?.onPress?.();

  press("Link a web viewer");
  expect(takeScannerOpening("linkWebViewer")).toBe(true);
  press("Add a device");
  expect(takeScannerOpening("addDevice")).toBe(true);
});

test("the Web viewers list refreshes every 30 seconds only while Devices is on screen", async () => {
  await renderScreen();
  expect(viewerQueryOptions).toMatchObject({ refetchInterval: 30_000, subscribed: true });

  await act(async () => root?.unmount());
  focused = false;
  await renderScreen();
  expect(viewerQueryOptions).toMatchObject({ refetchInterval: 30_000, subscribed: false });
});
