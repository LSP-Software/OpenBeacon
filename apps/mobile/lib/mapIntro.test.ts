import { beforeEach, expect, mock, test } from "bun:test";

const stored = new Map<string, string | boolean>();
mock.module("react-native-mmkv", () => ({
  useMMKVString: (key: string) => [stored.get(key)],
}));
mock.module("./storage.ts", () => ({
  storage: {
    getString: (key: string) => stored.get(key),
    remove: (key: string) => stored.delete(key),
    set: (key: string, value: string | boolean) => stored.set(key, value),
  },
}));
const { finishMapIntro, startMapIntro, useMapIntro } = await import("./mapIntro.ts");

beforeEach(() => stored.clear());

test("each part of the introduction ends on its own and only for that account", () => {
  startMapIntro("user-1");
  startMapIntro("user-2");
  finishMapIntro("user-1", "tourOffered");

  expect(useMapIntro("user-1")).toEqual({
    tourOffered: false,
    checklistOpen: true,
    updateNowTip: true,
  });
  expect(useMapIntro("user-2")?.tourOffered).toBe(true);
});

test("finishing every part ends the introduction for good", () => {
  startMapIntro("user-1");
  finishMapIntro("user-1", "tourOffered");
  finishMapIntro("user-1", "checklistOpen");
  finishMapIntro("user-1", "updateNowTip");
  finishMapIntro("user-1", "tourOffered");

  expect(useMapIntro("user-1")).toBeNull();
});

test("an account that never started the introduction isn't given one by replaying the tour", () => {
  finishMapIntro("user-1", "tourOffered");

  expect(useMapIntro("user-1")).toBeNull();
});
