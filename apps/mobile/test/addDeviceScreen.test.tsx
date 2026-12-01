import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { TRPCClientError } from "@trpc/client";
import React, { act } from "react";
import { createRoot, type Root } from "test-renderer";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const alerts: unknown[][] = [];
const back = mock(() => {});
const dismissTo = mock((_route: string) => {});
let scan: ((event: { data: string }) => void) | undefined;
const appStateListeners = new Set<(state: string) => void>();
const camera = {
  atStart: { canAskAgain: true, granted: true },
  inSettings: { canAskAgain: true, granted: true },
};
const link = {
  device: { deviceId: "device-new", model: "Pixel 9", name: "New phone", publicKey: "key" },
  devicePublicKey: "key",
  linkId: "link-1",
  psk: new Uint8Array(32),
};
const approveDeviceLink = mock(async (_link: typeof link): Promise<void> => {});
const decline = mock(async (_input: { linkId: string }): Promise<void> => {});

const View = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
mock.module("expo-router", () => ({ router: { back, dismissTo } }));
mock.module("expo-camera", () => ({
  CameraView: ({ onBarcodeScanned }: { onBarcodeScanned?: (event: { data: string }) => void }) => {
    scan = onBarcodeScanned;
    return null;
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
  useQueryClient: () => ({ invalidateQueries: async () => {} }),
}));
mock.module("react-native", () => ({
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
mock.module("react-native-safe-area-context", () => ({ SafeAreaView: View }));
mock.module("../components/headers/ScreenHeader.tsx", () => ({ ScreenHeader: () => null }));
mock.module("../components/ui/Button.tsx", () => ({
  Button: ({ children, onPress }: { children?: React.ReactNode; onPress?: () => void }) =>
    React.createElement("mock-button", { onPress }, children),
}));
mock.module("../components/ui/Text.tsx", () => ({ Text: View }));
mock.module("../lib/alert.ts", () => ({
  Alert: {
    alert: (...args: unknown[]) => {
      alerts.push(args);
    },
  },
}));
mock.module("../lib/api.ts", () => ({
  trpc: { account: { listDevices: { queryKey: () => [] } } },
  trpcClient: { deviceLink: { decline: { mutate: decline } } },
}));
mock.module("../lib/deviceLink.ts", () => ({
  approveDeviceLink,
  lookUpDeviceLink: async () => link,
}));

const { default: AddDeviceScreen } = await import("../app/account/add-device.tsx");
const { openScannerFromApp, takeScannerOpening } = await import("../lib/scannerEntry.ts");

let root: Root | null = null;

const rendered = () => JSON.stringify(root?.container.toJSON());

const pressButton = async (label: string) => {
  const button = root?.container
    .queryAll((item) => item.type === "mock-button")
    .find((item) => JSON.stringify(item.children).includes(label));
  if (!button) throw new Error(`Missing button ${label}`);
  await act(async () => (button.props as { onPress: () => void }).onPress());
};

const scanCode = async () => {
  openScannerFromApp("addDevice");
  root ??= createRoot();
  await act(async () => root?.render(<AddDeviceScreen />));
  await act(async () => scan?.({ data: "code" }));
  expect(rendered()).toContain("to your account?");
};

const refused = (
  code: "BAD_REQUEST" | "NOT_FOUND" | "CONFLICT",
  message: string,
  reason: "CODE_EXPIRED" | "ALREADY_SET_UP" | null,
) => TRPCClientError.from({ error: { code: -32600, data: { code, reason }, message } });

beforeEach(() => {
  camera.atStart = { canAskAgain: true, granted: true };
  camera.inSettings = { canAskAgain: true, granted: true };
  alerts.length = 0;
  back.mockClear();
  dismissTo.mockClear();
  takeScannerOpening("addDevice");
  approveDeviceLink.mockReset();
  decline.mockReset();
});

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
});

test("an Add refused because the code expired or was replaced goes back to scanning", async () => {
  for (const [code, reason] of [
    ["BAD_REQUEST", "CODE_EXPIRED"],
    ["NOT_FOUND", "CODE_EXPIRED"],
    ["CONFLICT", "ALREADY_SET_UP"],
  ] as const) {
    const message = `This code is no longer valid (${code}).`;
    approveDeviceLink.mockImplementationOnce(async () => {
      throw refused(code, message, reason);
    });
    await scanCode();
    await pressButton("Add");

    expect(alerts).toEqual([]);
    expect(rendered()).toContain(message);
    expect(rendered()).not.toContain("Not me");
    await act(async () => scan?.({ data: "code" }));
    expect(rendered()).toContain("to your account?");
    if (root) await act(async () => root?.unmount());
    root = null;
  }
});

test("an Add that fails for another reason stays on the confirm step with an alert", async () => {
  approveDeviceLink.mockImplementationOnce(async () => {
    throw new TRPCClientError("Network request failed");
  });
  await scanCode();
  await pressButton("Add");

  expect(alerts.map(([title]) => title)).toEqual(["Couldn’t add New phone"]);
  expect(rendered()).toContain("Not me");
});

test("an Add refused for a bad request without a reason keeps the code and alerts", async () => {
  approveDeviceLink.mockImplementationOnce(async () => {
    throw refused("BAD_REQUEST", "Invalid input", null);
  });
  await scanCode();
  await pressButton("Add");

  expect(alerts).toEqual([["Couldn’t add New phone", "Invalid input"]]);
  expect(rendered()).toContain("Not me");
});

test("Not me refused because the code was replaced goes back to scanning", async () => {
  const message = "This code is no longer valid. Scan the new one.";
  decline.mockImplementationOnce(async () => {
    throw refused("NOT_FOUND", message, "CODE_EXPIRED");
  });
  await scanCode();
  await pressButton("Not me");

  expect(alerts).toEqual([]);
  expect(rendered()).toContain(message);
  expect(rendered()).not.toContain("Not me");
  expect(back).not.toHaveBeenCalled();
});

test("camera access turned on in Settings is picked up on coming back to the app", async () => {
  camera.atStart = { canAskAgain: false, granted: false };
  openScannerFromApp("addDevice");
  root = createRoot();
  await act(async () => root?.render(<AddDeviceScreen />));
  expect(rendered()).toContain("Open settings");

  await act(async () => {
    for (const listener of appStateListeners) listener("background");
    for (const listener of appStateListeners) listener("active");
  });

  expect(rendered()).not.toContain("Open settings");
});

test("without an in-app opening the scanner goes to Devices with no camera, and the opening is used once", async () => {
  openScannerFromApp("addDevice");
  root = createRoot();
  await act(async () => root?.render(<AddDeviceScreen />));
  expect(scan).toBeDefined();
  expect(dismissTo).not.toHaveBeenCalled();
  await act(async () => root?.unmount());

  scan = undefined;
  root = createRoot();
  await act(async () => root?.render(<AddDeviceScreen />));
  expect(scan).toBeUndefined();
  expect(rendered()).not.toContain("Scan");
  expect(dismissTo.mock.calls).toEqual([["/account/devices"]]);
});
