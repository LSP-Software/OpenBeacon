import { afterEach, beforeEach, expect, mock, setSystemTime, test } from "bun:test";
import {
  createDeviceKeyPair,
  createHistoryKeyPair,
  createViewerLinkRequest,
} from "@openbeacon/encryption";
import { TRPCClientError } from "@trpc/client";
import React, { act } from "react";
import { createRoot, type Root } from "test-renderer";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const alerts: unknown[][] = [];
const announcements: string[] = [];
const pushed: string[] = [];
const dismissedTo: string[] = [];
const uploads: unknown[] = [];
const lockPrompts: string[] = [];
let scan: ((event: { data: string }) => void) | undefined;
const stored = new Map<string, string>();
const appStateListeners = new Set<(state: string) => void>();
const camera = {
  atStart: { canAskAgain: true, granted: true },
  inSettings: { canAskAgain: true, granted: true },
};
const phone = {
  ...createDeviceKeyPair(),
  deviceId: "device-phone",
  userId: "user-1",
};
const historyKey = createHistoryKeyPair();
let hasCurrentHistoryKey = true;
let lockResult: "confirmed" | "noScreenLock" | "lockedOut" | "failed" | "error" = "confirmed";
let keysChecked = Promise.resolve();
let uploadAnswerLost = false;
let offline = false;

const View = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
mock.module("expo-router", () => ({
  router: {
    back: () => {},
    dismissTo: (route: string) => {
      dismissedTo.push(route);
    },
    push: (route: string) => {
      pushed.push(route);
    },
  },
}));
mock.module("expo-camera", () => ({
  CameraView: ({ onBarcodeScanned }: { onBarcodeScanned?: (event: { data: string }) => void }) => {
    scan = onBarcodeScanned;
    return React.createElement("mock-camera");
  },
  useCameraPermissions: () => {
    const [permission, setPermission] = React.useState(camera.atStart);
    return [
      permission,
      async () => permission,
      async () => {
        setPermission(camera.inSettings);
        return camera.inSettings;
      },
    ];
  },
}));
mock.module("@tanstack/react-query", () => ({
  useQuery: () => ({ data: "viewer.openbeacon.net", isPending: false, isError: false }),
  useQueryClient: () => ({ invalidateQueries: async () => {} }),
}));
mock.module("react-native", () => ({
  AccessibilityInfo: {
    announceForAccessibility: (message: string) => {
      announcements.push(message);
    },
  },
  AppState: {
    currentState: "active",
    addEventListener: (_event: string, listener: (state: string) => void) => {
      appStateListeners.add(listener);
      return { remove: () => appStateListeners.delete(listener) };
    },
  },
  Linking: { openSettings: async () => {} },
  ScrollView: View,
  View,
}));
mock.module("../components/headers/ScreenHeader.tsx", () => ({ ScreenHeader: () => null }));
mock.module("../components/LoadingIndicator.tsx", () => ({ LoadingIndicator: () => null }));
mock.module("../components/ui/Button.tsx", () => ({
  Button: ({ children, onPress }: { children?: React.ReactNode; onPress?: () => void }) =>
    React.createElement("mock-button", { onPress }, children),
}));
mock.module("../components/ui/Text.tsx", () => ({
  Text: ({ children, ...props }: { children?: React.ReactNode }) =>
    React.createElement("mock-text", props, children),
}));
mock.module("../lib/alert.ts", () => ({
  Alert: {
    alert: (...args: unknown[]) => {
      alerts.push(args);
    },
  },
}));
mock.module("../lib/storage.ts", () => ({
  storage: {
    getString: (key: string) => stored.get(key),
    set: (key: string, value: string) => stored.set(key, value),
    remove: (key: string) => stored.delete(key),
  },
}));
mock.module("../lib/api.ts", () => ({
  trpc: { viewerLink: { list: { queryKey: () => [] } } },
  trpcClient: {
    viewerLink: {
      upload: {
        mutate: async (input: unknown) => {
          uploads.push(input);
          if (uploadAnswerLost) throw new TRPCClientError("Network request failed");
          return { expiresAt: new Date(), outcome: "pending" };
        },
      },
    },
  },
}));
mock.module("../lib/appLock.ts", () => ({
  confirmWithPhoneLock: async (promptMessage: string) => {
    lockPrompts.push(promptMessage);
    return lockResult;
  },
}));
mock.module("../lib/networkStatus.ts", () => ({ isDeviceOffline: async () => offline }));
mock.module("../lib/deviceKeys.ts", () => ({ ensureDeviceKeyRegistration: async () => phone }));
mock.module("../lib/heldHistoryKeys.ts", () => ({
  readHeldHistoryKeys: async () => {
    await keysChecked;
    return {
      hasCurrent: hasCurrentHistoryKey,
      historyKeys: [{ privateKey: historyKey.privateKey, version: 1 }],
    };
  },
}));
mock.module("../lib/accountSession.ts", () => ({ startAccountRound: () => ({}) }));
mock.module("../lib/notifications.ts", () => ({ showEventNotice: async () => true }));

const { default: LinkWebViewerScreen } = await import("../app/account/link-web-viewer.tsx");
const { openScannerFromApp, takeScannerOpening } = await import("../lib/scannerEntry.ts");

let root: Root | null = null;
const rendered = () => JSON.stringify(root?.container.toJSON());
const server = "https://api.openbeacon.net";

const pressButton = async (label: string) => {
  const button = root?.container
    .queryAll((item) => item.type === "mock-button")
    .find((item) => JSON.stringify(item.children).includes(label));
  if (!button) throw new Error(`Missing button ${label}`);
  await act(async () => (button.props as { onPress: () => void }).onPress());
};

const openScanner = async () => {
  openScannerFromApp("linkWebViewer");
  root = createRoot();
  await act(async () => root?.render(<LinkWebViewerScreen />));
};

const scanValidCode = async () => {
  await openScanner();
  await act(async () => scan?.({ data: createViewerLinkRequest({ server }).code }));
  expect(rendered()).toContain("Link this web viewer?");
};

const alertTitles = () => alerts.map(([title, message]) => `${title}|${message}`);

const withNonCanonicalKey = (code: string) => {
  const parts = code.split(":");
  parts[3] = `${parts[3]?.slice(0, 42)}B`;
  return parts.join(":");
};

beforeEach(() => {
  alerts.length = 0;
  announcements.length = 0;
  pushed.length = 0;
  dismissedTo.length = 0;
  takeScannerOpening("linkWebViewer");
  uploads.length = 0;
  lockPrompts.length = 0;
  camera.atStart = { canAskAgain: true, granted: true };
  camera.inSettings = { canAskAgain: true, granted: true };
  hasCurrentHistoryKey = true;
  lockResult = "confirmed";
  keysChecked = Promise.resolve();
  uploadAnswerLost = false;
  offline = false;
});

afterEach(async () => {
  setSystemTime();
  if (root) await act(async () => root?.unmount());
  root = null;
});

test("a crafted code says it isn't a web viewer code, and Scan again then reads a real one", async () => {
  await openScanner();

  await act(async () =>
    scan?.({ data: withNonCanonicalKey(createViewerLinkRequest({ server }).code) }),
  );
  expect(rendered()).toContain("That isn’t a web viewer code.");
  expect(alerts).toEqual([]);

  await pressButton("Scan again");
  await act(async () => scan?.({ data: createViewerLinkRequest({ server }).code }));
  expect(rendered()).toContain("Link this web viewer?");
});

test("a code from a newer web viewer asks for an app update", async () => {
  await openScanner();

  await act(async () =>
    scan?.({
      data: createViewerLinkRequest({ server }).code.replace(
        "openbeacon-viewer:1:",
        "openbeacon-viewer:2:",
      ),
    }),
  );

  expect(rendered()).toContain("Update OpenBeacon on this phone to link this web viewer.");
  expect(rendered()).not.toContain("That isn’t a web viewer code.");
  expect(rendered()).toContain("Scan again");
});

test("the confirm step says to link only a web viewer opened at the shown address", async () => {
  await openScanner();

  await act(async () => scan?.({ data: createViewerLinkRequest({ server }).code }));

  expect(rendered()).toContain("Only link a web viewer you opened yourself at");
  expect(rendered()).toContain("viewer.openbeacon.net");
});

test("Android back while the phone checks its keys leaves without linking or asking for the screen lock", async () => {
  let keysReady = () => {};
  keysChecked = new Promise<void>((resolve) => {
    keysReady = resolve;
  });
  await scanValidCode();
  const link = root?.container
    .queryAll((item) => item.type === "mock-button")
    .find((item) => JSON.stringify(item.children).includes("Link"));
  if (!link) throw new Error("Missing button Link");
  await act(async () => {
    void (link.props as { onPress: () => Promise<void> }).onPress();
  });

  await act(async () => root?.unmount());
  root = null;
  keysReady();
  await act(async () => {});

  expect(lockPrompts).toEqual([]);
  expect(uploads).toEqual([]);
  expect(alerts).toEqual([]);
});

test("without the current History key, Link explains it, stays on the confirm step and offers Recovery phrase", async () => {
  hasCurrentHistoryKey = false;
  await scanValidCode();

  await pressButton("Link");

  expect(lockPrompts).toEqual([]);
  expect(uploads).toEqual([]);
  expect(rendered()).toContain("Link this web viewer?");
  const [alert] = alerts as [string, string, { text: string; onPress?: () => void }[]][];
  expect(alert?.[1]).toContain("current history key");
  const open = alert?.[2].find(({ text }) => text === "Open Recovery phrase");
  open?.onPress?.();
  expect(pushed).toEqual(["/account/recovery"]);
});

test("a screen lock that can't run says so, while a cancel stays quiet", async () => {
  await scanValidCode();

  lockResult = "failed";
  await pressButton("Link");
  expect(alerts).toEqual([]);

  lockResult = "error";
  await pressButton("Link");
  expect(alertTitles()).toEqual([
    "Couldn’t link the web viewer|Your phone couldn’t show its screen lock. Try again, or check your screen lock in your phone’s settings.",
  ]);
  expect(uploads).toEqual([]);
  expect(rendered()).toContain("Link this web viewer?");
});

test("screen readers hear each new step, the headings are headers and a problem is announced", async () => {
  await scanValidCode();
  expect(announcements).toEqual(["Link this web viewer?"]);

  await pressButton("Link");
  expect(uploads).toHaveLength(1);
  expect(announcements).toEqual(["Link this web viewer?", "Web viewer linked"]);
  const headers = root?.container
    .queryAll((item) => item.type === "mock-text")
    .filter((item) => (item.props as { accessibilityRole?: string }).accessibilityRole === "header")
    .map((item) => JSON.stringify(item.children));
  expect(headers).toEqual([JSON.stringify(["Web viewer linked"])]);

  await act(async () => root?.unmount());
  await openScanner();
  await act(async () => scan?.({ data: "https://example.com" }));
  const problem = root?.container
    .queryAll((item) => item.type === "mock-text")
    .find((item) => JSON.stringify(item.children).includes("That isn’t a web viewer code"));
  expect(problem?.props).toMatchObject({ accessibilityLiveRegion: "polite" });
});

test("camera access turned on in Settings is picked up on coming back to the app", async () => {
  camera.atStart = { canAskAgain: false, granted: false };
  camera.inSettings = { canAskAgain: true, granted: true };
  await openScanner();
  expect(rendered()).toContain("Open settings");

  await act(async () => {
    for (const listener of appStateListeners) listener("background");
    for (const listener of appStateListeners) listener("active");
  });

  expect(rendered()).not.toContain("Open settings");
  expect(root?.container.queryAll((item) => item.type === "mock-camera")).toHaveLength(1);
});

test("opened from the app the scanner shows, and without that it goes to Devices with no camera", async () => {
  await openScanner();
  expect(root?.container.queryAll((item) => item.type === "mock-camera")).toHaveLength(1);
  expect(dismissedTo).toEqual([]);
  await act(async () => root?.unmount());

  root = createRoot();
  await act(async () => root?.render(<LinkWebViewerScreen />));
  expect(root?.container.queryAll((item) => item.type === "mock-camera")).toHaveLength(0);
  expect(rendered()).not.toContain("Open");
  expect(dismissedTo).toEqual(["/account/devices"]);
});

test("the in-app opening is used once and only by the scanner it was meant for", async () => {
  openScannerFromApp("addDevice");
  root = createRoot();
  await act(async () => root?.render(<LinkWebViewerScreen />));
  expect(dismissedTo).toEqual(["/account/devices"]);
  expect(takeScannerOpening("addDevice")).toBe(false);

  openScannerFromApp("linkWebViewer");
  expect(takeScannerOpening("linkWebViewer")).toBe(true);
  expect(takeScannerOpening("linkWebViewer")).toBe(false);
});

test("an in-app opening that was never used expires after a moment", async () => {
  setSystemTime(new Date("2026-12-01T12:00:00Z"));
  openScannerFromApp("linkWebViewer");
  setSystemTime(new Date("2026-12-01T12:00:01.900Z"));
  expect(takeScannerOpening("linkWebViewer")).toBe(true);

  openScannerFromApp("linkWebViewer");
  setSystemTime(new Date("2026-12-01T12:00:04Z"));
  root = createRoot();
  await act(async () => root?.render(<LinkWebViewerScreen />));

  expect(root?.container.queryAll((item) => item.type === "mock-camera")).toHaveLength(0);
  expect(dismissedTo).toEqual(["/account/devices"]);
});

test("when the upload's answer is lost twice, it says to check Devices instead of saying it failed", async () => {
  uploadAnswerLost = true;
  await scanValidCode();

  await pressButton("Link");

  expect(uploads).toHaveLength(2);
  expect(alerts).toEqual([]);
  expect(rendered()).toContain("Web viewer may be linked");
  expect(rendered()).toContain(
    "Couldn’t confirm the web viewer was linked. Check Account → Devices.",
  );
  expect(rendered()).not.toContain("Link this web viewer?");
  expect(announcements).toEqual(["Link this web viewer?", "Web viewer may be linked"]);
});

test("with no connection, Link says it can't reach the server and doesn't say it may be linked", async () => {
  uploadAnswerLost = true;
  offline = true;
  await scanValidCode();

  await pressButton("Link");

  expect(uploads).toHaveLength(1);
  expect(alertTitles()).toEqual([
    "Couldn’t link the web viewer|Can’t reach the server. Check your connection and try again.",
  ]);
  expect(rendered()).not.toContain("Web viewer may be linked");
});
