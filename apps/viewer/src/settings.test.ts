import { describe, expect, test } from "bun:test";

const values = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => values.get(key) ?? null,
    removeItem: (key: string) => {
      values.delete(key);
    },
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  },
});

const { keepSettingsInMemory, updateSettings } = await import("./settings.ts");

const stored = () => {
  const value = values.get("openbeacon.viewer.settings");
  return value === undefined ? null : JSON.parse(value);
};

describe("settings", () => {
  test("on a shared computer they never reach the browser's storage", () => {
    keepSettingsInMemory(true);
    updateSettings({ theme: "dark", hiddenGroups: ["group-1"] });

    expect(stored()).toBeNull();

    keepSettingsInMemory(false);
    updateSettings({ speed: "kmh" });

    expect(stored()).toMatchObject({ hiddenGroups: [], speed: "kmh", theme: "system" });
  });

  test("a change made in another tab is kept when this tab changes something else", () => {
    updateSettings({ hiddenGroups: [] });
    const otherTab = { ...stored(), dismissedCrashAlerts: ["crash-1"], hiddenGroups: ["group-1"] };
    values.set("openbeacon.viewer.settings", JSON.stringify(otherTab));
    dispatchEvent(Object.assign(new Event("storage"), { key: "openbeacon.viewer.settings" }));

    updateSettings({ theme: "dark" });

    expect(stored()).toEqual({ ...otherTab, theme: "dark" });
  });
});
