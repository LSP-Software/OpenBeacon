import { describe, expect, test } from "bun:test";
import { localDayOf } from "@openbeacon/client-core/timelineDays.ts";
import { hourTicks } from "./dayClock.ts";

process.env.TZ = "Europe/London";

const labelledTimes = (date: Date) => {
  const day = localDayOf(date.getTime());
  return hourTicks(day).map(({ fraction, hour }) => {
    const at = new Date(day.start + fraction * (day.end - day.start));
    return [hour, `${at.getHours()}:${String(at.getMinutes()).padStart(2, "0")}`];
  });
};

describe("day board hour labels", () => {
  test("sit at their own hour on a normal day", () => {
    expect(labelledTimes(new Date(2026, 5, 10, 12))).toEqual([
      [0, "0:00"],
      [6, "6:00"],
      [12, "12:00"],
      [18, "18:00"],
      [24, "0:00"],
    ]);
  });

  test("sit at their own hour when the clocks go forward", () => {
    expect(labelledTimes(new Date(2026, 2, 29, 12))).toEqual([
      [0, "0:00"],
      [6, "6:00"],
      [12, "12:00"],
      [18, "18:00"],
      [24, "0:00"],
    ]);
  });

  test("sit at their own hour when the clocks go back", () => {
    expect(labelledTimes(new Date(2026, 9, 25, 12))).toEqual([
      [0, "0:00"],
      [6, "6:00"],
      [12, "12:00"],
      [18, "18:00"],
      [24, "0:00"],
    ]);
  });
});
