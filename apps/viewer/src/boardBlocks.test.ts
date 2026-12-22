import { describe, expect, test } from "bun:test";
import { localDayOf } from "@openbeacon/client-core/timelineDays.ts";
import type { TimelinePosition } from "@openbeacon/client-core/timelineTypes.ts";
import { boardBlocks } from "./boardBlocks.ts";

const day = localDayOf(new Date(2026, 11, 1, 12).getTime());
const at = (hour: number, minute = 0) => new Date(2026, 11, 1, hour, minute).getTime();
const home: TimelinePosition = { accuracy: 10, latitude: 51.5226, longitude: -0.1366, speed: 0 };
const office: TimelinePosition = { accuracy: 10, latitude: 51.516, longitude: -0.12, speed: 0 };
const places = [
  {
    emoji: "🏠",
    geometry: {
      latitude: home.latitude,
      longitude: home.longitude,
      radiusMeters: 250,
      v: 1 as const,
    },
    id: "home",
    name: "Home",
  },
];

describe("day board rows", () => {
  test("stops carry their Place, and moves, pauses and gaps keep their shape", () => {
    expect(
      boardBlocks({
        day,
        historyStart: day.start,
        places,
        segments: [
          { kind: "stay", start: at(0), end: at(8), position: home },
          { kind: "moving", start: at(8), end: at(8, 30), from: home, to: office },
          { kind: "stay", start: at(8, 30), end: at(12), position: office },
          { kind: "pause", start: at(12), end: at(13), from: office, to: office },
          { kind: "noLocation", start: at(13), end: at(14), lastSeen: null },
        ],
      }),
    ).toEqual([
      { kind: "stay", start: at(0), end: at(8), place: { emoji: "🏠", name: "Home" } },
      { kind: "moving", start: at(8), end: at(8, 30), place: null },
      { kind: "stay", start: at(8, 30), end: at(12), place: null },
      { kind: "pause", start: at(12), end: at(13), place: null },
      { kind: "noLocation", start: at(13), end: at(14), place: null },
    ]);
  });

  test("next-door stays join into one stop", () => {
    const nearHome = { ...home, latitude: home.latitude + 0.0002 };
    const blocks = boardBlocks({
      day,
      historyStart: day.start,
      places,
      segments: [
        { kind: "stay", start: at(9), end: at(10), position: home },
        { kind: "stay", start: at(10), end: at(11), position: nearHome },
      ],
    });
    expect(blocks).toEqual([
      { kind: "stay", start: at(9), end: at(11), place: { emoji: "🏠", name: "Home" } },
    ]);
  });

  test("the part of the day before someone's history starts is not available", () => {
    expect(
      boardBlocks({
        day,
        historyStart: at(6),
        places,
        segments: [{ kind: "stay", start: at(6), end: at(7), position: home }],
      })[0],
    ).toEqual({ kind: "notAvailable", start: day.start, end: at(6), place: null });
  });
});
