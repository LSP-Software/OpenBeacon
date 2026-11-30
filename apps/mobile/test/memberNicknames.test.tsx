import { expect, mock, test } from "bun:test";
import React, { act, type ReactNode } from "react";
import { createRoot } from "test-renderer";
import type { submitEpochChange } from "../lib/groupEncryption.ts";
import type { MapMemberDevice } from "@openbeacon/client-core/mapTrackingTypes.ts";
import type { LiveMapPosition } from "@openbeacon/client-core/mapTrackingTypes.ts";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;
let pending = true;
let records: Record<string, { name: string | null; ciphertext: string }> = {};
let buttons: { label: string; disabled: boolean; onPress: () => void }[] = [];
let input = "";
let positions: LiveMapPosition[] = [];
let memberDevices: MapMemberDevice[] = [];
const mutate = mock(async (_input: unknown) => {});
const group = {
  id: "group",
  members: [{ id: "member", role: "MEMBER", userId: "other", name: "Alice", image: null }],
};
const passthrough = ({ children }: { children?: ReactNode }) =>
  React.createElement(React.Fragment, null, children);
mock.module("@tanstack/react-query", () => ({
  skipToken: Symbol("skipToken"),
  useMutation: () => ({ mutateAsync: mutate, isPending: false }),
  useQueryClient: () => ({ invalidateQueries: async () => {} }),
  useQuery: (options: { queryKey?: unknown[]; select?: (groups: unknown[]) => unknown }) =>
    options.queryKey?.[0] === "personalNicknames"
      ? { data: records, isPending: pending, isFetching: pending, isError: false }
      : options.queryKey?.[0] === "memberDevices"
        ? { data: memberDevices, isPending: false }
        : { data: options.select?.([group]), isPending: false },
}));
mock.module("expo-router", () => ({ useRouter: () => ({ dismissTo: () => {} }) }));
mock.module("@react-navigation/native", () => ({ useIsFocused: () => true }));
mock.module("lucide-react-native", () => ({
  CirclePauseIcon: () => null,
  EllipsisVerticalIcon: () => null,
  LogOutIcon: () => null,
  MapPinIcon: () => null,
  PencilIcon: () => null,
  UserMinusIcon: () => null,
  UserPlusIcon: () => null,
  BackpackIcon: () => null,
  Flower2Icon: () => null,
  HeartIcon: () => null,
  StarIcon: () => null,
  SunIcon: () => null,
  TabletIcon: () => null,
  CarIcon: () => null,
  createLucideIcon: () => () => null,
  HouseIcon: () => null,
  LaptopIcon: () => null,
  SmartphoneIcon: () => null,
  TagIcon: () => null,
  WatchIcon: () => null,
}));
mock.module("react-native", () => ({
  Platform: { OS: "android" },
  View: ({ accessibilityLabel, children }: { accessibilityLabel?: string; children?: ReactNode }) =>
    React.createElement("view", { accessibilityLabel }, children),
  ScrollView: passthrough,
  Pressable: ({
    accessibilityLabel,
    children,
    disabled = false,
    onPress,
  }: {
    accessibilityLabel?: string;
    children?: ReactNode;
    disabled?: boolean;
    onPress?: () => void;
  }) => {
    if (accessibilityLabel && onPress)
      buttons.push({ label: accessibilityLabel, disabled, onPress });
    return React.createElement(React.Fragment, null, children);
  },
  ActivityIndicator: () => null,
  Alert: { alert: () => {} },
  TextInput: ({
    value,
    onChangeText,
  }: {
    value: string;
    onChangeText: (value: string) => void;
  }) => {
    input = value;
    changeInput = onChangeText;
    return null;
  },
}));
let changeInput: (value: string) => void = () => {};
mock.module("../components/ui/Button.tsx", () => ({
  Button: ({
    children,
    disabled = false,
    onPress,
  }: {
    children: React.ReactElement<{ children?: unknown }> | undefined;
    disabled?: boolean;
    onPress: () => void;
  }) => {
    const label = children?.props?.children;
    buttons.push({ label: typeof label === "string" ? label : "", disabled, onPress });
    return null;
  },
}));
mock.module("../components/ui/Text.tsx", () => ({ Text: passthrough }));
mock.module("../components/ui/BottomSheet.tsx", () => ({
  BottomSheet: ({ visible, children }: { visible: boolean; children: ReactNode }) =>
    visible ? children : null,
}));
mock.module("../components/ui/SegmentedControl.tsx", () => ({ SegmentedControl: () => null }));
mock.module("../components/ui/Dialog.tsx", () => ({
  Dialog: ({ open, children }: { open: boolean; children: ReactNode }) => (open ? children : null),
  DialogContent: passthrough,
  DialogHeader: passthrough,
  DialogTitle: passthrough,
}));
mock.module("../components/image/DecryptedAvatarImage.tsx", () => ({
  DecryptedAvatarImage: () => null,
}));
mock.module("../components/ui/Avatar.tsx", () => ({
  Avatar: passthrough,
  AvatarFallback: passthrough,
  AvatarImage: () => null,
}));
mock.module("../components/ui/Icon.tsx", () => ({ Icon: () => null }));
mock.module("../components/ui/List.tsx", () => ({
  ListSection: passthrough,
  ListRow: ({
    title,
    disabled = false,
    onPress,
  }: {
    title: string;
    disabled?: boolean;
    onPress: () => void;
  }) => {
    buttons.push({ label: title, disabled, onPress });
    return null;
  },
}));
mock.module("../components/dialogs/InviteMemberToGroupDialog.tsx", () => ({
  InviteMemberToGroupDialog: () => null,
}));
mock.module("../components/LoadingIndicator.tsx", () => ({ LoadingIndicator: () => null }));
mock.module("../lib/api.ts", () => ({
  trpc: {
    groupMembership: {
      list: { queryOptions: () => ({}), queryKey: () => [] },
      listMemberDevices: { queryOptions: () => ({ queryKey: ["memberDevices"] }) },
      remove: { mutationOptions: () => ({}) },
      updateRole: { mutationOptions: () => ({}) },
      updateNickname: { mutationOptions: () => ({}) },
    },
    placeSharing: { get: { queryOptions: () => ({ queryKey: ["placeSharing"] }) } },
    groupLifecycle: { delete: { mutationOptions: () => ({}) } },
  },
}));
mock.module("../lib/auth-client.ts", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "owner" } } }) },
}));
mock.module("../lib/personalNicknames.ts", () => ({
  loadPersonalNicknames: async () => records,
  encryptPersonalNickname: async () => "new-ciphertext",
}));
let buildRemoval = async () => ({});
mock.module("../lib/groupEncryption.ts", () => ({
  buildRemoveGroupMemberInput: () => buildRemoval(),
  submitEpochChange: (async ({ build, submit }) =>
    submit(await build())) satisfies typeof submitEpochChange,
}));
mock.module("../lib/trackingEvents.ts", () => ({ requestTrackingSync: () => {} }));
mock.module("../lib/hiddenMapGroups.ts", () => ({ forgetHiddenMapGroup: () => {} }));
mock.module("../lib/batteryVisual.ts", () => ({
  getBatteryVisual: ({ batteryLevel }: { batteryLevel: number | null }) => ({
    colorClass: "",
    icon: () => null,
    label: batteryLevel === null ? null : `${batteryLevel}%`,
  }),
}));
mock.module("@openbeacon/client-core/timeSince.ts", () => ({
  shortTimeSince: () => "2h",
  timeSince: () => "2 minutes ago",
}));
const { default: MembersTab } = await import("../components/groups/MembersTab.tsx");
const { getSnapshot: getAlerts } = await import("../lib/alert.ts");
const live = (
  undecryptable: readonly { deviceId: string; groupId: string; userId: string }[] = [],
) => ({
  dropRemovedDevices: () => {},
  refreshingAfterForeground: false,
  positions,
  status: {
    connection: "ok" as const,
    groups: {},
    membership: "loaded" as const,
    undecryptable,
  },
});
const button = (label: string) => buttons.findLast((item) => item.label === label)!;

test("waits for loaded nicknames before opening the editor", async () => {
  const root = createRoot();
  pending = true;
  records = {};
  buttons = [];
  await act(async () => root.render(<MembersTab groupId="group" live={live()} />));
  await act(async () => button("Alice, Member").onPress());
  expect(button("Edit nickname").disabled).toBe(true);
  await act(async () => button("Edit nickname").onPress());
  expect(buttons.some((item) => item.label === "Save nickname")).toBe(false);
  pending = false;
  records = { member: { name: "Gran", ciphertext: "saved" } };
  buttons = [];
  await act(async () => root.render(<MembersTab groupId="group" live={live()} />));
  await act(async () => button("Edit nickname").onPress());
  expect(input).toBe("Gran");
  await act(async () => root.unmount());
});

test("keeps an unreadable nickname on blank save and replaces it when a new nickname is entered", async () => {
  const root = createRoot();
  pending = false;
  records = { member: { name: null, ciphertext: "old" } };
  buttons = [];
  mutate.mockClear();
  await act(async () => root.render(<MembersTab groupId="group" live={live()} />));
  await act(async () => button("Alice, Member").onPress());
  await act(async () => button("Edit nickname").onPress());
  await act(async () => button("Save nickname").onPress());
  expect(mutate).not.toHaveBeenCalled();
  await act(async () => button("Alice, Member").onPress());
  await act(async () => button("Edit nickname").onPress());
  await act(async () => changeInput("Mum"));
  await act(async () => button("Save nickname").onPress());
  expect(mutate).toHaveBeenCalledWith({
    groupId: "group",
    memberId: "member",
    ciphertext: "new-ciphertext",
    expectedCiphertext: "old",
  });
  await act(async () => root.unmount());
});

test("each of a member's devices is read out as one line", async () => {
  const root = createRoot();
  pending = false;
  records = {};
  const position = {
    latitude: 51.5,
    longitude: -0.1,
    sourceGroupId: "group",
    speed: null,
    timestamp: "2026-11-11T12:00:00.000Z",
    userId: "other",
  };
  positions = [
    { ...position, battery: { charging: false, level: 80 }, deviceId: "phone" },
    { ...position, battery: { charging: true, level: 35 }, deviceId: "tablet" },
  ];
  memberDevices = [
    { deviceId: "phone", icon: "phone", name: "Pixel", platform: "android", userId: "other" },
    { deviceId: "tablet", icon: "tablet", name: "iPad", platform: "ios", userId: "other" },
  ];
  await act(async () => root.render(<MembersTab groupId="group" live={live()} />));
  const labels = root.container
    .queryAll((item) => item.type === "view")
    .map((item) => (item.props as { accessibilityLabel?: string }).accessibilityLabel)
    .filter(Boolean);
  expect(labels).toEqual([
    "Pixel, updated 2 minutes ago, battery 80%",
    "iPad, updated 2 minutes ago, battery 35%",
  ]);
  positions = [];
  memberDevices = [];
  await act(async () => root.unmount());
});

test("a device that went quiet on a low battery may be out of battery, unless its newer locations can't be read", async () => {
  const root = createRoot();
  pending = false;
  records = {};
  const position = {
    latitude: 51.5,
    longitude: -0.1,
    sourceGroupId: "group",
    speed: null,
    timestamp: "2026-11-11T12:00:00.000Z",
    userId: "other",
  };
  positions = [
    { ...position, battery: { charging: false, level: 4 }, deviceId: "phone" },
    { ...position, battery: { charging: true, level: 4 }, deviceId: "tablet" },
  ];
  memberDevices = [
    { deviceId: "phone", icon: "phone", name: "Pixel", platform: "android", userId: "other" },
    { deviceId: "tablet", icon: "tablet", name: "iPad", platform: "ios", userId: "other" },
  ];
  const labels = () =>
    root.container
      .queryAll((item) => item.type === "view")
      .map((item) => (item.props as { accessibilityLabel?: string }).accessibilityLabel)
      .filter(Boolean);
  await act(async () => root.render(<MembersTab groupId="group" live={live()} />));
  expect(labels()).toEqual([
    "Pixel, may be out of battery, updated 2 minutes ago, battery 4%",
    "iPad, updated 2 minutes ago, battery 4%",
  ]);
  await act(async () =>
    root.render(
      <MembersTab
        groupId="group"
        live={live([{ deviceId: "phone", groupId: "group", userId: "other" }])}
      />,
    ),
  );
  expect(labels()).toEqual([
    "Pixel, updated 2 minutes ago, battery 4%",
    "iPad, updated 2 minutes ago, battery 4%",
  ]);
  positions = [];
  memberDevices = [];
  await act(async () => root.unmount());
});

test("a removal can't be submitted twice while the new epoch is being built", async () => {
  const root = createRoot();
  pending = false;
  records = {};
  buttons = [];
  mutate.mockClear();
  group.members.push({ id: "self", role: "OWNER", userId: "owner", name: "Owner", image: null });
  const { promise: built, resolve: finishBuild } = Promise.withResolvers<object>();
  buildRemoval = () => built;
  await act(async () => root.render(<MembersTab groupId="group" live={live()} />));
  await act(async () => button("Alice, Member").onPress());
  await act(async () => button("Remove from group").onPress());
  const confirm = getAlerts()
    .at(-1)
    ?.buttons.find((item) => item.text === "Remove");
  if (!confirm?.onPress) throw new Error("Remove confirmation not found");

  let first: unknown;
  await act(async () => {
    first = confirm.onPress?.();
  });
  await act(async () => button("Alice, Member").onPress());
  expect(button("Remove from group").disabled).toBe(true);
  await act(async () => button("Owner, Owner").onPress());
  expect(button("Leave group").disabled).toBe(true);
  await act(async () => {
    await confirm.onPress?.();
  });
  await act(async () => {
    finishBuild({});
    await first;
  });

  expect(mutate).toHaveBeenCalledTimes(1);
  await act(async () => button("Alice, Member").onPress());
  expect(button("Remove from group").disabled).toBe(false);
  group.members.pop();
  buildRemoval = async () => ({});
  await act(async () => root.unmount());
});

test("removing a member names them by the nickname shown on their card", async () => {
  const root = createRoot();
  pending = false;
  records = { member: { name: "Gran", ciphertext: "saved" } };
  buttons = [];
  group.members.push({ id: "self", role: "OWNER", userId: "owner", name: "Owner", image: null });
  await act(async () => root.render(<MembersTab groupId="group" live={live()} />));
  await act(async () => button("Gran, Member").onPress());
  await act(async () => button("Remove from group").onPress());

  expect(getAlerts().at(-1)?.title).toBe("Remove Gran?");
  group.members.pop();
  await act(async () => root.unmount());
});

test("an owner can leave without choosing a new owner when another owner stays", async () => {
  const root = createRoot();
  pending = false;
  records = {};
  buttons = [];
  group.members[0] = { ...group.members[0]!, role: "OWNER" };
  group.members.push({ id: "self", role: "OWNER", userId: "owner", name: "Owner", image: null });
  await act(async () => root.render(<MembersTab groupId="group" live={live()} />));
  await act(async () => button("Owner, Owner").onPress());
  await act(async () => button("Leave group").onPress());

  expect(getAlerts().at(-1)?.title).toBe("Leave group?");
  expect(buttons.some((item) => item.label === "Continue")).toBe(false);
  group.members.pop();
  group.members[0] = { ...group.members[0]!, role: "MEMBER" };
  await act(async () => root.unmount());
});

test("tapping Save nickname twice saves once", async () => {
  const root = createRoot();
  pending = false;
  records = {};
  buttons = [];
  mutate.mockClear();
  await act(async () => root.render(<MembersTab groupId="group" live={live()} />));
  await act(async () => button("Alice, Member").onPress());
  await act(async () => button("Edit nickname").onPress());
  await act(async () => changeInput("Mum"));
  const save = button("Save nickname");
  await act(async () => {
    save.onPress();
    save.onPress();
  });

  expect(mutate).toHaveBeenCalledTimes(1);
  await act(async () => root.unmount());
});
