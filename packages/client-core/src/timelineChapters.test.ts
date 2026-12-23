import { expect, test } from "bun:test";
import { timelineDayStats } from "./timeline.ts";
import {
  timelineChapterAt,
  timelineChapters,
  timelinePlayStep,
  timelineStillSpans,
} from "./timelineChapters.ts";
import type { TimelinePosition, TimelineSegment } from "./timelineTypes.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const day = { end: 24 * HOUR, key: "2026-12-17", start: 0 };

const metersNorth = (meters: number): TimelinePosition => ({
  accuracy: 8,
  latitude: 51.5 + meters / 111_195,
  longitude: -0.1,
  speed: 10,
});
const HOME = metersNorth(0);
const SCHOOL = metersNorth(3_000);
const places = [
  { position: HOME, id: "home" },
  { position: SCHOOL, id: "school" },
].map(({ id, position }) => ({
  geometry: {
    latitude: position.latitude,
    longitude: position.longitude,
    radiusMeters: 120,
    v: 1 as const,
  },
  id,
}));

const stay = (start: number, end: number, position: TimelinePosition): TimelineSegment => ({
  end: end * MINUTE,
  kind: "stay",
  position,
  start: start * MINUTE,
});
const move = (
  start: number,
  end: number,
  from: TimelinePosition,
  to: TimelinePosition,
): TimelineSegment => ({ end: end * MINUTE, from, kind: "moving", start: start * MINUTE, to });
const gone = (start: number, end: number): TimelineSegment => ({
  end: end * MINUTE,
  kind: "noLocation",
  lastSeen: HOME,
  start: start * MINUTE,
});
const drive = (start: number, end: number) => ({
  driveId: `${start}`,
  record: { distance: 3_210, end: { time: end * MINUTE }, start: { time: start * MINUTE } },
});

const build = (
  segments: readonly TimelineSegment[],
  drives: ReturnType<typeof drive>[] = [],
  historyStart = 0,
) =>
  timelineChapters({
    day,
    drives,
    historyStart,
    segments,
    stops: timelineDayStats({ places, segments }).stops,
  });

const outline = (chapters: ReturnType<typeof build>) =>
  chapters.map(({ drive: driven, end, kind, placeId, start, toPlaceId }) =>
    [
      kind,
      `${start / MINUTE}-${end / MINUTE}`,
      ...(driven ? [`drive ${driven.driveId}`] : []),
      ...(placeId ? [`at ${placeId}`] : []),
      ...(toPlaceId ? [`to ${toPlaceId}`] : []),
    ].join(" "),
  );

test("a trip is named after the place it ends at, and a stop after the place it's in", () => {
  const chapters = build([
    stay(0, 60, HOME),
    move(60, 65, HOME, metersNorth(1_500)),
    move(65, 70, metersNorth(1_500), SCHOOL),
    stay(70, 90, SCHOOL),
    move(90, 95, SCHOOL, metersNorth(6_000)),
    stay(95, 120, metersNorth(6_000)),
  ]);
  expect(outline(chapters)).toEqual([
    "stay 0-60 at home",
    "moving 60-70 to school",
    "stay 70-90 at school",
    "moving 90-95",
    "stay 95-120",
  ]);
  expect(Math.round((chapters[1]?.distanceMeters ?? 0) / 10)).toBe(300);
});

test("a trip that ends without a location isn't given a destination", () => {
  expect(outline(build([move(0, 5, HOME, SCHOOL), gone(5, 30), stay(30, 60, SCHOOL)]))).toEqual([
    "moving 0-5",
    "noLocation 5-30",
    "stay 30-60 at school",
  ]);
});

test("drifting around inside a stop stays one stop, but leaving and coming back is a trip", () => {
  expect(
    outline(
      build([
        stay(0, 60, HOME),
        move(60, 61, HOME, metersNorth(40)),
        stay(61, 120, metersNorth(40)),
        move(120, 121, metersNorth(40), HOME),
        stay(121, 180, HOME),
      ]),
    ),
  ).toEqual(["stay 0-180 at home"]);
  expect(
    outline(
      build([
        stay(0, 60, HOME),
        move(60, 70, HOME, metersNorth(800)),
        move(70, 80, metersNorth(800), HOME),
        stay(80, 120, HOME),
      ]),
    ),
  ).toEqual(["stay 0-60 at home", "moving 60-80 to home", "stay 80-120 at home"]);
});

test("a drive takes in its short waits and the minute or two either side", () => {
  const chapters = build(
    [
      stay(0, 58, HOME),
      move(58, 60, HOME, metersNorth(200)),
      move(60, 65, metersNorth(200), metersNorth(1_500)),
      stay(65, 68, metersNorth(1_500)),
      move(68, 74, metersNorth(1_500), SCHOOL),
      move(74, 75, SCHOOL, SCHOOL),
      stay(75, 90, SCHOOL),
    ],
    [drive(60, 74)],
  );
  expect(outline(chapters)).toEqual([
    "stay 0-58 at home",
    "moving 58-75 drive 60 to school",
    "stay 75-90 at school",
  ]);
  expect(chapters[1]?.distanceMeters).toBe(3_210);
});

test("a long walk to the car isn't counted as part of the drive", () => {
  expect(
    outline(
      build(
        [
          stay(0, 30, HOME),
          move(30, 45, HOME, metersNorth(900)),
          move(45, 60, metersNorth(900), SCHOOL),
          stay(60, 90, SCHOOL),
        ],
        [drive(45, 60)],
      ),
    ),
  ).toEqual([
    "stay 0-30 at home",
    "moving 30-45",
    "moving 45-60 drive 45 to school",
    "stay 60-90 at school",
  ]);
});

test("losing the location mid-drive still shows the gap", () => {
  expect(
    outline(
      build(
        [
          move(0, 10, HOME, metersNorth(900)),
          gone(10, 25),
          move(25, 30, metersNorth(2_000), SCHOOL),
          stay(30, 60, SCHOOL),
        ],
        [drive(0, 30)],
      ),
    ),
  ).toEqual([
    "moving 0-10 drive 0",
    "noLocation 10-25",
    "moving 25-30 drive 0 to school",
    "stay 30-60 at school",
  ]);
});

test("time before the shared history is marked as not available", () => {
  expect(outline(build([stay(120, 180, HOME)], [], 2 * HOUR))).toEqual([
    "notAvailable 0-120",
    "stay 120-180 at home",
  ]);
});

test("the chapter at a time is the later one at an edge, unless that's where the location was lost", () => {
  const chapters = build([stay(0, 60, HOME), move(60, 70, HOME, SCHOOL), gone(70, 100)]);
  const kindAt = (minute: number) => timelineChapterAt(chapters, minute * MINUTE)?.kind;
  expect([kindAt(30), kindAt(60), kindAt(70), kindAt(71), kindAt(101)]).toEqual([
    "stay",
    "moving",
    "moving",
    "noLocation",
    undefined,
  ]);
});

test("still spans are the times when nobody shown is travelling", () => {
  const chapters = [
    { end: 30, kind: "moving" as const, start: 20 },
    { end: 50, kind: "stay" as const, start: 30 },
    { end: 40, kind: "flight" as const, start: 25 },
    { end: 200, kind: "moving" as const, start: 90 },
  ];
  expect(timelineStillSpans({ chapters, from: 0, to: 100 })).toEqual([
    { end: 20, start: 0 },
    { end: 90, start: 40 },
  ]);
  expect(timelineStillSpans({ chapters: [], from: 5, to: 10 })).toEqual([{ end: 10, start: 5 }]);
});

const playThrough = ({ end, rate, start }: { end: number; rate: number; start: number }) => {
  const stillSpans = [{ end: 10 * HOUR, start: 0 }];
  let time = start;
  let elapsed = 0;
  while (time < end && elapsed < 60_000) {
    time = timelinePlayStep({ elapsed: 16, end: 24 * HOUR, rate, stillSpans, time });
    elapsed += 16;
  }
  return elapsed;
};

test("playback skips through long still spans and plays trips at the chosen rate", () => {
  expect(playThrough({ end: 10 * HOUR, rate: 900, start: 0 })).toBeLessThan(2_200);
  const trip = playThrough({ end: 10 * HOUR + 30 * MINUTE, rate: 900, start: 10 * HOUR });
  expect(Math.round(trip / 100)).toBe(20);
});

test("a step never jumps over the start of a trip or past the end", () => {
  const step = (time: number, elapsed: number) =>
    timelinePlayStep({
      elapsed,
      end: 100_000,
      rate: 10,
      stillSpans: [{ end: 50_000, start: 0 }],
      time,
    });
  expect(step(10_000, 60_000)).toBe(50_000);
  expect(step(50_000, 100)).toBe(51_000);
  expect(step(50_000, 60_000)).toBe(100_000);
});
