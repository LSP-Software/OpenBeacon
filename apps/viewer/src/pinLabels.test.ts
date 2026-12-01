import { describe, expect, test } from "bun:test";
import { pinGlide, pinStatus, placePinLabels } from "./pinLabels.ts";

const now = Date.parse("2026-12-01T12:00:00Z");
const minutesAgo = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
const battery = { charging: false, level: 64 };

describe("pin status", () => {
  test("a gliding pin reads as updating live", () => {
    expect(
      pinStatus({
        battery,
        isSelf: false,
        live: true,
        now,
        placeName: "Home",
        timestamp: minutesAgo(0),
      }),
    ).toEqual({ long: "Updating live", short: "Updating live", tone: "live" });
  });

  test("a person at a Place shows the Place", () => {
    expect(
      pinStatus({
        battery,
        isSelf: false,
        live: false,
        now,
        placeName: "Home",
        timestamp: minutesAgo(3),
      }).short,
    ).toBe("At Home");
  });

  test("otherwise the label says how long ago it was updated", () => {
    const status = pinStatus({
      battery,
      isSelf: false,
      live: false,
      now,
      placeName: null,
      timestamp: minutesAgo(190),
    });
    expect(status.short).toBe("3h ago");
    expect(status.long).toBe("Updated 3 hours and 10 minutes ago");
    expect(
      pinStatus({
        battery,
        isSelf: false,
        live: false,
        now,
        placeName: null,
        timestamp: minutesAgo(0),
      }).short,
    ).toBe("Just now");
  });

  test("a low battery that has gone quiet uses the app's warning", () => {
    expect(
      pinStatus({
        battery: { charging: false, level: 2 },
        isSelf: false,
        live: false,
        now,
        placeName: "Home",
        timestamp: minutesAgo(180),
      }),
    ).toEqual({
      long: "Updated 3 hours and 0 minutes ago",
      short: "May be out of battery, 3h ago",
      tone: "warn",
    });
  });

  test("your own pin never reads as updating live or out of battery", () => {
    expect(
      pinStatus({
        battery: { charging: false, level: 2 },
        isSelf: true,
        live: true,
        now,
        placeName: null,
        timestamp: minutesAgo(180),
      }),
    ).toEqual({
      long: "Location sent 3 hours and 0 minutes ago",
      short: "3h ago",
      tone: "plain",
    });
  });
});

describe("pin glides", () => {
  const previous = {
    durationMs: 0,
    fixTimeMs: now - 20_000,
    fromLatitude: 51.5,
    fromLongitude: -0.12,
    latitude: 51.5,
    longitude: -0.12,
    startedAtMs: now - 20_000,
  };
  const moved = { latitude: 51.501, longitude: -0.12, timestamp: minutesAgo(0) };

  test("other people's pins glide to a new fix", () => {
    expect(
      pinGlide({ now, pin: { ...moved, isSelf: false }, previous, reduceMotion: false }).durationMs,
    ).toBeGreaterThan(0);
  });

  test("your own pin and every pin under reduced motion jump straight there", () => {
    for (const glide of [
      pinGlide({ now, pin: { ...moved, isSelf: true }, previous, reduceMotion: false }),
      pinGlide({ now, pin: { ...moved, isSelf: false }, previous, reduceMotion: true }),
    ]) {
      expect(glide.durationMs).toBe(0);
      expect(glide.latitude).toBe(moved.latitude);
    }
  });
});

describe("pin label placement", () => {
  const layout = {
    gap: 6,
    height: 44,
    pinRadius: 22,
    viewport: { height: 800, width: 1000 },
  };

  test("labels go to the right of their pins when there is room", () => {
    const sides = placePinLabels({
      ...layout,
      pins: [
        { id: "a", labelWidth: 100, x: 100, y: 100 },
        { id: "b", labelWidth: 100, x: 100, y: 300 },
      ],
    });
    expect([...sides]).toEqual([
      ["a", "right"],
      ["b", "right"],
    ]);
  });

  test("a label moves left when the right is taken and hides when both sides are", () => {
    const sides = placePinLabels({
      ...layout,
      pins: [
        { id: "first", labelWidth: 120, x: 300, y: 300 },
        { id: "second", labelWidth: 120, x: 330, y: 310 },
        { id: "third", labelWidth: 120, x: 320, y: 290 },
      ],
    });
    expect(sides.get("first")).toBe("left");
    expect(sides.get("second")).toBe("right");
    expect(sides.has("third")).toBe(false);
  });

  test("a label flips left at the right edge of the map", () => {
    const sides = placePinLabels({
      ...layout,
      pins: [{ id: "edge", labelWidth: 120, x: 950, y: 300 }],
    });
    expect(sides.get("edge")).toBe("left");
  });

  test("labels keep clear of the open popover and of a pin without a label", () => {
    const sides = placePinLabels({
      ...layout,
      blocked: [{ bottom: 400, left: 128, right: 360, top: 240 }],
      pins: [
        { id: "selected", labelWidth: null, x: 100, y: 300 },
        { id: "near", labelWidth: 100, x: 400, y: 300 },
      ],
    });
    expect(sides.has("selected")).toBe(false);
    expect(sides.get("near")).toBe("right");
  });
});
