import { getHistoryPublicKey } from "@openbeacon/encryption";
import { trpcClient } from "./api.ts";
import { getStoredHistoryKey } from "./historyKeys.ts";

export const readHeldHistoryKeys = async (userId: string) => {
  const status = await trpcClient.accountRecovery.status.query();
  const historyKeys = (
    await Promise.all(
      status.historyKeys.map(async ({ publicKey, version }) => {
        const privateKey = await getStoredHistoryKey({ userId, version });
        return privateKey && getHistoryPublicKey(privateKey) === publicKey
          ? [{ privateKey, version }]
          : [];
      }),
    )
  ).flat();
  const currentVersion = status.currentHistoryKey?.version;
  return {
    hasCurrent: historyKeys.some(({ version }) => version === currentVersion),
    historyKeys,
  };
};
