import { unwrapEpochKeyFromWraps } from "@openbeacon/client-core/epochKeys.ts";
import {
  decodeBase64,
  DevicePrivateKeyMaterial,
  HistoryPrivateKeyMaterial,
} from "@openbeacon/encryption";
import type { ViewerApi } from "./api.ts";
import type { ViewerKeys } from "./keyStore.ts";
import { EpochKeyUnreadableError } from "./relink.ts";

export const loadGroups = async ({ api, keys }: { api: ViewerApi; keys: ViewerKeys }) => {
  const device = {
    deviceId: keys.deviceId,
    privateKey: new DevicePrivateKeyMaterial(decodeBase64(keys.devicePrivateKey)),
    userId: keys.userId,
  };
  const historyKeys = new Map(
    keys.historyKeys.map(({ privateKey, version }) => [
      version,
      new HistoryPrivateKeyMaterial(decodeBase64(privateKey)),
    ]),
  );
  const groups = await api.groupMembership.list.query();
  return Promise.all(
    groups.map(async (group) => {
      if (!group.latestEpochId) return { ...group, latestEpochKey: null };
      const epochId = group.latestEpochId;
      const wraps = await api.groupEpoch.getEpochKeyWraps.query({
        deviceId: keys.deviceId,
        epochId,
        groupId: group.id,
      });
      const latestEpochKey = await unwrapEpochKeyFromWraps({
        device,
        epochId,
        getHistoryKey: async (version) => historyKeys.get(version) ?? null,
        wraps,
      });
      if (!latestEpochKey) throw new EpochKeyUnreadableError(group.id);
      return { ...group, latestEpochKey };
    }),
  );
};

export type LoadedGroup = Awaited<ReturnType<typeof loadGroups>>[number];
