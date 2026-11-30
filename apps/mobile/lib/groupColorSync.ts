import { openGroupColor } from "@openbeacon/client-core/personalData.ts";
import { tryCatch } from "@openbeacon/shared";
import { trpcClient } from "./api.ts";
import type { GroupColor } from "@openbeacon/client-core/groupColor.ts";
import {
  getReadGroupColorCiphertexts,
  setGroupColor,
  setReadGroupColorCiphertexts,
} from "./groupColor.ts";
import { createPersonalDataOpener, resealForSelf, sealForSelf } from "./personalData.ts";

export const groupColorSyncQueryOptions = (userId: string | undefined) => ({
  queryKey: ["personalGroupColors", userId],
  enabled: !!userId,
  staleTime: 5 * 60_000,
  queryFn: async () => {
    if (userId) await syncGroupColors(userId);
    return null;
  },
});

export const saveGroupColor = async ({
  userId,
  groupId,
  color,
}: {
  userId: string;
  groupId: string;
  color: GroupColor;
}) => {
  const read = getReadGroupColorCiphertexts(userId) ?? (await syncGroupColors(userId, false));
  const expectedCiphertext = read.get(groupId) ?? null;
  const ciphertext = await sealForSelf({
    userId,
    purpose: "group-color",
    binding: [userId, groupId],
    plaintext: color,
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5_000);
  const result = await tryCatch(
    trpcClient.groupMembership.updateColor.mutate(
      { groupId, ciphertext, expectedCiphertext },
      { signal: controller.signal },
    ),
  );
  clearTimeout(timeout);
  if (result.error) {
    throw controller.signal.aborted
      ? new Error("Couldn’t reach the server. Try again.")
      : result.error;
  }
  getReadGroupColorCiphertexts(userId)?.set(groupId, ciphertext);
  setGroupColor(groupId, color);
};

export const syncGroupColors = async (userId: string, reseal = true) => {
  const records = await trpcClient.groupMembership.colors.query();
  const ciphertexts = new Map(records.map((record) => [record.groupId, record.ciphertext]));
  setReadGroupColorCiphertexts(userId, ciphertexts);
  const read = createPersonalDataOpener(userId);
  const colors: Parameters<typeof resealForSelf>[0]["records"] = [];
  let resealRejected = false;
  for (const record of records) {
    const result = await tryCatch(
      openGroupColor({ read, userId, groupId: record.groupId, sealed: record.ciphertext }),
    );
    if (!result.data) continue;
    setGroupColor(record.groupId, result.data);
    colors.push({
      purpose: "group-color",
      binding: [userId, record.groupId],
      sealed: record.ciphertext,
      plaintext: result.data,
      upload: async (ciphertext: string) => {
        const uploaded = await tryCatch(
          trpcClient.groupMembership.updateColor.mutate({
            groupId: record.groupId,
            ciphertext,
            expectedCiphertext: record.ciphertext,
          }),
        );
        if (uploaded.error) {
          resealRejected = true;
          throw uploaded.error;
        }
        ciphertexts.set(record.groupId, ciphertext);
      },
    });
  }
  if (!reseal) return ciphertexts;
  await tryCatch(resealForSelf({ userId, records: colors }));
  if (resealRejected) await tryCatch(syncGroupColors(userId, false));
  return ciphertexts;
};
