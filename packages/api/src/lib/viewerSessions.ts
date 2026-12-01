import { type Prisma, type PrismaClient, SessionKind } from "@openbeacon/database";
import { TRPCError } from "@trpc/server";
import { ReasonError } from "./reasonError.ts";

export const viewerProcedures: ReadonlySet<string> = new Set([
  "auth.deviceKeyContext",
  "crashAlerts.group",
  "groupEpoch.getEpochKeyWraps",
  "groupEpoch.getLatest",
  "groupEpoch.listEpochKeyWraps",
  "groupHistory.latest",
  "groupHistory.list",
  "groupMembership.colors",
  "groupMembership.list",
  "groupMembership.listMemberDevices",
  "groupMembership.members",
  "groupMembership.nicknames",
  "groupPlaces.list",
  "groupTracking.drives",
  "groupTracking.getLatest",
  "groupTracking.historyDays",
  "groupTracking.historyRange",
  "groupTracking.poll",
  "maps.getSignedPmtilesUrl",
  "placeTransitions.recent",
]);

export const viewerReadOnlyError = () =>
  new TRPCError({ code: "FORBIDDEN", message: "A web viewer can only read." });

export const viewerRelinkNeededError = () =>
  new TRPCError({
    code: "UNAUTHORIZED",
    message: "Link this web viewer again.",
    cause: new ReasonError("VIEWER_RELINK_NEEDED"),
  });

export const viewerRequestDevice = async ({
  db,
  session,
  now = new Date(),
}: {
  db: Pick<PrismaClient, "session" | "userDevice">;
  session: {
    id: string;
    userId: string;
    deviceId?: string | null | undefined;
    lastUsedAt?: Date | null | undefined;
  };
  now?: Date;
}) => {
  if (!session.deviceId) return null;
  const device = await db.userDevice.findFirst({
    where: {
      id: session.deviceId,
      userId: session.userId,
      activatedAt: { not: null },
      revokedAt: null,
    },
    select: { id: true },
  });
  if (!device) return null;
  const lastUsedBefore = new Date(now.getTime() - 60 * 60_000);
  if (!session.lastUsedAt || session.lastUsedAt <= lastUsedBefore) {
    await db.session.updateMany({
      where: {
        id: session.id,
        OR: [{ lastUsedAt: null }, { lastUsedAt: { lte: lastUsedBefore } }],
      },
      data: { lastUsedAt: now },
    });
  }
  return device.id;
};

export const endViewerSessions = (
  tx: Pick<Prisma.TransactionClient, "session">,
  where: { userId: string; deviceId?: string },
) =>
  tx.session.updateMany({
    where: { ...where, kind: SessionKind.VIEWER },
    data: { deviceId: null, ipAddress: null, userAgent: null },
  });
