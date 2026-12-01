import { z } from "zod";

const STORAGE_KEY = "openbeacon.viewer.unreadableEpochs";

export const RELINKS_BEFORE_GIVING_UP = 3;

const entriesSchema = z.array(
  z.object({
    epochId: z.string(),
    groupId: z.string(),
    relinks: z.number().int().nonnegative(),
  }),
);

type Entry = z.infer<typeof entriesSchema>[number];
type Epoch = { epochId: string; groupId: string };

export const createUnreadableEpochs = (
  storage: Pick<Storage, "getItem" | "removeItem" | "setItem">,
) => {
  let remembered: Entry[] = [];

  const read = () => {
    try {
      const stored = storage.getItem(STORAGE_KEY);
      if (stored === null) return remembered;
      const parsed = entriesSchema.safeParse(JSON.parse(stored));
      return parsed.success ? parsed.data : remembered;
    } catch {
      return remembered;
    }
  };

  const write = (entries: Entry[]) => {
    remembered = entries;
    try {
      if (entries.length === 0) storage.removeItem(STORAGE_KEY);
      else storage.setItem(STORAGE_KEY, JSON.stringify(entries));
    } catch {}
  };

  return {
    clear: () => write([]),
    keepOnly: (current: readonly Epoch[]) => {
      const entries = read();
      const kept = entries.filter((entry) =>
        current.some(
          ({ epochId, groupId }) => entry.groupId === groupId && entry.epochId === epochId,
        ),
      );
      if (kept.length !== entries.length) write(kept);
    },
    relinked: (epochs: readonly Epoch[]) => {
      const entries = read();
      write([
        ...entries.filter((entry) => !epochs.some(({ groupId }) => groupId === entry.groupId)),
        ...epochs.map(({ epochId, groupId }) => {
          const previous = entries.find(
            (entry) => entry.groupId === groupId && entry.epochId === epochId,
          );
          return { epochId, groupId, relinks: (previous?.relinks ?? 0) + 1 };
        }),
      ]);
    },
    stopped: ({ epochId, groupId }: Epoch) =>
      read().some(
        (entry) =>
          entry.groupId === groupId &&
          entry.epochId === epochId &&
          entry.relinks >= RELINKS_BEFORE_GIVING_UP,
      ),
  };
};

export type UnreadableEpochs = ReturnType<typeof createUnreadableEpochs>;
