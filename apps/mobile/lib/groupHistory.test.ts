import { beforeEach, describe, expect, mock, test } from "bun:test";

const values = new Map<string, number>();

mock.module("react-native-mmkv", () => ({
  createMMKV: () => ({
    getNumber: (key: string) => values.get(key),
    set: (key: string, value: number) => {
      values.set(key, value);
    },
  }),
}));

const { hasUnseenGroupHistory, markGroupHistorySeen } = await import("./groupHistory.ts");

describe("unseen history", () => {
  beforeEach(() => values.clear());

  test("is unseen until viewed, and only newer activity makes it unseen again", () => {
    const at = new Date(2026, 10, 16, 9, 0);
    const later = new Date(at.getTime() + 1_000);
    const seen = { groupId: "family", userId: "me" };
    expect(hasUnseenGroupHistory({ ...seen, latestAt: null })).toBe(false);
    expect(hasUnseenGroupHistory({ ...seen, latestAt: at })).toBe(true);

    markGroupHistorySeen({ ...seen, latestAt: at });
    expect(hasUnseenGroupHistory({ ...seen, latestAt: at })).toBe(false);
    expect(hasUnseenGroupHistory({ ...seen, latestAt: later })).toBe(true);

    markGroupHistorySeen({ ...seen, latestAt: later });
    markGroupHistorySeen({ ...seen, latestAt: at });
    expect(hasUnseenGroupHistory({ ...seen, latestAt: later })).toBe(false);
  });

  test("keeps each account's and group's seen time apart", () => {
    const at = new Date(2026, 10, 16, 9, 0);
    markGroupHistorySeen({ groupId: "family", userId: "me", latestAt: at });
    expect(hasUnseenGroupHistory({ groupId: "friends", userId: "me", latestAt: at })).toBe(true);
    expect(hasUnseenGroupHistory({ groupId: "family", userId: "other", latestAt: at })).toBe(true);
  });
});
