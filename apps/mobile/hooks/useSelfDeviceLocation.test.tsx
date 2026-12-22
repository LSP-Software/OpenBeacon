import { afterEach, beforeEach, expect, jest, mock, test } from "bun:test";
import { act } from "react";
import { createRoot, type Root } from "test-renderer";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let focused = true;
let watch: { onInactive: () => void; report: (latitude: number) => void } | null = null;

mock.module("expo-location", () => ({ Accuracy: { High: 4 } }));
mock.module("@react-navigation/native", () => ({ useIsFocused: () => focused }));
mock.module("../lib/watchPositionWithLastKnown.ts", () => ({
  watchPositionWithLastKnown: ({
    onPosition,
  }: {
    onPosition: (position: object, cached: boolean) => void;
  }) => {
    if (watch)
      watch.report = (latitude) =>
        onPosition({ coords: { latitude, longitude: -0.12 }, timestamp: 0 }, false);
  },
}));
mock.module("../lib/runForegroundPermissionedWatch.ts", () => ({
  runForegroundPermissionedWatch: ({
    createSubscription,
    onInactive,
  }: {
    createSubscription: () => void;
    onInactive: () => void;
  }) => {
    watch = { onInactive, report: () => {} };
    createSubscription();
    return onInactive;
  },
}));

const { useSelfDeviceLocation } = await import("./useSelfDeviceLocation.ts");

let root: Root | null = null;
let location: ReturnType<typeof useSelfDeviceLocation> = null;

const Probe = ({ enabled }: { enabled: boolean }) => {
  location = useSelfDeviceLocation(enabled);
  return null;
};

const render = async (enabled = true) => {
  root ??= createRoot();
  await act(async () => root?.render(<Probe enabled={enabled} />));
};

beforeEach(async () => {
  jest.useFakeTimers();
  focused = true;
  await render();
  act(() => watch?.report(51.5));
  expect(location).toMatchObject({ cached: false, latitude: 51.5 });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  jest.useRealTimers();
});

test("keeps the last location as a cached one while another screen is open", async () => {
  focused = false;
  await render();
  act(() => jest.advanceTimersByTime(119_000));
  expect(location).toMatchObject({ cached: true, latitude: 51.5 });

  focused = true;
  await render();
  act(() => watch?.report(51.6));
  act(() => jest.advanceTimersByTime(10_000));
  expect(location).toMatchObject({ cached: false, latitude: 51.6 });
});

test("drops the last location after two minutes without a new one", () => {
  act(() => watch?.onInactive());
  expect(location).toMatchObject({ cached: true });
  act(() => jest.advanceTimersByTime(120_000));
  expect(location).toBeNull();
});

test("drops the location at once when it is turned off", async () => {
  await render(false);
  expect(location).toBeNull();
});
