import { unwrapEpochKeyFromWraps } from "@openbeacon/client-core/epochKeys.ts";
import {
  decodeBase64,
  DevicePrivateKeyMaterial,
  type EpochKeyMaterial,
  HistoryPrivateKeyMaterial,
} from "@openbeacon/encryption";
import type { ViewerApi } from "./api.ts";
import type { ViewerKeys } from "./keyStore.ts";
import { EpochKeyUnreadableError } from "./relink.ts";
import type { UnreadableEpochs } from "./unreadableEpochs.ts";

export const keyMaterial = (keys: ViewerKeys) => {
  const historyKeys = new Map(
    keys.historyKeys.map(({ privateKey, version }) => [
      version,
      new HistoryPrivateKeyMaterial(decodeBase64(privateKey)),
    ]),
  );
  return {
    device: {
      deviceId: keys.deviceId,
      privateKey: new DevicePrivateKeyMaterial(decodeBase64(keys.devicePrivateKey)),
      userId: keys.userId,
    },
    getHistoryKey: async (version: number) => historyKeys.get(version) ?? null,
  };
};

export const createEpochKeyResolver = ({ api, keys }: { api: ViewerApi; keys: ViewerKeys }) => {
  const { device, getHistoryKey } = keyMaterial(keys);
  const opened = new Map<string, Promise<EpochKeyMaterial | null>>();
  return ({ epochId, groupId }: { epochId: string; groupId: string }) => {
    const cacheKey = `${groupId.length}:${groupId}:${epochId}`;
    const cached = opened.get(cacheKey);
    if (cached) return cached;
    const opening = api.groupEpoch.getEpochKeyWraps
      .query({ deviceId: keys.deviceId, epochId, groupId })
      .then((wraps) => unwrapEpochKeyFromWraps({ device, epochId, getHistoryKey, wraps }))
      .then((epochKey) => {
        if (!epochKey) opened.delete(cacheKey);
        return epochKey;
      })
      .catch((error: unknown) => {
        opened.delete(cacheKey);
        throw error;
      });
    opened.set(cacheKey, opening);
    return opening;
  };
};

export type EpochKeyResolver = ReturnType<typeof createEpochKeyResolver>;

export const loadGroups = async ({
  api,
  resolveEpochKey,
  unreadableEpochs,
}: {
  api: ViewerApi;
  resolveEpochKey: EpochKeyResolver;
  unreadableEpochs: UnreadableEpochs;
}) => {
  const groups = await api.groupMembership.list.query();
  const loaded = await Promise.all(
    groups.map(async (group) => ({
      ...group,
      latestEpochKey: group.latestEpochId
        ? await resolveEpochKey({ epochId: group.latestEpochId, groupId: group.id })
        : null,
    })),
  );
  const unreadable = loaded.flatMap((group) =>
    group.latestEpochId && !group.latestEpochKey
      ? [{ epochId: group.latestEpochId, groupId: group.id }]
      : [],
  );
  const relinkFor = unreadable.filter((epoch) => !unreadableEpochs.stopped(epoch));
  if (relinkFor.length > 0) throw new EpochKeyUnreadableError(relinkFor);
  unreadableEpochs.keepOnly(unreadable);
  return loaded;
};

export type LoadedGroup = Awaited<ReturnType<typeof loadGroups>>[number];
