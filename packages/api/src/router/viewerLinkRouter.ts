import { Prisma, readDatabaseTime, SessionKind } from "@openbeacon/database";
import { signOutViewerSchema, uploadViewerLinkSchema } from "@openbeacon/schemas";
import { describeBrowser, tryCatch } from "@openbeacon/shared";
import { TRPCError } from "@trpc/server";
import { protectedProcedure } from "../procedures/auth/runtime.ts";
import { createTRPCRouter } from "../trpcRuntime.ts";

export const viewerLinkRouter = createTRPCRouter({
  upload: protectedProcedure
    .meta({ rateLimit: { limit: 10, windowMs: 60_000 } })
    .input(uploadViewerLinkSchema)
    .mutation(async ({ ctx, input }) => {
      const now = await readDatabaseTime(ctx.db);
      const created = await tryCatch(
        ctx.db.viewerLink.create({
          data: {
            ciphertext: input.ciphertext,
            collectTokenHash: input.collectTokenHash,
            deviceId: ctx.deviceId,
            enc: input.enc,
            expiresAt: new Date(now.getTime() + 5 * 60_000),
            id: input.linkId,
          },
          select: { expiresAt: true },
        }),
      );
      if (!created.error) return created.data;
      if (
        created.error instanceof Prisma.PrismaClientKnownRequestError &&
        created.error.code === "P2002"
      ) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "This code has already been used. Scan the new code in the web viewer.",
        });
      }
      throw created.error;
    }),
  list: protectedProcedure.query(async ({ ctx }) => {
    const now = await readDatabaseTime(ctx.db);
    const sessions = await ctx.db.session.findMany({
      where: {
        userId: ctx.session.user.id,
        kind: SessionKind.VIEWER,
        expiresAt: { gt: now },
        device: { activatedAt: { not: null }, revokedAt: null },
      },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        createdAt: true,
        lastUsedAt: true,
        userAgent: true,
        device: { select: { id: true, name: true } },
      },
    });
    return sessions.flatMap(({ device, ...session }) =>
      device
        ? [
            {
              id: session.id,
              browser: describeBrowser(session.userAgent),
              linkedAt: session.createdAt,
              lastUsedAt: session.lastUsedAt ?? session.createdAt,
              linkedBy: { name: device.name, isCurrent: device.id === ctx.deviceId },
            },
          ]
        : [],
    );
  }),
  signOut: protectedProcedure
    .meta({ rateLimit: { limit: 30, windowMs: 60_000 } })
    .input(signOutViewerSchema)
    .mutation(async ({ ctx, input }) => {
      await ctx.db.session.deleteMany({
        where: { id: input.sessionId, userId: ctx.session.user.id, kind: SessionKind.VIEWER },
      });
    }),
});
