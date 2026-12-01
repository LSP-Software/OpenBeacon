import { describe, expect, test } from "bun:test";
import { createUnreadableEpochs, RELINKS_BEFORE_GIVING_UP } from "./unreadableEpochs.ts";

const memoryStorage = () => {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    items,
    removeItem: (key: string) => {
      items.delete(key);
    },
    setItem: (key: string, value: string) => {
      items.set(key, value);
    },
  };
};

const family = { epochId: "epoch-2", groupId: "family" };

const relinkTimes = (epochs: ReturnType<typeof createUnreadableEpochs>, times: number) => {
  for (let relink = 0; relink < times; relink += 1) epochs.relinked([family]);
};

describe("unreadable latest Epoch keys", () => {
  test(`keeps relinking until ${RELINKS_BEFORE_GIVING_UP} relinks found the same epoch unreadable`, () => {
    const epochs = createUnreadableEpochs(memoryStorage());
    relinkTimes(epochs, RELINKS_BEFORE_GIVING_UP - 1);
    expect(epochs.stopped(family)).toBe(false);
    epochs.relinked([family]);
    expect(epochs.stopped(family)).toBe(true);
  });

  test("the count survives a new viewer session reading the same storage", () => {
    const storage = memoryStorage();
    relinkTimes(createUnreadableEpochs(storage), RELINKS_BEFORE_GIVING_UP);
    expect(createUnreadableEpochs(storage).stopped(family)).toBe(true);
  });

  test("stores only group and epoch ids", () => {
    const storage = memoryStorage();
    createUnreadableEpochs(storage).relinked([family]);
    expect([...storage.items.values()]).toEqual([
      JSON.stringify([{ epochId: "epoch-2", groupId: "family", relinks: 1 }]),
    ]);
  });

  test("a new latest epoch starts the count again", () => {
    const epochs = createUnreadableEpochs(memoryStorage());
    relinkTimes(epochs, RELINKS_BEFORE_GIVING_UP);
    const next = { epochId: "epoch-3", groupId: "family" };
    expect(epochs.stopped(next)).toBe(false);
    epochs.relinked([next]);
    expect(epochs.stopped(family)).toBe(false);
    for (let relink = 1; relink < RELINKS_BEFORE_GIVING_UP; relink += 1) epochs.relinked([next]);
    expect(epochs.stopped(next)).toBe(true);
  });

  test("counts each group on its own", () => {
    const epochs = createUnreadableEpochs(memoryStorage());
    const friends = { epochId: "epoch-9", groupId: "friends" };
    relinkTimes(epochs, RELINKS_BEFORE_GIVING_UP);
    epochs.relinked([friends]);
    expect(epochs.stopped(family)).toBe(true);
    expect(epochs.stopped(friends)).toBe(false);
  });

  test("forgets groups whose latest epoch is no longer unreadable", () => {
    const epochs = createUnreadableEpochs(memoryStorage());
    relinkTimes(epochs, RELINKS_BEFORE_GIVING_UP);
    epochs.keepOnly([{ epochId: "epoch-3", groupId: "family" }]);
    expect(epochs.stopped(family)).toBe(false);
    relinkTimes(epochs, RELINKS_BEFORE_GIVING_UP - 1);
    expect(epochs.stopped(family)).toBe(false);
  });

  test("signing out clears the count", () => {
    const storage = memoryStorage();
    const epochs = createUnreadableEpochs(storage);
    relinkTimes(epochs, RELINKS_BEFORE_GIVING_UP);
    epochs.clear();
    expect(epochs.stopped(family)).toBe(false);
    expect(storage.items.size).toBe(0);
  });

  test("still stops relinking in this tab when storage is unavailable", () => {
    const epochs = createUnreadableEpochs({
      getItem: () => {
        throw new Error("SecurityError");
      },
      removeItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("SecurityError");
      },
    });
    relinkTimes(epochs, RELINKS_BEFORE_GIVING_UP);
    expect(epochs.stopped(family)).toBe(true);
  });

  test("ignores a damaged stored value", () => {
    const storage = memoryStorage();
    storage.setItem("openbeacon.viewer.unreadableEpochs", "{not json");
    const epochs = createUnreadableEpochs(storage);
    expect(epochs.stopped(family)).toBe(false);
    epochs.relinked([family]);
    expect(epochs.stopped(family)).toBe(false);
  });
});
