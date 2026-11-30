import { Prisma, readDatabaseTime } from "@openbeacon/database";
import { uploadViewerLinkSchema } from "@openbeacon/schemas";
import { tryCatch } from "@openbeacon/shared";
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
});
