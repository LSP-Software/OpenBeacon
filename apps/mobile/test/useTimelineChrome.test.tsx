import { afterAll, beforeAll, expect, jest, mock, test } from "bun:test";
import React, { act } from "react";
import { createRoot } from "test-renderer";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let screenReader = false;
mock.module("react-native", () => ({
  AccessibilityInfo: {
    addEventListener: () => ({ remove: () => {} }),
    isScreenReaderEnabled: async () => screenReader,
  },
}));
mock.module("react-native-reanimated", () => ({
  Easing: { cubic: () => 0, out: () => 0 },
  useSharedValue: <T,>(value: T) => React.useRef({ value }).current,
  withTiming: <T,>(value: T) => value,
}));

const { useTimelineChrome } = await import("../hooks/useTimelineChrome.ts");

beforeAll(() => {
  jest.useFakeTimers();
});
afterAll(() => {
  jest.useRealTimers();
});

const renderChrome = async (first: Parameters<typeof useTimelineChrome>[0]) => {
  const current: { chrome: ReturnType<typeof useTimelineChrome> | null } = { chrome: null };
  const Harness = (props: Parameters<typeof useTimelineChrome>[0]) => {
    current.chrome = useTimelineChrome(props);
    return null;
  };
  const root = createRoot();
  await act(async () => root.render(<Harness {...first} />));
  const chrome = () => {
    if (!current.chrome) throw new Error("chrome not rendered");
    return current.chrome;
  };
  return {
    pass: (ms: number) => act(async () => jest.advanceTimersByTime(ms)),
    rerender: (next: Parameters<typeof useTimelineChrome>[0]) =>
      act(async () => root.render(<Harness {...next} />)),
    shown: () => chrome().shown,
    toggle: () => act(async () => chrome().toggle()),
    unmount: () => act(async () => root.unmount()),
  };
};

const ready = { canHide: true, finished: false, playing: false };

test("tapping the map hides the controls and brings them back", async () => {
  const view = await renderChrome(ready);
  await view.pass(60_000);
  expect(view.shown()).toBe(true);
  await view.toggle();
  expect(view.shown()).toBe(false);
  await view.toggle();
  expect(view.shown()).toBe(true);
  await view.unmount();
});

test("the controls leave a few seconds into playback and return when it ends", async () => {
  const view = await renderChrome({ ...ready, playing: true });
  await view.pass(3_400);
  expect(view.shown()).toBe(true);
  await view.pass(200);
  expect(view.shown()).toBe(false);
  await view.toggle();
  expect(view.shown()).toBe(true);
  await view.pass(3_600);
  expect(view.shown()).toBe(false);
  await view.rerender({ ...ready, finished: true });
  expect(view.shown()).toBe(true);
  await view.unmount();
});

test("the controls stay while there is nothing to look at", async () => {
  const view = await renderChrome({ ...ready, canHide: false });
  await view.toggle();
  expect(view.shown()).toBe(true);
  await view.rerender(ready);
  expect(view.shown()).toBe(true);
  await view.unmount();
});

test("the controls never leave a screen reader user", async () => {
  screenReader = true;
  const view = await renderChrome({ ...ready, playing: true });
  await view.pass(10_000);
  expect(view.shown()).toBe(true);
  await view.toggle();
  expect(view.shown()).toBe(true);
  screenReader = false;
  await view.unmount();
});
