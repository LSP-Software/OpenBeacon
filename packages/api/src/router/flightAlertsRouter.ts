import { sendFlightAlertsSchema } from "@openbeacon/schemas";
import { errorCode, tryCatch } from "@openbeacon/shared";
import type { TRPCRouterRecord } from "@trpc/server";
import { FLIGHT_ALERTS_PER_DEVICE_GROUP_HOUR, sendFlightAlerts } from "../lib/flightAlerts.ts";
import { protectedProcedure, requireThisDevice } from "../procedures/auth/runtime.ts";

export const flightAlertsRouter = {
  send: protectedProcedure
    .use(requireThisDevice)
    .meta({ rateLimit: { limit: 60, windowMs: 3_600_000 } })
    .input(sendFlightAlertsSchema)
    .mutation(async ({ ctx, input }) => {
      const allowance = (groupId: string) => ({
        namespace: "flightAlerts.allowance",
        identifier: { type: "deviceGroup" as const, deviceId: ctx.deviceId, groupId },
        limit: FLIGHT_ALERTS_PER_DEVICE_GROUP_HOUR,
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
                `[rate-limit] could not give back flight alert allowance${code ? ` (${code})` : ""}`,
              );
            }
          }),
        );
      const sent = await tryCatch(
        sendFlightAlerts({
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
      ctx.push?.flightAlerts(rowIds);
      return result;
    }),
} satisfies TRPCRouterRecord;
