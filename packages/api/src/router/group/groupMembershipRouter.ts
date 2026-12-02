import { GroupEventType, GroupRole, Prisma } from "@openbeacon/database";
import {
  devicePlatformSchema,
  removeGroupMemberSchema,
  sealedPersonalDataSchema,
} from "@openbeacon/schemas";
import { TRPCError, type TRPCRouterRecord } from "@trpc/server";
import z from "zod";
import { errorCode, tryCatch } from "@openbeacon/shared";
import { recordGroupEvent } from "../../lib/groupHistory.ts";
import { deleteGroup, deleteGroupImages } from "../../lib/deleteGroup.ts";
import { imageKeySelect, toStoredImageKey } from "../../lib/imageKeys.ts";
import { deleteTrackingStreams } from "../../lib/trackingCleanup.ts";
import { getGroupRemovalContext, persistGroupEpoch } from "../../lib/groupEpochs.ts";
import { groupMemberProcedure } from "../../procedures/auth/group.ts";
import { protectedProcedure } from "../../procedures/auth/runtime.ts";
import type { GroupListItem } from "../../types/GroupListItem.ts";
import { removeGroupMemberWithOwnerGuard } from "./assertGroupMemberCanBeRemoved.ts";

export const groupMembershipRouter = {
  list: protectedProcedure.query(async ({ ctx }) => {
    const groups = await ctx.db.group.findMany({
      where: {
        groupMembers: {
          some: {
            userId: ctx.session.user.id,
          },
        },
      },
      select: {
        id: true,
        name: true,
        image: true,
        ...imageKeySelect,
        groupEpochs: { orderBy: { epochNumber: "desc" }, take: 1, select: { id: true } },
        groupMembers: {
          select: {
            id: true,
            role: true,
            ...imageKeySelect,
            user: {
              select: {
                id: true,
                name: true,
                image: true,
              },
            },
          },
        },
      },
    });

    return groups.map(
      (group) =>
        ({
          id: group.id,
          name: group.name,
          image: group.image,
          imageKey: toStoredImageKey(group),
          latestEpochId: group.groupEpochs[0]?.id ?? null,
          members: group.groupMembers.map((member) => ({
            id: member.id,
            userId: member.user.id,
            name: member.user.name,
            image: member.user.image,
            imageKey: toStoredImageKey(member),
            role: member.role,
          })),
        }) satisfies GroupListItem,
    );
  }),
  get: groupMemberProcedure.query(async ({ ctx, input }) => {
    const group = await ctx.db.group.findUnique({ where: { id: input.groupId } });
    if (!group) throw new TRPCError({ code: "NOT_FOUND" });
    return { ...group, groupMembers: [ctx.groupMember] };
  }),
  removalContext: groupMemberProcedure
    .input(z.object({ groupId: z.string().min(1), memberId: z.string().min(1).max(128) }))
    .query(async ({ ctx, input }) => {
      if (
        ctx.groupMember.id !== input.memberId &&
        ctx.groupMember.role !== GroupRole.OWNER &&
        ctx.groupMember.role !== GroupRole.ADMIN
      ) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "You cannot remove this member.",
        });
      }
      return getGroupRemovalContext({
        db: ctx.db,
        groupId: input.groupId,
        memberId: input.memberId,
      });
    }),
  members: groupMemberProcedure
    .input(z.object({ groupId: z.string() }))
    .query(async ({ ctx, input }) => {
      return ctx.db.groupMember.findMany({
        where: { groupId: input.groupId },
        select: {
          id: true,
          user: {
            select: {
              id: true,
              name: true,
              image: true,
            },
          },
          role: true,
        },
      });
    }),
  listMemberDevices: groupMemberProcedure.query(async ({ ctx, input }) => {
    const devices = await ctx.db.userDevice.findMany({
      where: {
        revokedAt: null,
        activatedAt: { not: null },
        user: { groupMembers: { some: { groupId: input.groupId } } },
      },
      orderBy: { createdAt: "asc" },
      select: { id: true, userId: true, name: true, icon: true, platform: true },
    });
    return devices.map((device) => ({
      deviceId: device.id,
      userId: device.userId,
      name: device.name,
      icon: device.icon,
      platform: devicePlatformSchema.safeParse(device.platform).data ?? null,
    }));
  }),
  nicknames: groupMemberProcedure.query(async ({ ctx }) =>
    ctx.db.personalGroupNickname.findMany({
      where: { ownerId: ctx.groupMember.id },
      select: { targetId: true, ciphertext: true },
    }),
  ),
  updateNickname: groupMemberProcedure
    .input(
      z.object({
        groupId: z.string().min(1),
        memberId: z.string().min(1).max(128),
        ciphertext: sealedPersonalDataSchema.nullable(),
        expectedCiphertext: sealedPersonalDataSchema.nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const member = await ctx.db.groupMember.findFirst({
        where: { id: input.memberId, groupId: input.groupId },
        select: { id: true },
      });
      if (!member) throw new TRPCError({ code: "NOT_FOUND", message: "Group member not found" });
      const where = { ownerId: ctx.groupMember.id, targetId: member.id };
      if (input.expectedCiphertext === null) {
        if (input.ciphertext === null) {
          const existing = await ctx.db.personalGroupNickname.findUnique({
            where: { ownerId_targetId: where },
            select: { ownerId: true },
          });
          if (existing)
            throw new TRPCError({
              code: "CONFLICT",
              message: "Nickname changed. Reload and try again.",
            });
          return;
        }
        const created = await ctx.db.personalGroupNickname.createMany({
          data: { ...where, ciphertext: input.ciphertext },
          skipDuplicates: true,
        });
        if (created.count === 0)
          throw new TRPCError({
            code: "CONFLICT",
            message: "Nickname changed. Reload and try again.",
          });
        return;
      }
      const result =
        input.ciphertext === null
          ? await ctx.db.personalGroupNickname.deleteMany({
              where: { ...where, ciphertext: input.expectedCiphertext },
            })
          : await ctx.db.personalGroupNickname.updateMany({
              where: { ...where, ciphertext: input.expectedCiphertext },
              data: { ciphertext: input.ciphertext },
            });
      if (result.count === 0)
        throw new TRPCError({
          code: "CONFLICT",
          message: "Nickname changed. Reload and try again.",
        });
    }),
  colors: protectedProcedure.query(async ({ ctx }) => {
    const colors = await ctx.db.personalGroupColor.findMany({
      where: { owner: { userId: ctx.session.user.id } },
      select: { ciphertext: true, owner: { select: { groupId: true } } },
    });
    return colors.map((color) => ({ groupId: color.owner.groupId, ciphertext: color.ciphertext }));
  }),
  updateColor: groupMemberProcedure
    .input(
      z.object({
        groupId: z.string().min(1),
        ciphertext: sealedPersonalDataSchema,
        expectedCiphertext: sealedPersonalDataSchema.nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const result =
        input.expectedCiphertext === null
          ? await ctx.db.personalGroupColor.createMany({
              data: { ownerId: ctx.groupMember.id, ciphertext: input.ciphertext },
              skipDuplicates: true,
            })
          : await ctx.db.personalGroupColor.updateMany({
              where: { ownerId: ctx.groupMember.id, ciphertext: input.expectedCiphertext },
              data: { ciphertext: input.ciphertext },
            });
      if (result.count === 0)
        throw new TRPCError({
          code: "CONFLICT",
          message: "Group colour changed. Reload and try again.",
        });
    }),
  remove: groupMemberProcedure
    .meta({
      rateLimit: {
        limit: 80,
        windowMs: 60_000,
      },
    })
    .input(removeGroupMemberSchema)
    .mutation(async ({ ctx, input }) => {
      const removed = await ctx.db.$transaction(
        async (tx) => {
          const eventIds: string[] = [];
          const groupImageKeys: string[] = [];
          await tx.$queryRaw(
            Prisma.sql`SELECT id FROM "Group" WHERE id = ${input.groupId} FOR UPDATE`,
          );
          const actors = await tx.$queryRaw<Array<{ id: string; role: GroupRole }>>(Prisma.sql`
          SELECT id, role FROM "GroupMember"
          WHERE "groupId" = ${input.groupId} AND "userId" = ${ctx.session.user.id}
          FOR UPDATE
        `);
          const actor = actors[0];
          if (
            !actor ||
            (actor.id !== input.memberId &&
              actor.role !== GroupRole.OWNER &&
              actor.role !== GroupRole.ADMIN)
          ) {
            throw new TRPCError({
              code: "FORBIDDEN",
              message: "You cannot remove this member.",
            });
          }
          const member = await tx.groupMember.findFirst({
            where: { groupId: input.groupId, id: input.memberId },
            select: { userId: true, role: true },
          });
          if (!member) {
            throw new TRPCError({
              code: "NOT_FOUND",
              message: "Group member not found",
            });
          }
          if (actor.id !== input.memberId && !input.nextEpoch) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "Removing a member needs new group keys.",
            });
          }
          if (
            actor.id !== input.memberId &&
            actor.role !== GroupRole.OWNER &&
            member.role !== GroupRole.MEMBER
          ) {
            throw new TRPCError({
              code: "FORBIDDEN",
              message: "Only owners can remove owners or admins.",
            });
          }

          if (input.successorMemberId) {
            if (
              actor.id !== input.memberId ||
              actor.role !== GroupRole.OWNER ||
              input.successorMemberId === input.memberId
            ) {
              throw new TRPCError({
                code: "FORBIDDEN",
                message: "Only a departing owner can select a successor.",
              });
            }
            const successor = await tx.groupMember.findFirst({
              where: { id: input.successorMemberId, groupId: input.groupId },
              include: { user: { select: { pendingDeletion: true } } },
            });
            if (!successor)
              throw new TRPCError({
                code: "NOT_FOUND",
                message: "Successor not found.",
              });
            if (successor.user.pendingDeletion && successor.role !== GroupRole.OWNER) {
              throw new TRPCError({
                code: "CONFLICT",
                message: "Cannot change the role of an account pending deletion.",
              });
            }
            if (successor.role !== GroupRole.OWNER) {
              await tx.groupMember.update({
                where: { id: successor.id },
                data: { role: GroupRole.OWNER },
              });
              const roleEvent = await recordGroupEvent(tx, {
                data: {
                  groupId: input.groupId,
                  type: GroupEventType.ROLE_CHANGED,
                  actorUserId: ctx.session.user.id,
                  subjectUserId: successor.userId,
                  role: GroupRole.OWNER,
                },
              });
              eventIds.push(roleEvent.id);
            }
          }

          const isLeaving = actor.id === input.memberId;
          if (!isLeaving && input.nextEpoch) {
            await persistGroupEpoch({
              db: tx,
              deviceId: ctx.deviceId,
              epoch: input.nextEpoch,
              excludedUserId: member.userId,
              groupId: input.groupId,
              userId: ctx.session.user.id,
            });
          }

          await removeGroupMemberWithOwnerGuard({
            db: tx,
            groupId: input.groupId,
            memberId: input.memberId,
          });
          const departure = await recordGroupEvent(tx, {
            data: isLeaving
              ? {
                  groupId: input.groupId,
                  type: GroupEventType.MEMBER_LEFT,
                  subjectUserId: member.userId,
                }
              : {
                  groupId: input.groupId,
                  type: GroupEventType.MEMBER_REMOVED,
                  actorUserId: ctx.session.user.id,
                  subjectUserId: member.userId,
                },
          });
          eventIds.push(departure.id);

          await tx.groupEpochRecipientKey.deleteMany({
            where: {
              groupEpoch: { groupId: input.groupId },
              recipientDevice: { userId: member.userId },
            },
          });
          await tx.driveCopy.deleteMany({
            where: { groupId: input.groupId, senderUserId: member.userId },
          });
          await tx.crashAlert.deleteMany({
            where: { groupId: input.groupId, senderUserId: member.userId },
          });
          await tx.flightAlert.deleteMany({
            where: { groupId: input.groupId, senderUserId: member.userId },
          });
          await tx.groupEpochHistoryWrap.deleteMany({
            where: {
              groupEpoch: { groupId: input.groupId },
              historyKey: { userId: member.userId },
            },
          });

          if (isLeaving) {
            if ((await tx.groupMember.count({ where: { groupId: input.groupId } })) === 0) {
              groupImageKeys.push(
                ...(await deleteGroup({ db: tx, groupId: input.groupId })).imageKeys,
              );
            } else {
              await tx.group.update({
                where: { id: input.groupId },
                data: { epochRotationRequired: true },
              });
            }
          }

          const [lastStream] = await tx.$queryRaw<Array<{ id: string | null }>>(Prisma.sql`
            SELECT max(id)::text AS id FROM "TrackingStream"
            WHERE "groupId" = ${input.groupId} AND "senderUserId" = ${member.userId}
          `);
          return {
            userId: member.userId,
            lastStreamId: lastStream?.id ?? null,
            eventIds,
            groupImageKeys,
          };
        },
        { timeout: 15_000 },
      );
      ctx.push?.groupEvents(removed.eventIds);
      await deleteGroupImages(removed.groupImageKeys);
      const cleanup = await tryCatch(
        removed.lastStreamId === null
          ? Promise.resolve(0)
          : deleteTrackingStreams({
              db: ctx.db,
              streams: Prisma.sql`"stream"."groupId" = ${input.groupId} AND "stream"."senderUserId" = ${removed.userId} AND "stream"."id" <= ${removed.lastStreamId}::bigint`,
            }),
      );
      if (cleanup.error) {
        const code = errorCode(cleanup.error);
        console.error(`Removed member's location clean-up failed${code ? ` (${code})` : ""}`);
      }
      return {
        message: "Group member removed.",
      };
    }),
  updateRole: groupMemberProcedure
    .input(
      z.object({
        groupId: z.string().min(1),
        memberId: z.string().min(1).max(128),
        role: z.enum(GroupRole),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const updated = await ctx.db.$transaction(async (tx) => {
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM "Group" WHERE id = ${input.groupId} FOR UPDATE`,
        );
        const actor = await tx.groupMember.findUnique({
          where: {
            userId_groupId: {
              userId: ctx.session.user.id,
              groupId: input.groupId,
            },
          },
        });
        if (actor?.role !== GroupRole.OWNER) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Only owners can change roles.",
          });
        }
        const member = await tx.groupMember.findFirst({
          where: { id: input.memberId, groupId: input.groupId },
          include: { user: { select: { pendingDeletion: true } } },
        });
        if (!member) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Group member not found",
          });
        }
        if (member.user.pendingDeletion && member.role !== input.role) {
          throw new TRPCError({
            code: "CONFLICT",
            message: "Cannot change the role of an account pending deletion.",
          });
        }
        if (member.role === GroupRole.OWNER && input.role !== GroupRole.OWNER) {
          const owners = await tx.groupMember.count({
            where: {
              groupId: input.groupId,
              role: GroupRole.OWNER,
              id: { not: member.id },
              user: { pendingDeletion: false },
            },
          });
          if (owners === 0) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "The group must have at least one owner.",
            });
          }
        }
        if (input.role !== GroupRole.OWNER) {
          await tx.groupMemberInvite.deleteMany({
            where: {
              groupId: input.groupId,
              inviterId: member.userId,
              ...(input.role === GroupRole.ADMIN ? { role: GroupRole.ADMIN } : {}),
            },
          });
        }
        if (input.role === GroupRole.MEMBER) {
          await tx.groupSharedInvite.deleteMany({
            where: { groupId: input.groupId, creatorId: member.userId, usedAt: null },
          });
        }
        const roleEvent =
          member.role === input.role
            ? null
            : await recordGroupEvent(tx, {
                data: {
                  groupId: input.groupId,
                  type: GroupEventType.ROLE_CHANGED,
                  actorUserId: ctx.session.user.id,
                  subjectUserId: member.userId,
                  role: input.role,
                },
              });
        return {
          member: await tx.groupMember.update({
            where: { id: member.id },
            data: { role: input.role },
          }),
          eventIds: roleEvent ? [roleEvent.id] : [],
        };
      });
      ctx.push?.groupEvents(updated.eventIds);
      return updated.member;
    }),
} satisfies TRPCRouterRecord;
