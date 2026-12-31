import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { localDayOf } from "@openbeacon/client-core/timelineDays.ts";
import { createElement } from "react";
import { type DayClock, hourTicks, useDayClock } from "./dayClock.ts";
import { mount } from "./test/mount.ts";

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

describe("day clock at midnight", () => {
  const evening = new Date(2026, 5, 10, 23, 50).getTime();
  const afterMidnight = new Date(2026, 5, 11, 0, 5).getTime();
  const eight = new Date(2026, 5, 10, 20).getTime();
  let clock: DayClock | null = null;
  let root: Awaited<ReturnType<typeof mount>> | null = null;

  const Clock = ({ now }: { now: number }) => {
    clock = useDayClock(now);
    return null;
  };

  const showAt = async (now: number) => {
    setSystemTime(now);
    await root?.render(createElement(Clock, { now }));
  };

  const run = async (action: (current: DayClock) => void) => {
    const { act } = await import("react");
    await act(async () => clock && action(clock));
  };

  beforeEach(async () => {
    root = await mount();
    await showAt(evening);
  });

  afterEach(async () => {
    await root?.unmount();
    root = null;
    setSystemTime();
  });

  test("moves on to the new day while showing now", async () => {
    await showAt(afterMidnight);
    expect(clock?.live).toBe(true);
    expect(clock?.day.key).toBe("2026-06-11");
  });

  for (const [name, action] of [
    ["scrubbed to", (current: DayClock) => current.place(eight)],
    ["opened from a drive at", (current: DayClock) => current.showTime(eight)],
    ["being played from", (current: DayClock) => current.play(eight)],
  ] as const) {
    test(`stays on the day that was ${name} an earlier time`, async () => {
      Object.assign(globalThis, { cancelAnimationFrame: () => {}, requestAnimationFrame: () => 0 });
      await run(action);
      expect(clock?.isToday).toBe(true);
      await showAt(afterMidnight);
      expect(clock?.day.key).toBe("2026-06-10");
      expect(clock?.isToday).toBe(false);
      expect(clock?.time).toBe(eight);
      await run((current) => current.backToNow());
      expect(clock?.day.key).toBe("2026-06-11");
      expect(clock?.live).toBe(true);
    });
  }
});
