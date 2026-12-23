import { expect, test } from "bun:test";
import {
  chapterStatus,
  everyoneStatus,
  formatChapterLength,
  type LaneChapter,
  laneChapters,
  nearestTimelineScale,
  personStatus,
} from "./timelineLane.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const chapter = (values: Partial<LaneChapter>): LaneChapter => ({
  distanceMeters: 0,
  drive: null,
  emoji: null,
  end: 9 * HOUR,
  kind: "stay",
  placeId: null,
  start: 8 * HOUR,
  title: "Stopped",
  toPlaceId: null,
  ...values,
});

const statusOf = (values: Partial<LaneChapter>, extra: { pauseOngoing?: boolean } = {}) =>
  personStatus({
    chapter: chapter(values),
    flightRoute: "LHR → JFK",
    formatClock: (time) => `${time / HOUR}:00`,
    formatLength: (meters) => `${meters / 1000} km`,
    from: 0,
    name: "Maya",
    pauseOngoing: extra.pauseOngoing ?? false,
    speed: "31 mph",
    to: 24 * HOUR,
  });

test("chapters are named after places the group still has", () => {
  const position = { accuracy: 5, latitude: 51.5, longitude: -0.1, speed: 0 };
  const away = { ...position, latitude: 51.6 };
  const segments = [
    { end: HOUR, kind: "stay" as const, position, start: 0 },
    { end: 2 * HOUR, from: position, kind: "moving" as const, start: HOUR, to: away },
    { end: 3 * HOUR, kind: "stay" as const, position: away, start: 2 * HOUR },
  ];
  const named = (places: Array<{ emoji: string; id: string; name: string }>) =>
    laneChapters({
      day: { end: 24 * HOUR, key: "day", start: 0 },
      drives: [],
      historyStart: 0,
      places,
      segments,
      stops: [
        { end: HOUR, placeId: "home", position, start: 0 },
        { end: 3 * HOUR, placeId: "work", position: away, start: 2 * HOUR },
      ],
    }).map(({ emoji, title }) => [emoji, title]);
  expect(
    named([
      { emoji: "🏠", id: "home", name: "Home" },
      { emoji: "💼", id: "work", name: "Work" },
    ]),
  ).toEqual([
    ["🏠", "Home"],
    [null, "Moving to Work"],
    ["💼", "Work"],
  ]);
  expect(named([])).toEqual([
    [null, "Stopped"],
    [null, "Moving"],
    [null, "Stopped"],
  ]);
});

test("the status says where someone is, or how fast and far they're going", () => {
  expect(statusOf({ placeId: "home", title: "Home" })).toEqual({
    detail: "8:00–9:00",
    title: "At Home",
  });
  expect(statusOf({})).toEqual({ detail: "8:00–9:00", title: "Stopped" });
  expect(statusOf({ distanceMeters: 4000, kind: "moving", title: "Moving" })).toEqual({
    detail: "31 mph, 4 km",
    title: "Moving",
  });
  expect(statusOf({ kind: "flight", title: "Flight" })).toEqual({
    detail: "LHR → JFK, 8:00–9:00",
    title: "Flying",
  });
});

test("an ongoing pause doesn't claim to know when it started", () => {
  expect(statusOf({ kind: "pause", title: "Sharing paused" }).detail).toBe(
    "Maya paused from 8:00 to 9:00",
  );
  expect(statusOf({ kind: "pause", title: "Sharing paused" }, { pauseOngoing: true }).detail).toBe(
    "Maya paused some time after 8:00",
  );
});

test("with everyone shown, the status names who is moving", () => {
  const person = (name: string, kind: LaneChapter["kind"] | null, isSelf = false) => ({
    chapter: kind ? chapter({ kind, title: kind === "moving" ? "Drive to Work" : "Home" }) : null,
    isSelf,
    name,
  });
  expect(everyoneStatus([person("Maya", "stay"), person("Theo", null)])).toEqual({
    detail: "Nobody is moving",
    title: "Everyone",
  });
  expect(everyoneStatus([person("Maya", "moving"), person("Theo", "stay")])).toEqual({
    detail: "Drive to Work",
    title: "Maya is moving",
  });
  expect(everyoneStatus([person("You", "moving", true)]).title).toBe("You’re moving");
  expect(everyoneStatus([person("Maya", "moving"), person("Theo", "flight")])).toEqual({
    detail: "Maya, Theo",
    title: "2 people moving",
  });
});

test("lengths leave out empty minutes and never read zero", () => {
  expect([10_000, 45 * MINUTE, 2 * HOUR, 2 * HOUR + 5 * MINUTE].map(formatChapterLength)).toEqual([
    "1 min",
    "45 min",
    "2 h",
    "2 h 5 min",
  ]);
});

test("a pinch settles on the closest scale", () => {
  expect(
    [20 * HOUR, 4 * HOUR, 5 * HOUR, 50 * MINUTE, 5 * MINUTE].map(nearestTimelineScale),
  ).toEqual([12 * HOUR, 3 * HOUR, 6 * HOUR, HOUR, HOUR / 4]);
  expect(chapterStatus(chapter({ kind: "noLocation", title: "No location" }))).toBe("No location");
});
