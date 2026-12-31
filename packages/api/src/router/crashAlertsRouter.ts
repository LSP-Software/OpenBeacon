import { groupCrashAlertsSchema, sendCrashAlertsSchema } from "@openbeacon/schemas";
import { errorCode, tryCatch } from "@openbeacon/shared";
import type { TRPCRouterRecord } from "@trpc/server";
import {
  CRASH_ALERTS_PER_DEVICE_GROUP_HOUR,
  readGroupCrashAlerts,
  sendCrashAlerts,
} from "../lib/crashAlerts.ts";
import { groupMemberProcedure } from "../procedures/auth/group.ts";
import { protectedProcedure, requireThisDevice } from "../procedures/auth/runtime.ts";

export const crashAlertsRouter = {
  send: protectedProcedure
    .use(requireThisDevice)
    .meta({ rateLimit: { limit: 60, windowMs: 3_600_000 } })
    .input(sendCrashAlertsSchema)
    .mutation(async ({ ctx, input }) => {
      const allowance = (groupId: string) => ({
        namespace: "crashAlerts.allowance",
        identifier: { type: "deviceGroup" as const, deviceId: ctx.deviceId, groupId },
        limit: CRASH_ALERTS_PER_DEVICE_GROUP_HOUR,
        windowMs: 3_600_000,
        cost: 1,
      });
      const allowedGroupIds = new Set<string>();
      const charged = new Set<string>();
      await Promise.all(
        input.copies.map(async ({ groupId }) => {
          const taken = await ctx.cache.rateLimits.take(allowance(groupId), {
            whenUnavailable: "allow",
          });
          if (taken.granted === 0) return;
          allowedGroupIds.add(groupId);
          if (!taken.unavailable) charged.add(groupId);
        }),
      );
      const refund = (groupIds: string[]) =>
        Promise.all(
          groupIds.map(async (groupId) => {
            const refunded = await tryCatch(ctx.cache.rateLimits.refund(allowance(groupId)));
            if (refunded.error) {
              const code = errorCode(refunded.error);
              console.error(
                `[rate-limit] could not give back crash alert allowance${code ? ` (${code})` : ""}`,
              );
            }
          }),
        );
      const sent = await tryCatch(
        sendCrashAlerts({
          allowedGroupIds,
          copies: input.copies,
          db: ctx.db,
          deviceId: ctx.deviceId,
          userId: ctx.session.user.id,
        }),
      );
      if (sent.error) {
        await refund([...charged]);
        throw sent.error;
      }
      const { rowIds, ...result } = sent.data;
      const stored = new Set(result.accepted.map(({ groupId }) => groupId));
      await refund([...charged].filter((groupId) => !stored.has(groupId)));
      ctx.push?.crashAlerts(rowIds);
      return result;
    }),
  group: groupMemberProcedure
    .meta({ rateLimit: { limit: 120, windowMs: 60_000 } })
    .input(groupCrashAlertsSchema)
    .query(async ({ ctx, input }) =>
      readGroupCrashAlerts({
        db: ctx.db,
        groupId: input.groupId,
        joinedEpochNumber: ctx.groupMember.joinedEpochNumber,
        memberSince: ctx.groupMember.createdAt,
      }),
    ),
} satisfies TRPCRouterRecord;
