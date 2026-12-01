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
});
