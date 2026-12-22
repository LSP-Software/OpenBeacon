import { afterEach, expect, mock, test } from "bun:test";
import { act } from "react";
import { createRoot, type Root } from "test-renderer";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const platform = { OS: "android" };
let frames: ((now: number) => void)[] = [];
let reportHeading: ((degrees: number) => void) | null = null;
let rendered: (number | null)[] = [];

mock.module("react-native", () => ({ Platform: platform }));
mock.module("@react-navigation/native", () => ({ useIsFocused: () => true }));
mock.module("expo-location", () => ({
  watchHeadingAsync: (listener: (degrees: number) => void) => {
    reportHeading = listener;
  },
}));
mock.module("../lib/resolveUsableDeviceHeading.ts", () => ({
  resolveUsableDeviceHeading: (degrees: number) => degrees,
}));
mock.module("../lib/runForegroundPermissionedWatch.ts", () => ({
  runForegroundPermissionedWatch: ({ createSubscription }: { createSubscription: () => void }) => {
    createSubscription();
    return () => {};
  },
}));

const { useSelfDeviceHeading } = await import("./useSelfDeviceHeading.ts");

const originalRequestAnimationFrame = globalThis.requestAnimationFrame;
const originalCancelAnimationFrame = globalThis.cancelAnimationFrame;
let root: Root | null = null;

const Probe = () => {
  rendered.push(useSelfDeviceHeading(true));
  return null;
};

const headingsFor = async (degrees: number) => {
  globalThis.requestAnimationFrame = (frame) => frames.push(frame);
  globalThis.cancelAnimationFrame = () => {};
  root = createRoot();
  await act(async () => root?.render(<Probe />));
  let now = 1_000;
  const settle = () => {
    while (frames.length > 0) {
      const due = frames;
      frames = [];
      now += 60;
      act(() => {
        for (const frame of due) frame(now);
      });
    }
  };
  act(() => reportHeading?.(degrees));
  settle();
  const first = rendered.at(-1);
  const rendersBefore = rendered.length;
  act(() => reportHeading?.(degrees + 4));
  settle();
  return { extraRenders: rendered.length - rendersBefore, first, last: rendered.at(-1) };
};

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  frames = [];
  rendered = [];
  globalThis.requestAnimationFrame = originalRequestAnimationFrame;
  globalThis.cancelAnimationFrame = originalCancelAnimationFrame;
});

test("Android only hears about headings its pin can show, five degrees apart", async () => {
  platform.OS = "android";
  const { extraRenders, first, last } = await headingsFor(90);
  expect(first).toBe(90);
  expect(last).toBe(90);
  expect(extraRenders).toBeLessThanOrEqual(1);
});

test("a heading just short of north is north on Android", async () => {
  platform.OS = "android";
  expect((await headingsFor(358)).first).toBe(0);
});

test("iOS keeps the exact heading", async () => {
  platform.OS = "ios";
  const { extraRenders, first, last } = await headingsFor(91);
  expect(first).toBe(91);
  expect(last).toBeGreaterThan(91);
  expect(extraRenders).toBeGreaterThan(1);
});
