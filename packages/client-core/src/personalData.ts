import {
  type DevicePrivateKeyMaterial,
  getPersonalDataHistoryKeyVersion,
  type HistoryPrivateKeyMaterial,
  openPersonalData,
  type PersonalDataPurpose,
} from "@openbeacon/encryption";
import { isGroupColor } from "./groupColor.ts";

export const createPersonalDataReader = ({
  readDeviceKey,
  readHistoryKey,
}: {
  readDeviceKey: () => Promise<DevicePrivateKeyMaterial | null>;
  readHistoryKey: (version: number) => Promise<HistoryPrivateKeyMaterial | null>;
}) => {
  let deviceKey: Promise<DevicePrivateKeyMaterial | null> | undefined;
  return async ({
    purpose,
    binding,
    sealed,
  }: {
    purpose: PersonalDataPurpose;
    binding: string[];
    sealed: string;
  }) => {
    const version = getPersonalDataHistoryKeyVersion(sealed);
    if (version === null) {
      deviceKey ??= readDeviceKey();
      const privateKey = await deviceKey;
      if (!privateKey) return null;
      return openPersonalData({ privateKey, purpose, binding, sealed });
    }
    const historyKey = await readHistoryKey(version);
    if (!historyKey) return null;
    return openPersonalData({
      historyPrivateKeys: new Map([[version, historyKey]]),
      purpose,
      binding,
      sealed,
    });
  };
};

type PersonalDataReader = ReturnType<typeof createPersonalDataReader>;

export const openNickname = ({
  read,
  userId,
  groupId,
  memberId,
  sealed,
}: {
  read: PersonalDataReader;
  userId: string;
  groupId: string;
  memberId: string;
  sealed: string;
}) => read({ purpose: "nickname", binding: [userId, groupId, memberId], sealed });

export const openGroupColor = async ({
  read,
  userId,
  groupId,
  sealed,
}: {
  read: PersonalDataReader;
  userId: string;
  groupId: string;
  sealed: string;
}) => {
  const color = await read({ purpose: "group-color", binding: [userId, groupId], sealed });
  return color !== null && isGroupColor(color) ? color : null;
};
