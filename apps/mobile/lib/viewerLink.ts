import { parseViewerLinkCode, sealViewerLinkHandover } from "@openbeacon/encryption";
import { trpcClient } from "./api.ts";
import { getBaseUrl, normaliseServerUrl } from "./currentServer.ts";
import { ensureDeviceKeyRegistration } from "./deviceKeys.ts";
import { readHeldHistoryKeys } from "./heldHistoryKeys.ts";
import { thisDeviceNoun } from "./thisDeviceNoun.ts";

export const VIEWER_MISSING_HISTORY_KEY_MESSAGE = `This ${thisDeviceNoun()} doesn’t have your account’s current history key, so it can’t link a web viewer. Restore your recovery phrase in Account → Recovery phrase first.`;

export const readViewerLinkCode = (code: string) => {
  const link = parseViewerLinkCode(code);
  if (!link) return { kind: "notViewerCode" } as const;
  const server = normaliseServerUrl(link.server).url;
  if (!server || new URL(server).origin !== new URL(getBaseUrl()).origin) {
    return { kind: "otherServer" } as const;
  }
  return { kind: "viewerCode", link } as const;
};

export const approveViewerLink = async (
  link: Extract<ReturnType<typeof readViewerLinkCode>, { kind: "viewerCode" }>["link"],
) => {
  const phone = await ensureDeviceKeyRegistration();
  const { hasCurrent, historyKeys } = await readHeldHistoryKeys(phone.userId);
  if (!hasCurrent) throw new Error(VIEWER_MISSING_HISTORY_KEY_MESSAGE);
  const sealed = sealViewerLinkHandover({
    deviceId: phone.deviceId,
    devicePrivateKey: phone.privateKey,
    historyKeys,
    linkId: link.linkId,
    secret: link.secret,
    userId: phone.userId,
    viewerPublicKey: link.publicKey,
  });
  return trpcClient.viewerLink.upload.mutate({
    collectTokenHash: link.collectTokenHash,
    linkId: link.linkId,
    ...sealed,
  });
};
