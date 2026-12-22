import { expect, spyOn, test } from "bun:test";
import {
  createTimelineClockFormat,
  formatTimelineClock,
  formatTimelineDayEnd,
  formatTimelineHourTick,
  timelineHourTicks,
  timelineWindow,
  timelineWindowTicks,
} from "./timelineClock.ts";
import { timelineMinuteLabels } from "./timelineTrack.ts";

const evening = new Date(2026, 10, 19, 21, 5).getTime();
const midnight = new Date(2026, 10, 20).getTime();

test("a 24-hour phone gets 24-hour times, a 12-hour phone gets 12-hour times", () => {
  expect(formatTimelineClock(evening, true)).toBe("21:05");
  expect(formatTimelineClock(evening, false)).toMatch(/^9:05\s?PM$/i);
  expect(formatTimelineClock(new Date(2026, 10, 19, 0, 30).getTime(), true)).toBe("00:30");
});

test("a day's minute labels share one formatter and match the clock", () => {
  const day = { end: midnight, start: new Date(2026, 10, 19).getTime() };
  const formatters = spyOn(Intl, "DateTimeFormat");
  const labels = timelineMinuteLabels(day, createTimelineClockFormat(false));
  expect(formatters).toHaveBeenCalledTimes(1);
  formatters.mockRestore();
  expect(labels[21 * 60 + 5]).toBe(formatTimelineClock(evening, false));
});

test("the end of the day reads 24:00 only on a 24-hour phone", () => {
  expect(formatTimelineDayEnd(midnight, true)).toBe("24:00");
  expect(formatTimelineDayEnd(midnight, false)).toMatch(/^12:00\s?AM$/i);
});

test("scrubber ticks follow the phone's clock", () => {
  expect([0, 6, 12, 18, 24].map((hour) => formatTimelineHourTick(hour, true))).toEqual([
    "00",
    "06",
    "12",
    "18",
    "24",
  ]);
  expect(
    [0, 6, 12, 18, 24].map((hour) => formatTimelineHourTick(hour, false).replace(/\s/g, " ")),
  ).toEqual(["12 AM", "6 AM", "12 PM", "6 PM", "12 AM"]);
});

test("scrubber keeps every six-hour tick while the labels fit and drops to midnight and noon when they don't", () => {
  expect(timelineHourTicks({ labelWidth: 32, trackWidth: 300 })).toEqual([0, 6, 12, 18, 24]);
  expect(timelineHourTicks({ labelWidth: 75, trackWidth: 300 })).toEqual([0, 6, 12, 18, 24]);
  expect(timelineHourTicks({ labelWidth: 80, trackWidth: 300 })).toEqual([0, 12, 24]);
});

const hour = 60 * 60_000;
const zoomDay = { end: midnight, start: new Date(2026, 10, 19).getTime() };
const atHour = (value: number) => zoomDay.start + value * hour;

test("a zoomed window centres on the time, stays inside the day and holds until its edge", () => {
  const window = timelineWindow({ current: null, day: zoomDay, time: atHour(12), zoom: 4 });
  expect(window).toEqual({ end: atHour(15), start: atHour(9) });
  const next = (time: number) => timelineWindow({ current: window, day: zoomDay, time, zoom: 4 });
  expect(next(atHour(14))).toBe(window);
  expect(next(atHour(15))).toEqual({ end: atHour(18), start: atHour(12) });
  expect(next(atHour(0))).toEqual({ end: atHour(6), start: atHour(0) });
  expect(next(atHour(24))).toEqual({ end: atHour(24), start: atHour(18) });
});

test("zooming out shows the whole day again", () => {
  const current = { end: atHour(15), start: atHour(9) };
  expect(timelineWindow({ current, day: zoomDay, time: atHour(12), zoom: 1 })).toEqual(zoomDay);
});

test("zoomed ticks sit on round times and leave room for their labels", () => {
  const ticks = (from: number, to: number) =>
    timelineWindowTicks({
      day: zoomDay,
      labelWidth: 36,
      trackWidth: 300,
      window: { end: atHour(to), start: atHour(from) },
    }).map((at) => (at - zoomDay.start) / hour);
  expect(ticks(9, 15)).toEqual([10, 11, 12, 13, 14]);
  expect(ticks(9, 10).map((at) => Math.round(at * 60) % 10)).toEqual([0, 0, 0, 0, 0]);
});

test("zoomed ticks stay evenly spaced on the days the clocks change", () => {
  const zone = process.env.TZ;
  process.env.TZ = "Europe/London";
  for (const [month, date, hours] of [
    [2, 29, 23],
    [9, 25, 25],
  ] as const) {
    const day = {
      end: new Date(2026, month, date + 1).getTime(),
      start: new Date(2026, month, date).getTime(),
    };
    expect(day.end - day.start).toBe(hours * 3_600_000);
    const ticks = timelineWindowTicks({
      day,
      labelWidth: 36,
      trackWidth: 300,
      window: { end: day.start + 4 * 3_600_000, start: day.start },
    });
    expect(ticks.map((at) => (at - day.start) / 3_600_000)).toEqual([1, 2, 3]);
  }
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

test("a repeated hour doesn't put two zoomed labels on top of each other", () => {
  const zone = process.env.TZ;
  process.env.TZ = "Europe/Berlin";
  const start = new Date(2026, 9, 25).getTime();
  const ticks = timelineWindowTicks({
    day: { end: new Date(2026, 9, 26).getTime(), start },
    labelWidth: 36,
    trackWidth: 320,
    window: { end: start + 12 * 3_600_000, start },
  });
  expect(ticks.map((at) => (at - start) / 3_600_000)).toEqual([2, 5, 7, 9, 11]);
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});
