import { describe, expect, test } from "bun:test";
import { describeBattery } from "./battery.ts";

describe("battery level", () => {
  test("is low only below twenty percent, charging or not", () => {
    expect(describeBattery({ batteryLevel: 0, charging: false })).toEqual({
      level: "low",
      low: true,
      label: "0%",
    });
    expect(describeBattery({ batteryLevel: 19, charging: false }).level).toBe("low");
    expect(describeBattery({ batteryLevel: 20, charging: false }).level).toBe("medium");
    expect(describeBattery({ batteryLevel: 60, charging: false }).level).toBe("medium");
    expect(describeBattery({ batteryLevel: 61, charging: false }).level).toBe("full");
    expect(describeBattery({ batteryLevel: 19, charging: true })).toEqual({
      level: "charging",
      low: true,
      label: "19%",
    });
    expect(describeBattery({ batteryLevel: 20, charging: true }).low).toBe(false);
  });

  test("has no percentage when the level is unknown", () => {
    expect(describeBattery({ batteryLevel: null, charging: false })).toEqual({
      level: "unknown",
      low: false,
      label: null,
    });
    expect(describeBattery({ batteryLevel: null, charging: true }).level).toBe("charging");
  });
});
