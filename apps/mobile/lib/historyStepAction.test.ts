import { describe, expect, test } from "bun:test";
import { historyStepAction } from "./historyStepAction.ts";

describe("historyStepAction", () => {
  test("saves a pick that differs from the loaded setting", () => {
    expect(historyStepAction({ picked: "LAST_LOCATION", saved: "MAXIMUM" })).toBe("save");
    expect(historyStepAction({ picked: "MAXIMUM", saved: "DAY_1" })).toBe("save");
  });

  test("advances without saving when the pick matches the loaded setting", () => {
    expect(historyStepAction({ picked: "WEEK_1", saved: "WEEK_1" })).toBe("advance");
  });

  test("advances without saving when nothing was picked", () => {
    expect(historyStepAction({ picked: null, saved: "MAXIMUM" })).toBe("advance");
  });

  test("never advances while the setting is unknown", () => {
    expect(historyStepAction({ picked: "LAST_LOCATION", saved: null })).toBe("wait");
    expect(historyStepAction({ picked: "MAXIMUM", saved: null })).toBe("wait");
    expect(historyStepAction({ picked: null, saved: null })).toBe("wait");
  });
});
