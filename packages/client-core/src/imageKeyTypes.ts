import type { RouterOutputs } from "@openbeacon/api";

export type StoredImageKey = NonNullable<
  RouterOutputs["groupMembership"]["list"][number]["imageKey"]
>;
