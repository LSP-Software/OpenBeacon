import { describe, expect, test } from "bun:test";
import type { EpochKeyMaterial } from "@openbeacon/encryption";
import { tryCatch } from "@openbeacon/shared";
import type { ViewerApi } from "./api.ts";
import { loadGroups } from "./groups.ts";
import { EpochKeyUnreadableError, needsRelink } from "./relink.ts";
import { createUnreadableEpochs, RELINKS_BEFORE_GIVING_UP } from "./unreadableEpochs.ts";

const readableKey = { readable: true } as unknown as EpochKeyMaterial;

const group = (id: string, latestEpochId: string) => ({
  id,
  image: null,
  imageKey: null,
  latestEpochId,
  members: [],
  name: id,
});

const setup = (initial: { family: string; friends: string }) => {
  const latest = { ...initial };
  const items = new Map<string, string>();
  const unreadableEpochs = createUnreadableEpochs({
    getItem: (key) => items.get(key) ?? null,
    removeItem: (key) => {
      items.delete(key);
    },
    setItem: (key, value) => {
      items.set(key, value);
    },
  });
  const api = {
    groupMembership: {
      list: {
        query: async () => [group("family", latest.family), group("friends", latest.friends)],
      },
    },
  } as unknown as ViewerApi;
  const load = () =>
    tryCatch(
      loadGroups({
        api,
        resolveEpochKey: async ({ epochId }) => (epochId === "broken" ? null : readableKey),
        unreadableEpochs,
      }),
    );
  const relinkUntilLoaded = async () => {
    let relinks = 0;
    for (;;) {
      const result = await load();
      if (!result.error) return { groups: result.data, relinks };
      if (!(result.error instanceof EpochKeyUnreadableError)) throw result.error;
      expect(needsRelink(result.error)).toBe(true);
      unreadableEpochs.relinked(result.error.epochs);
      relinks += 1;
      if (relinks > 10) throw new Error("The web viewer kept relinking.");
    }
  };
  return { latest, load, relinkUntilLoaded };
};

describe("loading groups with a latest Epoch key that won't open", () => {
  test("relinks for it at first", async () => {
    const { load } = setup({ family: "broken", friends: "epoch-1" });
    const result = await load();
    expect(result.error).toBeInstanceOf(EpochKeyUnreadableError);
    expect(result.error instanceof EpochKeyUnreadableError && result.error.epochs).toEqual([
      { epochId: "broken", groupId: "family" },
    ]);
  });

  test("stops relinking after a few tries and shows that group as unreadable", async () => {
    const { relinkUntilLoaded } = setup({ family: "broken", friends: "epoch-1" });
    const { groups, relinks } = await relinkUntilLoaded();
    expect(relinks).toBe(RELINKS_BEFORE_GIVING_UP);
    expect(groups.map(({ id, latestEpochKey }) => [id, latestEpochKey])).toEqual([
      ["family", null],
      ["friends", readableKey],
    ]);
  });

  test("keeps loading without relinking once it gave up on that epoch", async () => {
    const { load, relinkUntilLoaded } = setup({ family: "broken", friends: "epoch-1" });
    await relinkUntilLoaded();
    expect((await load()).error).toBeNull();
    expect((await load()).error).toBeNull();
  });

  test("relinks again when the group's latest epoch changes", async () => {
    const { latest, load, relinkUntilLoaded } = setup({ family: "broken", friends: "epoch-1" });
    await relinkUntilLoaded();
    latest.family = "epoch-2";
    expect((await load()).error).toBeNull();
    latest.family = "broken";
    expect((await load()).error).toBeInstanceOf(EpochKeyUnreadableError);
    expect((await relinkUntilLoaded()).relinks).toBe(RELINKS_BEFORE_GIVING_UP);
  });

  test("still fails on other errors", async () => {
    const unreadableEpochs = createUnreadableEpochs({
      getItem: () => null,
      removeItem: () => {},
      setItem: () => {},
    });
    const api = {
      groupMembership: { list: { query: async () => [group("family", "epoch-1")] } },
    } as unknown as ViewerApi;
    const result = await tryCatch(
      loadGroups({
        api,
        resolveEpochKey: async () => {
          throw new TypeError("Failed to fetch");
        },
        unreadableEpochs,
      }),
    );
    expect(result.error).toBeInstanceOf(TypeError);
  });
});
