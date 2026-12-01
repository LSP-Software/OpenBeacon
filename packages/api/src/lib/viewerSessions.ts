import { Prisma, type PrismaClient, SessionKind } from "@openbeacon/database";
import { tryCatch } from "@openbeacon/shared";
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
  db: Pick<PrismaClient, "$executeRaw" | "userDevice">;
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
    const used = await tryCatch(
      db.$executeRaw(
        Prisma.sql`UPDATE "Session" SET "lastUsedAt" = (clock_timestamp() AT TIME ZONE 'UTC')
          WHERE id = ${session.id}
            AND ("lastUsedAt" IS NULL
              OR "lastUsedAt" <= (clock_timestamp() AT TIME ZONE 'UTC') - INTERVAL '1 hour')`,
      ),
    );
    if (used.error) console.error("[viewer-sessions] failed to record when a web viewer was used");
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
