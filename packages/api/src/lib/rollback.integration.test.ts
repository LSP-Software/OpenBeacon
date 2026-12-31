import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import { findAlertRecipient } from "@openbeacon/auth/securityAlerts.ts";
import { createPrismaClient, type PrismaClient } from "@openbeacon/database";
import { SQL } from "bun";
import { readAccountNotices, readGroupNotices } from "./accountNotices.ts";
import { readGroupHistory, readGroupHistoryLatest } from "./groupHistory.ts";
import { readNotificationSettings } from "./notificationSettings.ts";
import { encodeAlertsCursor } from "./placeTransitions.ts";

const migrationsPath = `${import.meta.dir}/../../../database/prisma/migrations`;
const databaseUrl = process.env["DATABASE_URL"] ?? "";
const databaseName = `rollback_${crypto.randomUUID().replaceAll("-", "")}`;
const rollbackUrl = databaseUrl && Object.assign(new URL(databaseUrl), { pathname: databaseName });

describe.skipIf(process.env["OPENBEACON_INTEGRATION"] !== "1")(
  "a server rolled back from a release that added notification types",
  () => {
    let db: PrismaClient;

    beforeAll(async () => {
      const admin = new SQL(databaseUrl);
      await admin.unsafe(`CREATE DATABASE "${databaseName}"`);
      await admin.close();
      const sql = new SQL(rollbackUrl.toString(), { max: 1 });
      const migrations = (await readdir(migrationsPath)).filter((name) => /^\d{14}_/.test(name));
      for (const name of migrations.sort())
        await sql.unsafe(await Bun.file(`${migrationsPath}/${name}/migration.sql`).text());
      for (const type of ["NotificationType", "AccountNoticeType", "GroupEventType"])
        await sql.unsafe(`ALTER TYPE "${type}" ADD VALUE 'FROM_A_NEWER_RELEASE'`);
      await sql.unsafe(`
        INSERT INTO "User" ("id", "name", "email", "updatedAt")
          VALUES ('user', 'Sam', 'sam@example.test', now());
        INSERT INTO "Group" ("id", "name", "updatedAt") VALUES ('group', 'Family', now());
        INSERT INTO "GroupMember" ("id", "userId", "groupId", "role", "joinedEpochNumber", "createdAt", "updatedAt")
          VALUES ('member', 'user', 'group', 'OWNER', 1, now() - interval '1 day', now());
        INSERT INTO "NotificationSetting" ("userId", "type", "email", "phone", "updatedAt") VALUES
          ('user', 'FROM_A_NEWER_RELEASE', false, false, now()),
          ('user', 'NEW_SIGN_IN', false, true, now());
        INSERT INTO "AccountNotice" ("id", "userId", "type", "createdAt") VALUES
          ('newer', 'user', 'FROM_A_NEWER_RELEASE', now() - interval '1 hour'),
          ('known', 'user', 'PASSWORD_CHANGED', now() - interval '1 hour');
        INSERT INTO "AccountNotice" ("id", "userId", "type", "turnedOffPhone", "turnedOffEmail", "createdAt") VALUES
          ('turned-off', 'user', 'ALERTS_TURNED_OFF', '{FROM_A_NEWER_RELEASE,NEW_SIGN_IN}', '{FROM_A_NEWER_RELEASE}', now() - interval '30 minutes');
        INSERT INTO "GroupEvent" ("id", "groupId", "type", "createdAt") VALUES
          ('newer', 'group', 'FROM_A_NEWER_RELEASE', now() - interval '30 minutes'),
          ('known', 'group', 'MEMBER_LEFT', now() - interval '1 hour');
      `);
      await sql.close();
      db = createPrismaClient({ connectionString: rollbackUrl.toString() });
    });

    afterAll(async () => {
      await db.$disconnect();
      const admin = new SQL(databaseUrl);
      await admin.unsafe(`DROP DATABASE "${databaseName}" WITH (FORCE)`);
      await admin.close();
    });

    const cursor = encodeAlertsCursor({ createdAt: new Date(Date.now() - 2 * 3_600_000), id: "" });

    test("still finds who to send security alerts to and what they turned off", async () => {
      expect(await findAlertRecipient(db, "user")).toMatchObject({
        email: "sam@example.test",
        notificationSettings: [{ type: "NEW_SIGN_IN", email: false, phone: true }],
      });
    });

    test("still shows notification settings", async () => {
      expect(await readNotificationSettings(db, "user")).toContainEqual({
        type: "NEW_SIGN_IN",
        email: false,
        phone: true,
      });
    });

    test("still delivers the account and group notices it knows", async () => {
      const account = await readAccountNotices({
        cursor,
        db,
        deviceId: "device",
        sessionCreatedAt: new Date(0),
        userId: "user",
      });
      expect(account.notices.map(({ id, turnedOff }) => ({ id, turnedOff }))).toEqual([
        { id: "known", turnedOff: [] },
        { id: "turned-off", turnedOff: [{ type: "NEW_SIGN_IN", channel: "phone" }] },
      ]);
      const group = await readGroupNotices({ cursor, db, userId: "user" });
      expect(group.notices.map(({ id }) => id)).toEqual(["known"]);
    });

    test("still shows Group History", async () => {
      const history = await readGroupHistory({
        before: undefined,
        categories: undefined,
        db,
        groupId: "group",
        memberSince: new Date(0),
        now: new Date(),
      });
      expect(history.items.map(({ id }) => id)).toEqual(["known"]);
      // Reading everything shown clears the unread marker.
      expect(await readGroupHistoryLatest({ db, now: new Date(), userId: "user" })).toEqual([
        { groupId: "group", latestAt: history.items[0]?.at ?? null },
      ]);
    });
  },
);
