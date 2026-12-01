import { tryCatch } from "@openbeacon/shared";
import { z } from "zod";
import { queryClient, trpc, trpcClient } from "./api.ts";
import { refuseStartedRounds } from "./accountSession.ts";
import { clearApiCompatibility } from "./apiCompatibility.ts";
import { authClient, forgetSessionTokenToRevoke } from "./auth-client.ts";
import {
  deleteDeviceKey,
  forgetDeviceKeyRegistration,
  getStoredDeviceId,
  stopDeviceKeyRegistrations,
} from "./deviceKeys.ts";
import { isDeviceRemovedError } from "./deviceRemovedError.ts";
import { clearDriveCaches } from "@openbeacon/client-core/driveLoad.ts";
import { clearGroupColors } from "./groupColor.ts";
import { settleBy } from "./deadline.ts";
import { abortHistoryExport, clearHistoryExports } from "./historyExportFile.ts";
import { clearImageCache } from "./imageCache.ts";
import { resetImageKeyCheck } from "./imageKeySelfCheck.ts";
import { deleteStoredHistoryKeys } from "./historyKeys.ts";
import { clearPendingSharingChanges, getPendingSharingChanges } from "./locationSharing.ts";
import { deleteOwnImageKey } from "./ownImageKey.ts";
import { parseJson } from "./parseJson.ts";
import { clearPendingJoinCodes } from "./pendingJoinCode.ts";
import { clearRecoveryPhrasePdfs } from "./recoveryPhrasePdf.ts";
import { readRegisteredDevice } from "./registeredDevice.ts";
import { deleteSavedDeviceLink } from "./savedDeviceLink.ts";
import { invalidateSecretWrites } from "./secretStorage.ts";
import { storage } from "./storage.ts";
import { clearTrackingKeyCheck } from "./trackingKeyCheck.ts";
import { clearTrackingUploadTimes } from "./trackingUploadTime.ts";

export type EndSessionReason =
  "signedOut" | "phoneRemoved" | "accountDeleted" | "serverChanged" | "sessionLost";

export const endSessionClears = {
  signedOut: {
    credentials: "signOut",
    queuedPoints: "heldBackByPause",
    pendingSharingChanges: true,
    pendingJoinCodes: true,
    keyMaterial: "keep",
    compatibility: false,
    securityAlerts: "keep",
  },
  phoneRemoved: {
    credentials: "signOut",
    queuedPoints: "all",
    pendingSharingChanges: true,
    pendingJoinCodes: true,
    keyMaterial: "wipe",
    compatibility: false,
    securityAlerts: "clear",
  },
  accountDeleted: {
    credentials: "signOut",
    queuedPoints: "all",
    pendingSharingChanges: true,
    pendingJoinCodes: true,
    keyMaterial: "wipe",
    compatibility: false,
    securityAlerts: "clear",
  },
  serverChanged: {
    credentials: "signOutAndDropRevokeToken",
    queuedPoints: "all",
    pendingSharingChanges: true,
    pendingJoinCodes: true,
    keyMaterial: "keepUntilExpiry",
    compatibility: true,
    securityAlerts: "keep",
  },
  sessionLost: {
    credentials: "keep",
    queuedPoints: "none",
    pendingSharingChanges: false,
    pendingJoinCodes: true,
    keyMaterial: "keepUntilExpiry",
    compatibility: false,
    securityAlerts: "keep",
  },
} as const satisfies Record<
  EndSessionReason,
  {
    credentials: "signOut" | "signOutAndDropRevokeToken" | "keep";
    queuedPoints: "all" | "heldBackByPause" | "none";
    pendingSharingChanges: boolean;
    pendingJoinCodes: boolean;
    keyMaterial: "wipe" | "keepUntilExpiry" | "keep";
    compatibility: boolean;
    securityAlerts: "keep" | "clear";
  }
>;

const LOST_SESSIONS_KEY = "session.lost";

const lostSessionsSchema = z.array(
  z.object({ userId: z.string(), lostAt: z.number(), hasRecoveryPhrase: z.boolean().optional() }),
);

export const readLostSessions = () => {
  const stored = storage.getString(LOST_SESSIONS_KEY);
  if (!stored) return [];
  const parsed = lostSessionsSchema.safeParse(parseJson(stored));
  return parsed.success ? parsed.data : [];
};

const writeLostSessions = (sessions: z.infer<typeof lostSessionsSchema>) => {
  if (sessions.length) storage.set(LOST_SESSIONS_KEY, JSON.stringify(sessions));
  else storage.remove(LOST_SESSIONS_KEY);
};

const recordLostSession = (lost: z.infer<typeof lostSessionsSchema>[number]) =>
  writeLostSessions([
    ...readLostSessions().filter((session) => session.userId !== lost.userId),
    lost,
  ]);

const forgetLostSession = (userId: string) =>
  writeLostSessions(readLostSessions().filter((session) => session.userId !== userId));

const wipeKeyMaterial = async ({
  deviceId,
  historyKeyVersion,
  userId,
}: {
  deviceId: string | undefined;
  historyKeyVersion: number;
  userId: string;
}) => {
  await invalidateSecretWrites(userId);
  await tryCatch(
    deleteStoredHistoryKeys({
      userId,
      upToVersion: Math.max(historyKeyVersion, 100),
    }),
  );
  if (deviceId) await tryCatch(deleteSavedDeviceLink({ deviceId, userId }));
  await tryCatch(deleteOwnImageKey(userId));
  await tryCatch(deleteDeviceKey(userId));
  for (const key of storage.getAllKeys()) {
    if (key.split(/[."[\],]/).includes(userId)) storage.remove(key);
  }
  forgetLostSession(userId);
};

const isRemovedAfterSessionLoss = async (registered: { deviceId: string }) => {
  const result = await tryCatch(
    trpcClient.auth.providers.query(undefined, { context: { handleDeviceErrors: false } }),
  );
  if ((await readRegisteredDevice())?.deviceId !== registered.deviceId) return null;
  return isDeviceRemovedError(result.error);
};

export const endSession = async ({
  reason,
  serverDeadline,
}: {
  reason: EndSessionReason;
  serverDeadline?: number;
}): Promise<{ signedOut: boolean }> => {
  resetImageKeyCheck();
  abortHistoryExport();
  await tryCatch(Promise.resolve().then(clearImageCache));
  await tryCatch(Promise.resolve().then(clearHistoryExports));
  await tryCatch(Promise.resolve().then(clearRecoveryPhrasePdfs));
  const clears = endSessionClears[reason];
  const registered = await readRegisteredDevice();
  if (reason === "sessionLost") {
    await tryCatch((await import("./tracking.ts")).forgetPushToken());
    if (!registered) return { signedOut: false };
    stopDeviceKeyRegistrations();
    const removed = await isRemovedAfterSessionLoss(registered);
    if (removed === null) return { signedOut: false };
    if (removed) {
      await (await import("./deviceRemoved.ts")).handleDeviceRemoved();
      return { signedOut: true };
    }
  }
  stopDeviceKeyRegistrations();
  const userId =
    registered?.userId ??
    (clears.credentials === "keep"
      ? undefined
      : (await settleBy(tryCatch(trpcClient.auth.deviceKeyContext.query()), serverDeadline, null))
          ?.data?.userId);
  const deviceId = registered?.deviceId ?? (userId ? getStoredDeviceId(userId) : undefined);
  await queryClient.cancelQueries();
  const recoveryStatus = queryClient.getQueryData(trpc.accountRecovery.status.queryKey());
  const historyKeyVersion = recoveryStatus?.currentHistoryKey?.version ?? 0;
  const tracking = await import("./tracking.ts");
  await tryCatch(tracking.revokeTrackingAccess({ keepDeviceRegistration: true }));
  await tryCatch(tracking.forgetPushToken());

  let keepPendingSharingChanges = !clears.pendingSharingChanges;
  if (userId && clears.queuedPoints === "all") {
    await tryCatch(tracking.deleteQueuedTrackingPoints({ deviceId, userId }));
  }
  if (userId && clears.queuedPoints === "heldBackByPause") {
    const pending = getPendingSharingChanges(userId);
    if (pending.account?.paused || pending.device?.paused) {
      const deleted = await tryCatch(tracking.deleteQueuedTrackingPoints({ deviceId, userId }));
      if (deleted.error) keepPendingSharingChanges = true;
    }
  }
  if (userId && clears.keyMaterial === "wipe") {
    await wipeKeyMaterial({ deviceId, historyKeyVersion, userId });
  } else if (userId && clears.credentials !== "keep") {
    await tryCatch(deleteOwnImageKey(userId));
  }
  if (!keepPendingSharingChanges) clearPendingSharingChanges();

  forgetDeviceKeyRegistration();
  refuseStartedRounds();
  await tryCatch(
    import("./notifications.ts").then((notices) =>
      notices.clearEventNotices({ keepSecurityAlerts: clears.securityAlerts === "keep" }),
    ),
  );
  let signedOut = false;
  if (clears.credentials !== "keep") {
    const result = await settleBy(tryCatch(authClient.signOut()), serverDeadline, null);
    signedOut = !!result && !result.error && !result.data.error;
    await settleBy(
      tryCatch(import("./auth.ts").then(({ forgetGoogleSignIn }) => forgetGoogleSignIn())),
      Math.min(serverDeadline ?? Number.POSITIVE_INFINITY, Date.now() + 3_000),
      null,
    );
  }
  if (clears.credentials === "signOutAndDropRevokeToken") {
    await tryCatch(forgetSessionTokenToRevoke());
  }
  if (clears.credentials !== "keep") {
    await tryCatch(import("./speedLimitPacks.ts").then((packs) => packs.deleteSpeedLimitData()));
    await tryCatch(
      import("../modules/openbeacon-tracking/index.ts").then((tracking) =>
        tracking.default.clearDriveRecords(),
      ),
    );
  }
  if (clears.pendingJoinCodes) clearPendingJoinCodes();
  queryClient.clear();
  clearDriveCaches();
  await tryCatch(Promise.resolve().then(clearImageCache));
  await tryCatch(Promise.resolve().then(clearHistoryExports));
  await tryCatch(Promise.resolve().then(clearRecoveryPhrasePdfs));
  clearGroupColors();
  clearTrackingUploadTimes();
  clearTrackingKeyCheck();
  if (clears.compatibility) clearApiCompatibility();
  if (userId && clears.keyMaterial === "keepUntilExpiry") {
    recordLostSession({
      userId,
      lostAt: Date.now(),
      ...(recoveryStatus ? { hasRecoveryPhrase: Boolean(recoveryStatus.recoveryKey) } : {}),
    });
  }
  return { signedOut };
};

export const settleLostSessions = async ({
  now = Date.now(),
  userId,
}: {
  now?: number;
  userId: string | null;
}) => {
  for (const lost of readLostSessions()) {
    if (lost.userId === userId) {
      forgetLostSession(lost.userId);
      continue;
    }
    if (!userId && now - lost.lostAt < 30 * 24 * 60 * 60_000) continue;
    const deviceId = getStoredDeviceId(lost.userId);
    const tracking = await import("./tracking.ts");
    await tryCatch(tracking.deleteQueuedTrackingPoints({ deviceId, userId: lost.userId }));
    clearPendingSharingChanges(lost.userId);
    await wipeKeyMaterial({ deviceId, historyKeyVersion: 0, userId: lost.userId });
  }
};
