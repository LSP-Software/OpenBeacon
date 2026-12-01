import { Prisma, type PrismaClient, SessionKind } from "@openbeacon/database";
import type { AlertDevice } from "@openbeacon/email";
import { devicePlatformSchema } from "@openbeacon/schemas";
import { TRPCError } from "@trpc/server";
import { lockUserGroups } from "./lockUserGroups.ts";
import { ReasonError } from "./reasonError.ts";
import { retryOnTransactionConflict } from "./retryOnTransactionConflict.ts";
import { endViewerSessions } from "./viewerSessions.ts";

export const toAlertDevice = (device: {
  name: string;
  model: string | null;
  platform: string | null;
}): AlertDevice => ({
  name: device.name,
  model: device.model,
  platform: devicePlatformSchema.safeParse(device.platform).data ?? null,
});

export const removeUserDevice = async ({
  db,
  deviceId,
  userId,
  currentSessionId,
  current,
  pendingOnly = false,
}: {
  db: Pick<PrismaClient, "$transaction">;
  deviceId: string;
  userId: string;
  currentSessionId: string;
  current: boolean;
  pendingOnly?: boolean;
}) =>
  retryOnTransactionConflict(() =>
    db.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM "User" WHERE id = ${userId} FOR NO KEY UPDATE`);
      const device = await tx.userDevice.findFirst({
        where: { id: deviceId, userId, revokedAt: null },
        select: { name: true, model: true, platform: true, activatedAt: true },
      });
      const currentSession = await tx.session.findFirst({
        where: { id: currentSessionId, userId },
        select: { deviceId: true },
      });
      if (!device || !currentSession) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "This device has already been removed.",
        });
      }
      if (pendingOnly && device.activatedAt) throw alreadySetUpError();
      if (!current && currentSession.deviceId === deviceId) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "To remove this phone, sign out and choose to remove it.",
        });
      }
      const revokedWhilePending = device.activatedAt
        ? false
        : (
            await tx.userDevice.updateMany({
              where: { id: deviceId, activatedAt: null, revokedAt: null },
              data: { revokedAt: new Date() },
            })
          ).count === 1;
      if (!revokedWhilePending) {
        if (pendingOnly) throw alreadySetUpError();
        await lockUserGroups(tx, userId);
        await tx.userDevice.update({ where: { id: deviceId }, data: { revokedAt: new Date() } });
        await tx.group.updateMany({
          data: { epochRotationRequired: true },
          where: { groupMembers: { some: { userId } } },
        });
      }
      await tx.deviceLink.deleteMany({ where: { deviceId } });
      await tx.viewerLink.deleteMany({ where: { deviceId, collectedAt: null } });
      await tx.pushToken.deleteMany({ where: { deviceId } });
      await tx.trackingLatestPoint.deleteMany({ where: { senderDeviceId: deviceId } });
      await endViewerSessions(tx, { userId, deviceId });
      await tx.session.deleteMany({
        where: {
          userId,
          kind: SessionKind.PHONE,
          OR: [
            { deviceId },
            current ? { id: currentSessionId } : { deviceId: null, id: { not: currentSessionId } },
          ],
        },
      });
      return toAlertDevice(device);
    }),
  );

const alreadySetUpError = () =>
  new TRPCError({
    code: "CONFLICT",
    message: "This phone has already been set up. Remove it from your devices if it isn't yours.",
    cause: new ReasonError("ALREADY_SET_UP"),
  });
