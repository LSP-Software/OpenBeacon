import { Prisma, type PrismaClient, readDatabaseTime } from "@openbeacon/database";
import { decodeBase64, encodeBase64, XCHACHA20_NONCE_LENGTH } from "@openbeacon/encryption";
import type { flightAlertCopySchema } from "@openbeacon/schemas";
import { effectiveNotificationSetting } from "@openbeacon/schemas";
import { resolveLocationSharing } from "@openbeacon/shared";
import type z from "zod";
import { readAlertCatchUp } from "./alertCatchUp.ts";
import { assertActiveDevices } from "./groupWriteChecks.ts";

export const FLIGHT_ALERTS_PER_DEVICE_GROUP_HOUR = 12;
export const FLIGHT_ALERT_LOOKBACK_MS = 60 * 60_000;
export const FLIGHT_ALERT_RETENTION_MS = 24 * 60 * 60_000;

const sharingSelect = {
  sharingPaused: true,
  sharingPausedUntil: true,
  sharingChangedAt: true,
  sharingRevision: true,
} as const;

export const deleteExpiredFlightAlerts = async ({
  db,
  now,
}: {
  db: Pick<Prisma.TransactionClient, "$executeRaw">;
  now: Date;
}) => {
  const expired = await db.$executeRaw(Prisma.sql`
    DELETE FROM "FlightAlert"
    WHERE "receivedAt" < (${new Date(now.getTime() - FLIGHT_ALERT_RETENTION_MS).toISOString()}::timestamptz AT TIME ZONE 'UTC')
  `);
  const departed = await db.$executeRaw(Prisma.sql`
    DELETE FROM "FlightAlert" AS "alert"
    WHERE NOT EXISTS (
      SELECT 1 FROM "GroupMember" AS "member"
      WHERE "member"."groupId" = "alert"."groupId" AND "member"."userId" = "alert"."senderUserId"
    )
  `);
  return expired + departed;
};

export const sendFlightAlerts = async ({
  allowedGroupIds,
  copies,
  db,
  deviceId,
  userId,
}: {
  allowedGroupIds: ReadonlySet<string>;
  copies: z.infer<typeof flightAlertCopySchema>[];
  db: PrismaClient;
  deviceId: string;
  userId: string;
}) =>
  db.$transaction(async (tx) => {
    await assertActiveDevices(tx, { deviceIds: [deviceId], userId });
    const receivedAt = await readDatabaseTime(tx);
    const device = await tx.userDevice.findUniqueOrThrow({
      where: { id: deviceId },
      select: { ...sharingSelect, user: { select: sharingSelect } },
    });
    const groupIds = [...new Set(copies.map(({ groupId }) => groupId))].sort();
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "User" WHERE id = ${userId} FOR SHARE`);
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM "Group" WHERE id IN (${Prisma.join(groupIds)}) ORDER BY id FOR SHARE`,
    );
    const memberships = await tx.$queryRaw<Array<{ groupId: string; joinedEpochNumber: number }>>(
      Prisma.sql`
        SELECT "groupId", "joinedEpochNumber" FROM "GroupMember"
        WHERE "userId" = ${userId} AND "groupId" IN (${Prisma.join(groupIds)})
        ORDER BY "groupId"
        FOR SHARE
      `,
    );
    const [epochs, existing] = await Promise.all([
      tx.groupEpoch.findMany({
        where: { id: { in: copies.map(({ epochId }) => epochId) } },
        select: { id: true, groupId: true, epochNumber: true },
      }),
      tx.flightAlert.findMany({
        where: { OR: copies.map(({ groupId, messageId }) => ({ groupId, messageId })) },
        select: { groupId: true, messageId: true },
      }),
    ]);
    const paused = resolveLocationSharing(device.user, device, receivedAt.getTime()).paused;
    const key = ({ groupId, messageId }: { groupId: string; messageId: string }) =>
      `${groupId}|${messageId}`;
    const stored = new Set(existing.map(key));
    const result = {
      accepted: [] as { groupId: string; messageId: string }[],
      duplicates: [] as { groupId: string; messageId: string }[],
      discarded: [] as { groupId: string; messageId: string }[],
      expired: [] as { groupId: string; messageId: string }[],
      receivedAt,
    };
    const toInsert: Prisma.FlightAlertCreateManyInput[] = [];
    for (const copy of copies) {
      const id = { groupId: copy.groupId, messageId: copy.messageId };
      const member = memberships.find(({ groupId }) => groupId === copy.groupId);
      const epoch = epochs.find(({ id }) => id === copy.epochId);
      if (stored.has(key(copy))) {
        result.duplicates.push(id);
      } else if (paused || !member) {
        result.discarded.push(id);
      } else if (
        !epoch ||
        epoch.groupId !== copy.groupId ||
        epoch.epochNumber < member.joinedEpochNumber
      ) {
        result.expired.push(id);
      } else if (!allowedGroupIds.has(copy.groupId)) {
        result.discarded.push(id);
        console.warn("[rate-limit] flight alert allowance reached", { userId, deviceId });
      } else {
        toInsert.push({
          ...id,
          epochId: copy.epochId,
          senderDeviceId: deviceId,
          senderUserId: userId,
          payload: new Uint8Array([...decodeBase64(copy.nonce), ...decodeBase64(copy.ciphertext)]),
          receivedAt,
        });
      }
    }
    const inserted =
      toInsert.length > 0
        ? await tx.flightAlert.createManyAndReturn({
            data: toInsert,
            skipDuplicates: true,
            select: { id: true, groupId: true, messageId: true },
          })
        : [];
    const insertedKeys = new Set(inserted.map(key));
    for (const copy of toInsert) {
      const id = { groupId: copy.groupId, messageId: copy.messageId };
      (insertedKeys.has(key(id)) ? result.accepted : result.duplicates).push(id);
    }
    return { ...result, rowIds: inserted.map(({ id }) => id) };
  });

export const readFlightAlertsSince = async ({
  cursor,
  db,
  userId,
}: {
  cursor: string | null;
  db: PrismaClient;
  userId: string;
}) => {
  const { rows, cursor: next } = await readAlertCatchUp({
    cursor,
    db,
    lookbackMs: FLIGHT_ALERT_LOOKBACK_MS,
    read: async ({ since, limit }) => {
      const setting = await db.notificationSetting.findUnique({
        where: { userId_type: { userId, type: "FLIGHTS" } },
        select: { email: true, phone: true },
      });
      if (!effectiveNotificationSetting("FLIGHTS", setting ?? undefined).phone) return [];
      return db.$queryRaw<
        Array<{
          id: string;
          groupId: string;
          messageId: string;
          epochId: string;
          senderUserId: string;
          senderDeviceId: string;
          payload: Uint8Array;
          receivedAt: Date;
        }>
      >(Prisma.sql`
        SELECT "alert"."id", "alert"."groupId", "alert"."messageId", "alert"."epochId",
          "alert"."senderUserId", "alert"."senderDeviceId", "alert"."payload", "alert"."receivedAt"
        FROM "FlightAlert" AS "alert"
        JOIN "GroupMember" AS "viewer"
          ON "viewer"."groupId" = "alert"."groupId" AND "viewer"."userId" = ${userId}
        JOIN "GroupEpoch" AS "epoch" ON "epoch"."id" = "alert"."epochId"
        JOIN "GroupMember" AS "member"
          ON "member"."groupId" = "alert"."groupId" AND "member"."userId" = "alert"."senderUserId"
        JOIN "UserDevice" AS "device"
          ON "device"."id" = "alert"."senderDeviceId" AND "device"."userId" = "alert"."senderUserId"
        WHERE "alert"."senderUserId" <> ${userId}
          AND "alert"."receivedAt" >= ${since}
          AND "alert"."receivedAt" >= "viewer"."createdAt"
          AND "epoch"."epochNumber" >= "viewer"."joinedEpochNumber"
          AND "device"."revokedAt" IS NULL AND "device"."activatedAt" IS NOT NULL
        ORDER BY "alert"."receivedAt", "alert"."id"
        LIMIT ${limit}
      `);
    },
  });
  return {
    alerts: rows.map(({ payload, ...row }) => ({
      ...row,
      nonce: encodeBase64(payload.subarray(0, XCHACHA20_NONCE_LENGTH)),
      ciphertext: encodeBase64(payload.subarray(XCHACHA20_NONCE_LENGTH)),
    })),
    cursor: next,
  };
};
