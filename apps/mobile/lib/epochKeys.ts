import { type EpochKeyDevice, unwrapEpochKeyFromWraps } from "@openbeacon/client-core/epochKeys.ts";
import type { HistoryPrivateKeyMaterial } from "@openbeacon/encryption";
import { trpcClient } from "./api.ts";
import { ensureDeviceKeyRegistration } from "./deviceKeys.ts";
import { getStoredHistoryKey } from "./historyKeys.ts";

export const createHistoryKeyReader = (userId: string) => {
  const loaded = new Map<number, Promise<HistoryPrivateKeyMaterial | null>>();
  return (version: number) => {
    const historyKey = loaded.get(version) ?? getStoredHistoryKey({ userId, version });
    loaded.set(version, historyKey);
    return historyKey;
  };
};

export const resolveEpochKey = async ({
  device: knownDevice,
  epochId,
  groupId,
}: {
  device?: EpochKeyDevice;
  epochId: string;
  groupId: string;
}) => {
  const device = knownDevice ?? (await ensureDeviceKeyRegistration());
  const wraps = await trpcClient.groupEpoch.getEpochKeyWraps.query({
    deviceId: device.deviceId,
    epochId,
    groupId,
  });
  return unwrapEpochKeyFromWraps({
    device,
    epochId,
    getHistoryKey: (version) => getStoredHistoryKey({ userId: device.userId, version }),
    wraps,
  });
};
