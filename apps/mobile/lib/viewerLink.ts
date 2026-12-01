import {
  isNewerViewerLinkCode,
  parseViewerLinkCode,
  sealViewerLinkHandover,
} from "@openbeacon/encryption";
import { tryCatch } from "@openbeacon/shared";
import { startAccountRound } from "./accountSession.ts";
import { trpcClient } from "./api.ts";
import { confirmWithPhoneLock } from "./appLock.ts";
import { getBaseUrl, normaliseServerUrl } from "./currentServer.ts";
import { ensureDeviceKeyRegistration } from "./deviceKeys.ts";
import { readHeldHistoryKeys } from "./heldHistoryKeys.ts";
import { showEventNotice } from "./notifications.ts";
import { thisDeviceNoun } from "./thisDeviceNoun.ts";

export const VIEWER_MISSING_HISTORY_KEY_MESSAGE = `This ${thisDeviceNoun()} doesn’t have your account’s current history key, so it can’t link a web viewer. Restore your recovery phrase in Account → Recovery phrase first.`;

export const viewerAddress = (viewerUrl: string) => {
  const url = new URL(viewerUrl);
  const address = `${url.host}${url.pathname}`.replace(/\/+$/, "");
  return url.protocol === "https:" ? address : `${url.protocol}//${address}`;
};

export const readViewerLinkCode = (code: string) => {
  if (isNewerViewerLinkCode(code)) return { kind: "newerVersion" } as const;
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
  signal?: AbortSignal,
) => {
  const phone = await ensureDeviceKeyRegistration();
  const { hasCurrent, historyKeys } = await readHeldHistoryKeys(phone.userId);
  if (signal?.aborted) return "cancelled" as const;
  if (!hasCurrent) return "missingHistoryKey" as const;
  const phoneLock = await confirmWithPhoneLock("Link a web viewer", { strongBiometrics: true });
  if (phoneLock !== "confirmed" && phoneLock !== "noScreenLock") return phoneLock;
  if (signal?.aborted) return "cancelled" as const;
  const sealed = sealViewerLinkHandover({
    deviceId: phone.deviceId,
    devicePrivateKey: phone.privateKey,
    historyKeys,
    linkId: link.linkId,
    secret: link.secret,
    userId: phone.userId,
    viewerPublicKey: link.publicKey,
  });
  await trpcClient.viewerLink.upload.mutate({
    collectTokenHash: link.collectTokenHash,
    linkId: link.linkId,
    ...sealed,
  });
  const linkedAt = new Date().toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  await tryCatch(
    showEventNotice({
      body: `This ${thisDeviceNoun()} linked a web viewer at ${linkedAt}. If this wasn’t you, sign it out in Devices.`,
      groupName: null,
      key: `viewer-linked-${link.linkId}`,
      kind: "accountAlert",
      link: { href: "/account/devices", url: "openbeacon:///account/devices" },
      round: startAccountRound(phone.userId),
      title: "Web viewer linked",
    }),
  );
  return "linked" as const;
};
