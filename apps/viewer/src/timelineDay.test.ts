import { describe, expect, test } from "bun:test";
import { metersBetween } from "@openbeacon/client-core/places.ts";
import { timelineDayStats } from "@openbeacon/client-core/timeline.ts";
import type { TimelinePosition, TimelineSegment } from "@openbeacon/client-core/timelineTypes.ts";
import { dayEntries, entryAt, formatEntryDuration, peopleAt, personAt } from "./timelineDay.ts";

const at = (hour: number, minute = 0) => new Date(2026, 11, 1, hour, minute).getTime();
const home: TimelinePosition = { accuracy: 10, latitude: 51.5226, longitude: -0.1366, speed: 0 };
const corner: TimelinePosition = { accuracy: 10, latitude: 51.52, longitude: -0.13, speed: 4 };
const office: TimelinePosition = { accuracy: 10, latitude: 51.516, longitude: -0.12, speed: 0 };
const nextDoor: TimelinePosition = { ...office, latitude: office.latitude + 0.0002 };
const places = [
  {
    geometry: {
      latitude: home.latitude,
      longitude: home.longitude,
      radiusMeters: 150,
      v: 1 as const,
    },
    id: "home",
  },
];
const placeName = (placeId: string | null) => (placeId === "home" ? "Home" : null);

const segments: TimelineSegment[] = [
  { kind: "stay", start: at(0), end: at(8), position: home },
  { kind: "moving", start: at(8), end: at(8, 10), from: home, to: corner },
  { kind: "moving", start: at(8, 10), end: at(8, 30), from: corner, to: office },
  { kind: "stay", start: at(8, 30), end: at(10), position: office },
  { kind: "moving", start: at(10), end: at(10, 2), from: office, to: nextDoor },
  { kind: "stay", start: at(10, 2), end: at(12), position: nextDoor },
  { kind: "pause", start: at(12), end: at(13), from: nextDoor, to: nextDoor },
  { kind: "noLocation", start: at(13), end: at(14), lastSeen: nextDoor },
];
const { stops } = timelineDayStats({ places, segments });

describe("the selected person's day list", () => {
  test("lists stops with their Place, joins a move's legs and skips moves inside a stop", () => {
    expect(dayEntries({ segments, stops })).toEqual([
      { distanceMeters: 0, end: at(8), kind: "stop", placeId: "home", route: null, start: at(0) },
      {
        distanceMeters: metersBetween(home, corner) + metersBetween(corner, office),
        end: at(8, 30),
        kind: "moving",
        placeId: null,
        route: null,
        start: at(8),
      },
      {
        distanceMeters: 0,
        end: at(12),
        kind: "stop",
        placeId: null,
        route: null,
        start: at(8, 30),
      },
      { distanceMeters: 0, end: at(13), kind: "pause", placeId: null, route: null, start: at(12) },
      {
        distanceMeters: 0,
        end: at(14),
        kind: "noLocation",
        placeId: null,
        route: null,
        start: at(13),
      },
    ]);
  });

  test("joins a flight's legs into one entry named by its airports", () => {
    const heathrow: TimelinePosition = {
      accuracy: 10,
      latitude: 51.4712,
      longitude: -0.4528,
      speed: 0,
    };
    const midway: TimelinePosition = { accuracy: 10, latitude: 53.5, longitude: -2, speed: 240 };
    const edinburgh: TimelinePosition = {
      accuracy: 10,
      latitude: 55.9473,
      longitude: -3.3607,
      speed: 8,
    };
    const flight: TimelineSegment[] = [
      { kind: "flight", start: at(9), end: at(9, 40), from: heathrow, to: midway },
      { kind: "flight", start: at(9, 40), end: at(10, 20), from: midway, to: edinburgh },
    ];
    expect(dayEntries({ segments: flight, stops: [] })).toEqual([
      {
        distanceMeters: metersBetween(heathrow, midway) + metersBetween(midway, edinburgh),
        end: at(10, 20),
        kind: "flight",
        placeId: null,
        route: "LHR → EDI",
        start: at(9),
      },
    ]);
    expect(personAt({ placeName, segments: flight, stops: [], time: at(9, 20) }).status).toBe(
      "Flying",
    );
  });

  test("highlights the entry under the time line, preferring the one that starts there", () => {
    const entries = dayEntries({ segments, stops });
    expect(entryAt(entries, at(8, 15))?.kind).toBe("moving");
    expect(entryAt(entries, at(8, 30))?.kind).toBe("stop");
    expect(entryAt(entries, at(15))).toBeNull();
  });

  test("durations read like the design", () => {
    expect(formatEntryDuration(24 * 60_000)).toBe("24 min");
    expect(formatEntryDuration(4 * 60 * 60_000)).toBe("4 hr");
    expect(formatEntryDuration((8 * 60 + 12) * 60_000)).toBe("8 hr 12 min");
  });
});

describe("a person scrubbed back", () => {
  const status = (time: number) => personAt({ placeName, segments, stops, time });

  test("uses the app's Timeline wording", () => {
    expect(status(at(7)).status).toBe("At Home");
    expect(status(at(8, 20)).status).toBe("Moving");
    expect(status(at(11)).status).toBe("Stopped");
    expect(status(at(12, 30)).status).toBe("Sharing paused");
    expect(status(at(13, 30)).status).toBe("No location");
  });

  test("moves along the route while moving", () => {
    const { position } = status(at(8, 5));
    expect(position?.latitude).toBeCloseTo((home.latitude + corner.latitude) / 2, 6);
  });

  test("stays where they were last seen while there's no location", () => {
    expect(status(at(13, 30)).position).toEqual(nextDoor);
    expect(
      personAt({
        placeName,
        segments: [{ kind: "noLocation", start: at(0), end: at(2), lastSeen: null }],
        stops: [],
        time: at(1),
      }).position,
    ).toBeNull();
  });
});

describe("people on the map on a past day", () => {
  test("are where the day puts them at that time, not where they are now", () => {
    const rows = new Map([
      ["nan", { places: [{ id: "home", name: "Home" }], segments, stops }],
      ["bart", { places: [], segments: segments.slice(3, 4), stops: [] }],
      ["empty", { places: [], segments: [], stops: [] }],
    ]);

    const shown = peopleAt({ rows, time: at(9), userIds: ["nan", "bart", "empty", "missing"] });

    expect(shown.map(({ position, status, userId }) => ({ position, status, userId }))).toEqual([
      { position: office, status: "Stopped", userId: "nan" },
      { position: office, status: "Stopped", userId: "bart" },
    ]);
    expect(peopleAt({ rows, time: at(7), userIds: ["nan"] })).toMatchObject([
      { position: home, status: "At Home", userId: "nan" },
    ]);
  });
});
