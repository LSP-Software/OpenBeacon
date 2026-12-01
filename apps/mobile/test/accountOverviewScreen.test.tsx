import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import React, { act } from "react";
import { createRoot, type Root } from "test-renderer";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

type AlertAction = { text: string; style?: string; onPress?: () => void };

const alerts: { title: string; message: string; actions: AlertAction[] }[] = [];
const replace = mock((_route: string) => {});
const signOutOfThisPhone = mock(
  async (_input: {
    onSigningOut: () => void;
    removeThisPhone: boolean;
    sessionTokenToRevoke: string | null;
  }): Promise<{ status: "phoneRemoved" | "signedOut" | "serverUnreachable" }> => ({
    status: "signedOut",
  }),
);

mock.module("../components/AnnouncementBanner.tsx", () => ({ AnnouncementBanner: () => null }));
mock.module("../components/LocationSharingCard.tsx", () => ({ LocationSharingCard: () => null }));

const View = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
const query = { data: undefined, isError: false };
let recoveryData: { recoveryKey: object | null; currentHistoryKey: null } | undefined;
let viewersData: { linkedBy: { isCurrent: boolean } }[] | undefined;
const notificationSettings: { enabled: boolean | null } = { enabled: true };
const crashSettings: { on: boolean; canShow: boolean | null } = { on: true, canShow: true };
let settings: { label: string; onPress?: () => void }[] = [];
mock.module("@react-navigation/native", () => ({ useIsFocused: () => true }));
mock.module("expo-router", () => ({
  Link: View,
  router: { push: () => {}, replace },
}));
mock.module("@tanstack/react-query", () => ({
  useMutation: () => ({ isPending: false, mutateAsync: async () => {} }),
  useQuery: (options: { key?: string }) =>
    options.key === "recovery"
      ? { data: recoveryData, isError: false }
      : options.key === "viewers"
        ? { data: viewersData, isError: false }
        : query,
  useQueryClient: () => ({ invalidateQueries: async () => {} }),
}));
mock.module("react-hook-form", () => ({
  useForm: () => ({ control: {}, handleSubmit: () => () => {}, reset: () => {} }),
}));
mock.module("@hookform/resolvers/zod", () => ({ zodResolver: () => {} }));
mock.module("lucide-react-native", () =>
  Object.fromEntries(
    [
      "BatteryMediumIcon",
      "BellIcon",
      "BellOffIcon",
      "BookOpenIcon",
      "CarIcon",
      "ChevronRightIcon",
      "EyeIcon",
      "GaugeIcon",
      "HistoryIcon",
      "InfoIcon",
      "KeyRoundIcon",
      "LockIcon",
      "LogOutIcon",
      "MailIcon",
      "MapIcon",
      "MapPinIcon",
      "NavigationIcon",
      "PencilIcon",
      "ScanFaceIcon",
      "SmartphoneIcon",
      "SunIcon",
      "Trash2Icon",
    ].map((name) => [name, () => null]),
  ),
);
mock.module("react-native", () => ({
  Linking: { canOpenURL: async () => false, openURL: async () => true },
  Platform: { OS: "android" },
  Pressable: View,
  ScrollView: View,
  View,
}));
mock.module("react-native-safe-area-context", () => ({ SafeAreaView: View }));
mock.module("../components/headers/TabHeader.tsx", () => ({
  TabHeader: () => null,
  tabScreenEdges: [],
}));
mock.module("../components/ui/List.tsx", () => ({ ListRow: () => null }));
mock.module("../components/containers/settingsContainer.tsx", () => ({
  SettingsContainer: ({
    categories,
  }: {
    categories: { settings: { label: string; onPress?: () => void }[] }[];
  }) => {
    settings = categories.flatMap((category) => category.settings);
    return null;
  },
}));
mock.module("../components/image/ProfileImage.tsx", () => ({ ProfileImage: () => null }));
mock.module("../components/ui/Button.tsx", () => ({
  Button: ({ children, onPress }: { children?: React.ReactNode; onPress?: () => void }) =>
    React.createElement("mock-button", { onPress }, children),
}));
mock.module("../components/ui/Card.tsx", () => ({
  Card: View,
  CardContent: View,
  CardDescription: View,
  CardHeader: View,
  CardTitle: View,
}));
mock.module("../components/ui/Dialog.tsx", () => ({
  Dialog: View,
  DialogContent: View,
  DialogHeader: View,
  DialogTitle: View,
}));
mock.module("../components/ui/Icon.tsx", () => ({ Icon: () => null }));
mock.module("../components/ui/Input.tsx", () => ({ Input: () => null }));
mock.module("../components/ui/Text.tsx", () => ({ Text: View }));
mock.module("../hooks/useHeldHistoryKeyVersions.ts", () => ({
  useHeldHistoryKeyVersions: () => query,
}));
mock.module("../hooks/useUnits.ts", () => ({
  useUnits: () => ({
    speedPreference: "auto",
    distancePreference: "auto",
    speed: "mph",
    distance: "mi",
  }),
}));
mock.module("../hooks/useHistoryShare.ts", () => ({ useHistoryShare: () => ({ setting: null }) }));
mock.module("../lib/appLock.ts", () => ({ useAppLock: () => ({ enabled: false }) }));
mock.module("../lib/lowPowerMode.ts", () => ({ useLowPowerMode: () => false }));
mock.module("../lib/driveDetection.ts", () => ({ useDriveDetection: () => true }));
mock.module("../lib/versions.ts", () => ({ appVersion: "1.0.0" }));
mock.module("../providers/ThemeProvider.tsx", () => ({
  useTheme: () => ({ appThemePreference: "system" }),
}));
mock.module("../lib/alert.ts", () => ({
  Alert: {
    alert: (title: string, message: string, actions: AlertAction[] = []) => {
      alerts.push({ title, message, actions });
    },
  },
}));
mock.module("../lib/api.ts", () => ({
  trpc: {
    account: {
      listDevices: { queryOptions: () => ({}) },
      updateName: { mutationOptions: () => ({}) },
    },
    accountRecovery: { status: { queryOptions: () => ({ key: "recovery" }) } },
    groupMembership: { list: { queryKey: () => [], queryOptions: () => ({}) } },
    viewerLink: { list: { queryOptions: () => ({ key: "viewers" }) } },
  },
}));
mock.module("../lib/auth-client.ts", () => ({
  authClient: {
    useSession: () => ({
      data: { session: { token: "token" }, user: { email: "a@b.c", id: "user-1", name: "A" } },
      refetch: async () => {},
    }),
  },
}));
mock.module("../lib/deviceKeys.ts", () => ({ getStoredDeviceId: () => "device-1" }));
mock.module("../lib/historyLossRisk.ts", () => ({ historyLossRisk: () => "none" }));
mock.module("../lib/locationPermissions.ts", () => ({
  getLocationPermissionWarningDescription: () => "",
  getLocationPermissionWarningTitle: () => "",
}));
mock.module("../lib/notifications.ts", () => ({
  useNotificationSettings: () => ({
    enabled: notificationSettings.enabled,
    turnOn: async () => {},
    turningOn: false,
  }),
}));
mock.module("../lib/crashAlerts.ts", () => ({
  useCrashAlerts: () => crashSettings.on,
  useCrashCountdownNotices: () => ({
    canShow: crashSettings.canShow,
    turnOn: async () => {},
    turningOn: false,
  }),
}));
mock.module("../lib/restoreReminders.ts", () => ({
  dismissRestoreCard: () => {},
  isRestoreCardDismissed: () => false,
}));
mock.module("../lib/storage.ts", () => ({ storage: { getBoolean: () => false, set: () => {} } }));
mock.module("react-native-mmkv", () => ({ useMMKVString: () => [undefined, () => {}] }));
mock.module("../providers/LocationPermissionProvider.tsx", () => ({
  useLocationPermissions: () => ({
    openLocationPermissionSettings: () => {},
    permissionState: null,
  }),
}));
mock.module("../lib/signOut.ts", () => ({ signOutOfThisPhone }));
mock.module("../lib/thisDeviceNoun.ts", () => ({ thisDeviceNoun: () => "phone" }));

const { default: AccountScreen } = await import("../app/(tabs)/account/overview.tsx");

let root: Root | null = null;

const press = async (title: string, text: string) => {
  const alert = alerts.findLast((item) => item.title === title);
  const action = alert?.actions.find((item) => item.text === text);
  if (!action?.onPress) throw new Error(`Missing ${text} in ${title}`);
  await act(async () => action.onPress?.());
};

const removeThisPhoneWithoutAnswer = async () => {
  signOutOfThisPhone.mockImplementationOnce(async () => ({ status: "serverUnreachable" }));
  await renderScreen();
  const signOut = settings.find((item) => item.label === "Sign out")?.onPress;
  if (!signOut) throw new Error("Sign out row not found");
  await act(async () => signOut());
  await press("Sign out?", "Also remove this phone from your account");
};

const removeCalls = () => signOutOfThisPhone.mock.calls.map(([input]) => input.removeThisPhone);

const renderScreen = async () => {
  root = createRoot();
  await act(async () => root?.render(<AccountScreen />));
  return root;
};

const showsNotificationsCard = (screen: Root) =>
  JSON.stringify(screen.container.children).includes("Notifications are off");

const crashWarning = "you can only tap I’m OK by opening OpenBeacon";

beforeEach(() => {
  notificationSettings.enabled = true;
  crashSettings.on = true;
  crashSettings.canShow = true;
  recoveryData = undefined;
  viewersData = undefined;
  settings = [];
  alerts.length = 0;
  replace.mockClear();
  signOutOfThisPhone.mockClear();
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
});

test("removing this phone without reaching the server offers Cancel, sign out without removing, and Try again", async () => {
  await removeThisPhoneWithoutAnswer();

  expect(alerts.at(-1)?.title).toBe("Couldn’t reach the server");
  expect(alerts.at(-1)?.actions.map(({ text }) => text)).toEqual([
    "Cancel",
    "Sign out without removing",
    "Try again",
  ]);
  expect(replace).not.toHaveBeenCalled();
});

test("Try again tries to remove this phone again", async () => {
  await removeThisPhoneWithoutAnswer();
  signOutOfThisPhone.mockImplementationOnce(async () => ({ status: "phoneRemoved" }));
  await press("Couldn’t reach the server", "Try again");

  expect(removeCalls()).toEqual([true, true]);
  expect(replace.mock.calls).toEqual([["/"]]);
});

test("Sign out without removing signs out and keeps this phone", async () => {
  await removeThisPhoneWithoutAnswer();
  await press("Couldn’t reach the server", "Sign out without removing");

  expect(removeCalls()).toEqual([true, false]);
  expect(alerts.map(({ title }) => title)).not.toContain("This phone is still in Devices");
  expect(replace.mock.calls).toEqual([["/"]]);
});

test("Cancel leaves the user signed in", async () => {
  await removeThisPhoneWithoutAnswer();
  const cancel = alerts.at(-1)?.actions.find(({ text }) => text === "Cancel");

  expect(cancel?.style).toBe("cancel");
  expect(cancel?.onPress).toBeUndefined();
  expect(removeCalls()).toEqual([true]);
  expect(replace).not.toHaveBeenCalled();
});

test("tapping Try again twice only starts one sign-out", async () => {
  await removeThisPhoneWithoutAnswer();
  const tryAgain = alerts.at(-1)?.actions.find(({ text }) => text === "Try again");
  await act(async () => {
    tryAgain?.onPress?.();
    tryAgain?.onPress?.();
  });

  expect(removeCalls()).toEqual([true, true]);
});

test("the notifications card shows only once notifications are known to be off", async () => {
  expect(showsNotificationsCard(await renderScreen())).toBe(false);
  await act(async () => root?.unmount());

  notificationSettings.enabled = null;
  expect(showsNotificationsCard(await renderScreen())).toBe(false);
  await act(async () => root?.unmount());

  notificationSettings.enabled = false;
  expect(showsNotificationsCard(await renderScreen())).toBe(true);
});

test("Notifications is listed, also on servers that don't send email", async () => {
  await renderScreen();
  expect(settings.map(({ label }) => label)).toContain("Notifications");
  expect(settings.map(({ label }) => label)).not.toContain("Email alerts");
});

test("a sign-out that throws lets the person try again", async () => {
  signOutOfThisPhone.mockImplementationOnce(async () => {
    throw new Error("Storage failed");
  });
  await renderScreen();
  const signOut = () => settings.find((item) => item.label === "Sign out")?.onPress;
  await act(async () => signOut()?.());
  await press("Sign out?", "Sign out");

  expect(settings.find((item) => item.label === "Signing out…")).toBeUndefined();
  await act(async () => signOut()?.());
  await press("Sign out?", "Sign out");
  expect(removeCalls()).toEqual([false, false]);
});

test("the sign-out alert puts plain Sign out in the confirm slot, with removing this phone below it", async () => {
  await renderScreen();
  await act(async () => settings.find((item) => item.label === "Sign out")?.onPress?.());

  expect(alerts.at(-1)?.actions.map(({ text }) => text)).toEqual([
    "Cancel",
    "Also remove this phone from your account",
    "Sign out",
  ]);
});

const openSignOut = async () => {
  await renderScreen();
  await act(async () => settings.find((item) => item.label === "Sign out")?.onPress?.());
};

test("the sign-out alert says plain sign-out keeps this phone's keys and removing it deletes them", async () => {
  await openSignOut();

  const message = alerts.at(-1)?.message ?? "";
  expect(message).toContain("keeps your keys on it, so you can sign in again");
  expect(message).toContain("That deletes your keys from it.");
});

test("removing this phone without a recovery phrase asks to set one up before going ahead", async () => {
  recoveryData = { recoveryKey: null, currentHistoryKey: null };
  await openSignOut();
  await press("Sign out?", "Also remove this phone from your account");

  expect(signOutOfThisPhone).not.toHaveBeenCalled();
  expect(alerts.at(-1)?.title).toBe("Set up a recovery phrase first?");
  expect(alerts.at(-1)?.actions.map(({ text }) => text)).toEqual([
    "Cancel",
    "Set up recovery phrase",
    "Remove anyway",
  ]);
  await press("Set up a recovery phrase first?", "Remove anyway");
  expect(removeCalls()).toEqual([true]);
});

test("removing this phone with a recovery phrase goes ahead without another prompt", async () => {
  recoveryData = { recoveryKey: {}, currentHistoryKey: null };
  await openSignOut();
  await press("Sign out?", "Also remove this phone from your account");

  expect(alerts.map(({ title }) => title)).not.toContain("Set up a recovery phrase first?");
  expect(removeCalls()).toEqual([true]);
});

test("plain sign-out never asks about a recovery phrase", async () => {
  recoveryData = { recoveryKey: null, currentHistoryKey: null };
  await openSignOut();
  await press("Sign out?", "Sign out");

  expect(alerts.map(({ title }) => title)).toEqual(["Sign out?"]);
  expect(removeCalls()).toEqual([false]);
});

test("with Crash alerts on and notifications off, the notifications card says I’m OK needs the app", async () => {
  notificationSettings.enabled = false;
  crashSettings.canShow = false;
  const screen = JSON.stringify((await renderScreen()).container.children);

  expect(screen).toContain("Notifications are off");
  expect(screen).toContain(crashWarning);
  expect(screen).not.toContain("Crash countdown notifications are off");
});

test("with only the crash countdown notifications blocked, a card of its own says so", async () => {
  crashSettings.canShow = false;
  const screen = JSON.stringify((await renderScreen()).container.children);

  expect(screen).not.toContain("Notifications are off");
  expect(screen).toContain("Crash countdown notifications are off");
  expect(screen).toContain(crashWarning);
});

test("nothing warns about the crash countdown when Crash alerts are off", async () => {
  notificationSettings.enabled = false;
  crashSettings.on = false;
  crashSettings.canShow = false;
  const screen = JSON.stringify((await renderScreen()).container.children);

  expect(screen).toContain("Notifications are off");
  expect(screen).not.toContain(crashWarning);
});

test("the sign-out dialog says web viewers linked from this phone stay signed in, only when there are some", async () => {
  const signOutMessage = async () => {
    alerts.length = 0;
    await renderScreen();
    await act(async () => settings.find((item) => item.label === "Sign out")?.onPress?.());
    await act(async () => root?.unmount());
    root = null;
    return alerts.find(({ title }) => title === "Sign out?")?.message ?? "";
  };
  const staysSignedIn =
    "Web viewers linked from this phone stay signed in. Sign them out in Account → Devices, or remove this phone too.";

  expect(await signOutMessage()).not.toContain("Web viewers");
  viewersData = [{ linkedBy: { isCurrent: false } }];
  expect(await signOutMessage()).not.toContain("Web viewers");
  viewersData = [{ linkedBy: { isCurrent: false } }, { linkedBy: { isCurrent: true } }];
  expect(await signOutMessage()).toContain(`\n\n${staysSignedIn}`);
});
