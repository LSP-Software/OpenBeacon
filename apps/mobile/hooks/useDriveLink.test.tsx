import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import type { DriveRecord } from "@openbeacon/encryption";
import { act } from "react";
import { createRoot, type Root } from "test-renderer";
import type { LoadedDrive } from "@openbeacon/client-core/driveLoad.ts";
import { useDriveLink } from "./useDriveLink.ts";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const record: DriveRecord = {
  driveId: "a".repeat(32),
  start: { time: 0, latitude: 51.5, longitude: -0.1 },
  end: { time: 600_000, latitude: 51.6, longitude: -0.2 },
  distance: 5_000,
  checkedDistance: 5_000,
  duration: 600,
  topSpeed: 20,
  averageSpeed: 10,
  utcOffsetMinutes: 0,
  counts: { HARD_BRAKING: 0, RAPID_ACCELERATION: 0, SPEEDING: 0, PHONE_USE: 0 },
  passenger: false,
  speedLimitsChecked: true,
  tellGroup: true,
  events: [],
};

const loaded = (driveId: string, senderUserId = "alex"): LoadedDrive => ({
  driveId,
  epochId: "epoch-1",
  epochNumber: 1,
  groupId: "family",
  receivedAt: new Date(0),
  record: { ...record, driveId },
  replacedAt: null,
  senderDeviceId: `${senderUserId}-phone`,
  senderUserId,
  startHour: 0,
});

let root: Root | null = null;
let opened: string[] = [];
let handled = 0;
let refetches = 0;

const Screen = ({
  drives,
  link,
}: {
  drives: readonly LoadedDrive[];
  link: { driveId: string | null; passenger: boolean; senderUserId: string };
}) => {
  const askPassengerFor = useDriveLink({
    drives,
    isFetching: false,
    link,
    onHandled: () => {
      handled += 1;
    },
    open: (drive) => opened.push(`${drive.senderUserId}:${drive.driveId}`),
    refetch: async () => {
      refetches += 1;
    },
  });
  return askPassengerFor;
};

const render = (
  drives: readonly LoadedDrive[],
  link: { driveId: string | null; passenger: boolean; senderUserId?: string },
) =>
  act(async () => {
    root ??= createRoot();
    root.render(<Screen drives={drives} link={{ senderUserId: "alex", ...link }} />);
  });

beforeEach(() => {
  jest.useFakeTimers();
  opened = [];
  handled = 0;
  refetches = 0;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  jest.useRealTimers();
});

test("a linked Drive opens once and tells the screen the link is handled", async () => {
  const drives = [loaded("a".repeat(32))];
  await render(drives, { driveId: "a".repeat(32), passenger: true });
  await render([...drives], { driveId: "a".repeat(32), passenger: true });
  expect(opened).toEqual([`alex:${"a".repeat(32)}`]);
  expect(handled).toBe(1);
});

test("the same Drive linked again after the link was cleared opens again", async () => {
  const drives = [loaded("a".repeat(32))];
  await render(drives, { driveId: "a".repeat(32), passenger: false });
  await render(drives, { driveId: null, passenger: false });
  await render(drives, { driveId: "a".repeat(32), passenger: false });
  expect(opened).toEqual([`alex:${"a".repeat(32)}`, `alex:${"a".repeat(32)}`]);
});

test("each linked Drive gets its own refetch attempts while it uploads", async () => {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await render([], { driveId: "a".repeat(32), passenger: false });
    await act(async () => jest.advanceTimersByTime(10_000));
  }
  expect(refetches).toBe(6);
  await render([], { driveId: "b".repeat(32), passenger: false });
  await act(async () => jest.advanceTimersByTime(10_000));
  expect(refetches).toBe(7);
});

test("a link opens the linked member's Drive, not another member's copy with the same id", async () => {
  const driveId = "a".repeat(32);
  const drives = [loaded(driveId, "jo"), loaded(driveId)];
  await render(drives, { driveId, passenger: false });
  expect(opened).toEqual([`alex:${driveId}`]);
  await render(drives, { driveId: null, passenger: false });
  await render(drives, { driveId, passenger: false, senderUserId: "jo" });
  expect(opened).toEqual([`alex:${driveId}`, `jo:${driveId}`]);
});

test("a link never falls back to another member's copy while the linked Drive is missing", async () => {
  const driveId = "a".repeat(32);
  await render([loaded(driveId, "jo")], { driveId, passenger: false });
  await act(async () => jest.advanceTimersByTime(10_000));
  expect(opened).toEqual([]);
  expect(refetches).toBe(1);
});
