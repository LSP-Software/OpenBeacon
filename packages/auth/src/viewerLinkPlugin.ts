import { createHash } from "node:crypto";
import { Prisma, prisma as db, SessionKind } from "@openbeacon/database";
import { collectViewerLinkSchema, devicePlatformSchema } from "@openbeacon/schemas";
import { describeBrowser } from "@openbeacon/shared";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import type { SecurityAlerts } from "./securityAlerts.ts";

export const viewerSessionLifetimeMs = 30 * 24 * 60 * 60_000;
export const sharedComputerViewerSessionLifetimeMs = 12 * 60 * 60_000;
export const viewerLinkCollectPath = "/viewer-link/collect";

export const viewerLinkPlugin = (securityAlerts: SecurityAlerts | null) =>
  ({
    id: "viewer-link",
    endpoints: {
      collectViewerLink: createAuthEndpoint(
        viewerLinkCollectPath,
        { method: "POST", body: collectViewerLinkSchema },
        async (ctx) => {
          const collectTokenHash = createHash("sha256")
            .update(Buffer.from(ctx.body.collectToken, "base64url"))
            .digest("base64url");
          const [link] = await db.$queryRaw<
            Array<{ ciphertext: string; deviceId: string; enc: string }>
          >(
            Prisma.sql`UPDATE "ViewerLink" AS link
              SET "ciphertext" = NULL,
                "enc" = NULL,
                "collectedAt" = (clock_timestamp() AT TIME ZONE 'UTC')
              FROM (
                SELECT id, "ciphertext", "enc" FROM "ViewerLink"
                WHERE id = ${ctx.body.linkId}
                  AND "collectTokenHash" = ${collectTokenHash}
                  AND "collectedAt" IS NULL
                  AND "expiresAt" > (clock_timestamp() AT TIME ZONE 'UTC')
                FOR UPDATE
              ) AS waiting
              WHERE link.id = waiting.id AND link."collectedAt" IS NULL
              RETURNING waiting."ciphertext", link."deviceId", waiting."enc"`,
          );
          const device =
            link &&
            (await db.userDevice.findFirst({
              where: { id: link.deviceId, activatedAt: { not: null }, revokedAt: null },
              select: {
                id: true,
                model: true,
                name: true,
                platform: true,
                publicKey: true,
                userId: true,
                user: {
                  select: {
                    pendingDeletion: true,
                    historyKeys: {
                      orderBy: { version: "asc" },
                      select: { publicKey: true, version: true },
                    },
                  },
                },
              },
            }));
          if (!link || !device || device.user.pendingDeletion) {
            return ctx.json({ linked: false as const });
          }
          const user = await ctx.context.internalAdapter.findUserById(device.userId);
          if (!user) throw new APIError("UNAUTHORIZED");
          const previousToken = await ctx.getSignedCookie(
            ctx.context.authCookies.sessionToken.name,
            ctx.context.secret,
          );
          if (previousToken) {
            await db.session.deleteMany({
              where: { token: previousToken, kind: SessionKind.VIEWER },
            });
          }
          const session = await ctx.context.internalAdapter.createSession(
            device.userId,
            false,
            { kind: SessionKind.VIEWER, deviceId: device.id },
            true,
          );
          const sharedComputer = ctx.body.sharedComputer === true;
          await setSessionCookie(
            ctx,
            { session, user },
            sharedComputer,
            sharedComputer ? {} : { maxAge: viewerSessionLifetimeMs / 1000 },
          );
          securityAlerts?.send(
            device.userId,
            {
              type: "viewer-linked",
              browser: describeBrowser(session.userAgent),
              linkedBy: {
                model: device.model,
                name: device.name,
                platform: devicePlatformSchema.safeParse(device.platform).data ?? null,
              },
            },
            device.id,
          );
          const historyKeys = device.user.historyKeys;
          return ctx.json({
            linked: true as const,
            ciphertext: link.ciphertext,
            currentHistoryKeyVersion: historyKeys.at(-1)?.version ?? null,
            deviceId: device.id,
            deviceName: device.name,
            devicePublicKey: device.publicKey,
            enc: link.enc,
            expiresAt: session.expiresAt,
            historyKeys,
            userId: device.userId,
          });
        },
      ),
    },
  }) satisfies BetterAuthPlugin;
