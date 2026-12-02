import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { FcmSendResult, WakeKind } from "@openbeacon/auth/fcm.ts";
import { createPushSender } from "@openbeacon/auth/push.ts";
import { createIntegrationTestCache } from "@openbeacon/cache/integration";
import { prisma } from "@openbeacon/database";
import {
  createDeviceKeyPair,
  type FlightAlertMessage,
  generateGroupEpochKey,
  openFlightAlert,
  sealFlightAlert,
} from "@openbeacon/encryption";
import { withDeviceActive } from "../lib/deviceContext.testUtil.ts";
import { encodeAlertsCursor } from "../lib/placeTransitions.ts";
import { createTRPCRouter } from "../trpcRuntime.ts";
import { flightAlertsRouter } from "./flightAlertsRouter.ts";
import { groupMembershipRouter } from "./group/groupMembershipRouter.ts";
import { groupTrackingRouter } from "./group/groupTrackingRouter.ts";
import { notificationSettingsRouter } from "./notificationSettingsRouter.ts";

const prefix = `flight-${crypto.randomUUID()}`;
const flyerId = `${prefix}-flyer`;
const viewerId = `${prefix}-viewer`;
const quietId = `${prefix}-quiet`;
const lateId = `${prefix}-late`;
const outsiderId = `${prefix}-outsider`;
const users = [flyerId, viewerId, quietId, lateId, outsiderId];
const devices = {
  flyerPhone: { id: `${flyerId}-phone`, userId: flyerId },
  flyerTablet: { id: `${flyerId}-tablet`, userId: flyerId },
  viewerPhone: { id: `${viewerId}-phone`, userId: viewerId },
  quietPhone: { id: `${quietId}-phone`, userId: quietId },
  latePhone: { id: `${lateId}-phone`, userId: lateId },
  outsiderPhone: { id: `${outsiderId}-phone`, userId: outsiderId },
};
const familyId = `${prefix}-family`;
const workId = `${prefix}-work`;
const groupIds = [familyId, workId];
const epochKeys = new Map(
  groupIds.flatMap((groupId) =>
    [1, 2].map((epoch) => [`${groupId}-epoch-${epoch}`, generateGroupEpochKey()]),
  ),
);
const cache = createIntegrationTestCache(() => 0);
const router = createTRPCRouter({
  flightAlerts: flightAlertsRouter,
  groupMembership: groupMembershipRouter,
  groupTracking: groupTrackingRouter,
  notificationSettings: notificationSettingsRouter,
});

let clock = Date.now();
const timers: { ms: number; run: () => void }[] = [];
const tasks: Promise<unknown>[] = [];
const woken: string[] = [];
const fcm = {
  send: async (token: string, kind: WakeKind = "sync"): Promise<FcmSendResult> => {
    woken.push(`${token.slice(0, -"-token".length)}:${kind}`);
    return { outcome: "sent" };
  },
};
const push = createPushSender({
  db: prisma,
  fcm,
  setTimer: (run, ms) => timers.push({ ms, run }),
  runInBackground: (task) => tasks.push(task),
  now: () => clock,
});
const settle = async () => {
  while (tasks.length) await Promise.all(tasks.splice(0));
};
const runTimers = async () => {
  const ran: number[] = [];
  await settle();
  while (timers.length > 0) {
    const due = timers.splice(0);
    clock += Math.max(...due.map(({ ms }) => ms));
    for (const timer of due) timer.run();
    ran.push(...due.map(({ ms }) => ms));
    await settle();
  }
  return ran;
};

const caller = (device: { id: string; userId: string }) =>
  router.createCaller(
    withDeviceActive({
      cache,
      db: prisma,
      deviceId: device.id,
      push,
      securityAlerts: null,
      session: { user: { id: device.userId }, session: { id: `${device.id}-session` } },
    }) as Parameters<typeof router.createCaller>[0],
  );

const randomId = () => Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex");

const landedMessage = (): FlightAlertMessage => ({
  type: "LANDED",
  messageId: randomId(),
  flightId: randomId(),
  departure: { time: Date.now() - 2 * 3_600_000, latitude: 51.47, longitude: -0.4543 },
  at: { time: Date.now() - 60_000, latitude: 55.95, longitude: -3.3725 },
});

const copy = (
  message: FlightAlertMessage,
  { groupId = familyId, epoch = 2, senderDeviceId = devices.flyerPhone.id } = {},
) => {
  const epochId = `${groupId}-epoch-${epoch}`;
  const epochKey = epochKeys.get(epochId);
  if (!epochKey) throw new Error("Missing test epoch key.");
  return {
    ...sealFlightAlert({ epochId, epochKey, groupId, message, senderDeviceId }),
    epochId,
    groupId,
  };
};

const allowance = (groupId: string, deviceId: string) => ({
  namespace: "flightAlerts.allowance",
  identifier: { type: "deviceGroup" as const, deviceId, groupId },
  limit: 12,
  windowMs: 3_600_000,
});

const send = (copies: ReturnType<typeof copy>[], device = devices.flyerPhone) =>
  caller(device).flightAlerts.send({ copies });

const catchUp = async (device: { id: string; userId: string }, cursor: string | null) => {
  const result = await caller(device).groupTracking.uploadBatch({
    groupId: familyId,
    points: [],
    flightAlertsCursor: cursor,
  });
  if (!result.flightAlerts) throw new Error("No flight alerts in the catch-up.");
  return result.flightAlerts;
};

const messageIds = (alerts: { messageId: string }[]) => alerts.map(({ messageId }) => messageId);

describe.skipIf(process.env["OPENBEACON_INTEGRATION"] !== "1")(
  "flight alerts with PostgreSQL",
  () => {
    beforeAll(async () => {
      await prisma.user.createMany({
        data: users.map((id) => ({ id, name: id, email: `${id}@example.test` })),
      });
      await prisma.userDevice.createMany({
        data: Object.values(devices).map((device) => ({
          ...device,
          publicKey: createDeviceKeyPair().publicKey,
          publicKeyAlgorithm: "X25519",
          name: device.id.endsWith("tablet") ? "Sam's Tablet" : "Sam's Phone",
          icon: "phone" as const,
          activatedAt: new Date(),
        })),
      });
      await prisma.pushToken.createMany({
        data: Object.values(devices).map(({ id }) => ({ deviceId: id, token: `${id}-token` })),
      });
      await prisma.session.createMany({
        data: Object.values(devices).map(({ id, userId }) => ({
          id: `${id}-session`,
          token: `${id}-session-token`,
          userId,
          deviceId: id,
          expiresAt: new Date(Date.now() + 86_400_000),
        })),
      });
      for (const groupId of groupIds) {
        await prisma.group.create({
          data: {
            id: groupId,
            name: groupId,
            groupMembers: {
              create: [
                ...[
                  { userId: flyerId, role: "OWNER" as const },
                  { userId: viewerId, role: "MEMBER" as const },
                  { userId: quietId, role: "MEMBER" as const },
                ].map((member) => ({
                  ...member,
                  joinedEpochNumber: 1,
                  createdAt: new Date(Date.now() - 2 * 86_400_000),
                })),
                ...(groupId === familyId
                  ? [
                      {
                        userId: lateId,
                        role: "MEMBER" as const,
                        joinedEpochNumber: 2,
                        createdAt: new Date(Date.now() + 3_600_000),
                      },
                    ]
                  : []),
              ],
            },
          },
        });
        await prisma.groupEpoch.createMany({
          data: [1, 2].map((epochNumber) => ({
            id: `${groupId}-epoch-${epochNumber}`,
            groupId,
            epochNumber,
            createdByDeviceId: devices.flyerPhone.id,
            senderPublicKey: createDeviceKeyPair().publicKey,
          })),
        });
      }
      await prisma.notificationSetting.create({
        data: { userId: quietId, type: "FLIGHTS", email: false, phone: false },
      });
    });

    beforeEach(async () => {
      await prisma.flightAlert.deleteMany({ where: { groupId: { in: groupIds } } });
      await prisma.user.updateMany({ where: { id: flyerId }, data: { sharingPaused: false } });
      for (const groupId of groupIds) {
        for (const { id } of Object.values(devices)) {
          await cache.rateLimits.reset(allowance(groupId, id));
        }
      }
      await runTimers();
      woken.splice(0);
    });

    afterAll(async () => {
      await prisma.flightAlert.deleteMany({ where: { groupId: { in: groupIds } } });
      await prisma.group.deleteMany({ where: { id: { in: groupIds } } });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
      await prisma.$disconnect();
    });

    test("each Group gets its own sealed copy, stored once, that members open from the catch-up", async () => {
      const start = await catchUp(devices.viewerPhone, null);
      const message = landedMessage();
      const copies = [copy(message), copy(message, { groupId: workId })];

      const sent = await send(copies);
      expect(sent.accepted).toHaveLength(2);
      expect((await send(copies)).duplicates).toHaveLength(2);

      const { alerts } = await catchUp(devices.viewerPhone, start.cursor);
      expect(messageIds(alerts)).toEqual([message.messageId, message.messageId]);
      const stored = alerts.find(({ groupId }) => groupId === familyId);
      if (!stored) throw new Error("Flight alert not caught up.");
      expect(stored).toMatchObject({
        senderUserId: flyerId,
        senderDeviceId: devices.flyerPhone.id,
        epochId: `${familyId}-epoch-2`,
      });
      const epochKey = epochKeys.get(stored.epochId);
      if (!epochKey) throw new Error("Missing epoch key.");
      expect(
        openFlightAlert({
          epochId: stored.epochId,
          epochKey,
          groupId: familyId,
          sealed: stored,
          senderDeviceId: stored.senderDeviceId,
        }),
      ).toEqual(message);
    });

    test("each device stores about 12 Flight alerts an hour in each Group, and retries don't count", async () => {
      const warn = spyOn(console, "warn").mockImplementation(() => {});
      const first = landedMessage();
      expect((await send([copy(first)])).accepted).toHaveLength(1);
      expect((await send([copy(first)])).duplicates).toHaveLength(1);
      for (const _ of Array.from({ length: 11 })) {
        expect((await send([copy(landedMessage())])).accepted).toHaveLength(1);
      }
      const over = landedMessage();
      expect(await send([copy(over), copy(over, { groupId: workId })])).toMatchObject({
        accepted: [{ groupId: workId, messageId: over.messageId }],
        discarded: [{ groupId: familyId, messageId: over.messageId }],
      });
      expect(await prisma.flightAlert.count({ where: { groupId: familyId } })).toBe(12);
      expect(warn).toHaveBeenCalledTimes(1);
      warn.mockRestore();
    });

    test("a paused phone, a group it isn't in, and an Epoch from before it joined send nothing", async () => {
      await prisma.user.update({ where: { id: flyerId }, data: { sharingPaused: true } });
      expect((await send([copy(landedMessage())])).discarded).toHaveLength(1);
      await prisma.user.update({ where: { id: flyerId }, data: { sharingPaused: false } });

      expect((await send([copy(landedMessage())], devices.outsiderPhone)).discarded).toHaveLength(
        1,
      );
      expect(
        (await send([copy(landedMessage(), { epoch: 1 })], devices.latePhone)).expired,
      ).toHaveLength(1);

      expect(await prisma.flightAlert.count({ where: { groupId: { in: groupIds } } })).toBe(0);
    });

    test("other members are woken with a plain sync after the settle, never the sender or anyone who turned Flight alerts off", async () => {
      await send([copy(landedMessage()), copy(landedMessage(), { groupId: workId })]);

      expect(await runTimers()).toEqual([16_000, 1_000]);
      expect(woken.sort()).toEqual([`${devices.viewerPhone.id}:sync`]);
    });

    test("the receiver's Flight alerts switch is its own notification type, on by default", async () => {
      const settings = await caller(devices.viewerPhone).notificationSettings.get();
      expect(settings.settings.find(({ type }) => type === "FLIGHTS")).toEqual({
        type: "FLIGHTS",
        email: null,
        phone: true,
      });
      await caller(devices.viewerPhone).notificationSettings.set({
        type: "FLIGHTS",
        channel: "phone",
        enabled: false,
      });
      const cursor = (await catchUp(devices.viewerPhone, null)).cursor;
      await send([copy(landedMessage())]);
      await runTimers();
      expect(woken).toEqual([]);
      expect((await catchUp(devices.viewerPhone, cursor)).alerts).toEqual([]);
      await caller(devices.viewerPhone).notificationSettings.set({
        type: "FLIGHTS",
        channel: "phone",
        enabled: true,
      });
    });

    test("the catch-up never hands over the sender's own alerts, one from before joining, or one older than an hour", async () => {
      const lateStart = await catchUp(devices.latePhone, null);
      const old = landedMessage();
      const recent = landedMessage();
      await send([copy(old)]);
      await send([copy(recent)]);
      await prisma.flightAlert.updateMany({
        where: { messageId: old.messageId },
        data: { receivedAt: new Date(Date.now() - 2 * 3_600_000) },
      });
      const longAgo = encodeAlertsCursor({
        createdAt: new Date(Date.now() - 20 * 3_600_000),
        id: "",
      });

      expect(messageIds((await catchUp(devices.viewerPhone, longAgo)).alerts)).toEqual([
        recent.messageId,
      ]);
      expect((await catchUp(devices.flyerTablet, longAgo)).alerts).toEqual([]);
      expect((await catchUp(devices.latePhone, lateStart.cursor)).alerts).toEqual([]);
    });

    test("a member who joined at a later Epoch is neither served nor woken for an alert they can't open", async () => {
      const joined = { groupId: familyId, userId: lateId };
      await prisma.groupMember.updateMany({
        where: joined,
        data: { createdAt: new Date(Date.now() - 86_400_000) },
      });
      const start = await catchUp(devices.latePhone, null);
      const before = landedMessage();
      await send([copy(before, { epoch: 1 })]);
      await runTimers();
      expect(woken).not.toContain(`${devices.latePhone.id}:sync`);
      expect((await catchUp(devices.latePhone, start.cursor)).alerts).toEqual([]);

      clock += 61_000;
      const after = landedMessage();
      await send([copy(after)]);
      await runTimers();
      expect(woken).toContain(`${devices.latePhone.id}:sync`);
      expect(messageIds((await catchUp(devices.latePhone, start.cursor)).alerts)).toEqual([
        after.messageId,
      ]);
      await prisma.groupMember.updateMany({
        where: joined,
        data: { createdAt: new Date(Date.now() + 3_600_000) },
      });
    });

    test("leaving a group deletes the leaver's Flight alerts there", async () => {
      const senderDeviceId = devices.quietPhone.id;
      await send(
        [
          copy(landedMessage(), { senderDeviceId }),
          copy(landedMessage(), { groupId: workId, senderDeviceId }),
        ],
        devices.quietPhone,
      );
      const leaver = await prisma.groupMember.findUniqueOrThrow({
        where: { userId_groupId: { userId: quietId, groupId: workId } },
      });
      await caller(devices.quietPhone).groupMembership.remove({
        groupId: workId,
        memberId: leaver.id,
      });
      expect(await prisma.flightAlert.count({ where: { groupId: workId } })).toBe(0);
      expect(await prisma.flightAlert.count({ where: { groupId: familyId } })).toBe(1);
    });
  },
);
