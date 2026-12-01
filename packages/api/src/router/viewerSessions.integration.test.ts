import { afterAll, afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { auth } from "@openbeacon/auth";
import { createViewerSession } from "@openbeacon/auth/testing";
import { createIntegrationTestCache } from "@openbeacon/cache/integration";
import { prisma, readDatabaseTime } from "@openbeacon/database";
import {
  createDeviceKeyPair,
  createHistoryKeyPair,
  deriveRecoveryKeyPair,
  generateRecoveryPhrase,
  type RecoveryPhrase,
  sealHistoryKeyEscrow,
} from "@openbeacon/encryption";
import { deviceIdHeader } from "@openbeacon/shared";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { viewerProcedures } from "../lib/viewerSessions.ts";
import { appRouter } from "../root.ts";
import { createTRPCContext } from "../trpc.ts";

const prefix = `viewer-sessions-${crypto.randomUUID()}`;
const password = "testing-password-123";
const cache = createIntegrationTestCache(() => 0);
const day = 24 * 60 * 60_000;
const authUrl = "http://localhost:3000/api/auth";

const call = async ({
  path,
  cookie,
  deviceId,
  input,
}: {
  path: string;
  cookie: string;
  deviceId?: string;
  input?: unknown;
}) => {
  const procedure = appRouter._def.procedures[path as keyof typeof appRouter._def.procedures];
  const query = procedure._def.type === "query";
  const url = new URL(`http://localhost/api/trpc/${path}`);
  const body = JSON.stringify({ json: input ?? null });
  if (query) url.searchParams.set("input", body);
  const req = new Request(url, {
    method: query ? "GET" : "POST",
    headers: {
      cookie,
      "content-type": "application/json",
      ...(deviceId ? { [deviceIdHeader]: deviceId } : {}),
    },
    ...(query ? {} : { body }),
  });
  const response = await fetchRequestHandler({
    endpoint: "/api/trpc",
    req,
    router: appRouter,
    createContext: () =>
      createTRPCContext({
        cache,
        db: prisma,
        headers: req.headers,
        serverVersion: "test",
        serverName: "test",
        selfHosted: true,
      }),
  });
  const json = (await response.json()) as {
    error?: { json: { message: string; data: { code: string; reason: string | null } } };
  };
  return {
    status: response.status,
    error: json.error
      ? {
          code: json.error.json.data.code,
          message: json.error.json.message,
          reason: json.error.json.data.reason,
        }
      : null,
  };
};

const authRequest = (path: string, { cookie, method }: { cookie: string; method: string }) =>
  auth.handler(
    new Request(`${authUrl}${path}`, {
      method,
      headers: {
        cookie,
        origin: "http://localhost:3000",
        ...(method === "POST" ? { "content-type": "application/json" } : {}),
      },
      ...(method === "POST" ? { body: "{}" } : {}),
    }),
  );

let accountCounter = 0;
const createAccount = async () => {
  accountCounter += 1;
  const email = `${prefix}-${accountCounter}@example.test`;
  const { user } = await auth.api.signUpEmail({ body: { email, password, name: "Viewer Test" } });
  const { headers } = await auth.api.signInEmail({
    body: { email, password },
    returnHeaders: true,
  });
  const cookie = headers.get("set-cookie")?.split(";")[0] ?? "";
  const phoneSession = await prisma.session.findFirstOrThrow({
    orderBy: { createdAt: "desc" },
    where: { userId: user.id },
  });
  const device = await prisma.userDevice.create({
    data: {
      activatedAt: new Date(),
      icon: "phone",
      id: `${prefix}-${accountCounter}-phone`,
      lastSeenAt: new Date(Date.now() - day),
      name: "Sam's phone",
      publicKey: createDeviceKeyPair().publicKey,
      publicKeyAlgorithm: "X25519",
      userId: user.id,
    },
  });
  await prisma.session.update({ where: { id: phoneSession.id }, data: { deviceId: device.id } });
  const group = await prisma.group.create({ data: { name: "Family" } });
  await prisma.groupMember.create({
    data: { groupId: group.id, joinedEpochNumber: 0, role: "OWNER", userId: user.id },
  });
  const viewer = await createViewerSession({ userId: user.id, deviceId: device.id });
  return {
    userId: user.id,
    deviceId: device.id,
    groupId: group.id,
    phone: { cookie, sessionId: phoneSession.id },
    viewer,
  };
};

const readGroupMap = (account: Awaited<ReturnType<typeof createAccount>>) =>
  call({
    path: "groupTracking.getLatest",
    cookie: account.viewer.cookie,
    deviceId: account.deviceId,
    input: { groupId: account.groupId },
  });

const relinkNeeded = { code: "UNAUTHORIZED", reason: "VIEWER_RELINK_NEEDED" };

const recordBrowser = (sessionIds: string[]) =>
  prisma.session.updateMany({
    where: { id: { in: sessionIds } },
    data: { ipAddress: "203.0.113.7", userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
  });

const endedViewers = (sessionIds: string[]) =>
  prisma.session.findMany({
    where: { id: { in: sessionIds } },
    select: { deviceId: true, ipAddress: true, userAgent: true },
  });

const historyKeyInput = (phrase: RecoveryPhrase, userId: string, version: number) => {
  const historyKey = createHistoryKeyPair();
  return {
    key: historyKey,
    input: {
      algorithm: historyKey.algorithm,
      escrow: sealHistoryKeyEscrow({
        historyPrivateKey: historyKey.privateKey,
        recoveryPrivateKey: deriveRecoveryKeyPair(phrase).privateKey,
        userId,
        version,
      }),
      id: crypto.randomUUID(),
      publicKey: historyKey.publicKey,
      version,
    },
  };
};

const recoveryKeyInput = (phrase: RecoveryPhrase) => {
  const { algorithm, derivationVersion, publicKey } = deriveRecoveryKeyPair(phrase);
  return { algorithm, derivationVersion, publicKey };
};

afterEach(() => {
  setSystemTime();
});

afterAll(async () => {
  if (process.env["OPENBEACON_INTEGRATION"] !== "1") return;
  const users = await prisma.user.findMany({
    select: { id: true },
    where: { email: { startsWith: prefix } },
  });
  await prisma.group.deleteMany({
    where: { groupMembers: { some: { userId: { in: users.map(({ id }) => id) } } } },
  });
  await prisma.user.deleteMany({ where: { email: { startsWith: prefix } } });
  await prisma.$disconnect();
});

describe.skipIf(process.env["OPENBEACON_INTEGRATION"] !== "1")("Viewer sessions", () => {
  test("are refused on every procedure outside the allowlist, session link included", async () => {
    const account = await createAccount();
    const paths = Object.keys(appRouter._def.procedures);
    expect(paths).toContain("device.linkSession");
    expect(paths).toContain("device.sessionChallenge");
    expect(paths.filter((path) => viewerProcedures.has(path))).toHaveLength(viewerProcedures.size);

    for (const path of paths) {
      const { error } = await call({
        path,
        cookie: account.viewer.cookie,
        deviceId: account.deviceId,
      });
      if (viewerProcedures.has(path)) {
        expect({ path, error }).not.toMatchObject({
          error: { message: "A web viewer can only read." },
        });
      } else {
        expect({ path, error }).toEqual({
          path,
          error: { code: "FORBIDDEN", message: "A web viewer can only read.", reason: null },
        });
      }
    }
    expect(
      await prisma.session.findUniqueOrThrow({ where: { id: account.viewer.id } }),
    ).toMatchObject({ deviceId: account.deviceId, kind: "VIEWER" });
  });

  test("can read the live map, Timeline, Places, History and keys for a group", async () => {
    const account = await createAccount();
    const read = (path: string, input?: unknown) =>
      call({ path, cookie: account.viewer.cookie, deviceId: account.deviceId, input });
    const groupId = account.groupId;

    for (const [path, input] of [
      ["groupMembership.list", undefined],
      ["groupMembership.listMemberDevices", { groupId }],
      ["groupMembership.nicknames", { groupId }],
      ["groupMembership.colors", undefined],
      ["groupTracking.getLatest", { groupId }],
      ["groupTracking.historyDays", { groupId }],
      ["groupPlaces.list", { groupId }],
      ["groupHistory.list", { groupId }],
      ["groupTracking.drives", { groupId, fromHour: 0, toHour: 1 }],
      ["crashAlerts.group", { groupId }],
    ] as const) {
      expect({ path, ...(await read(path, input)) }).toEqual({ path, status: 200, error: null });
    }
  });

  test("can't use better-auth to change the account, only to sign out", async () => {
    const account = await createAccount();

    const asSignedOut = await auth.handler(new Request(`${authUrl}/get-session`));
    const asViewer = await auth.handler(
      new Request(`${authUrl}/get-session`, { headers: { cookie: account.viewer.cookie } }),
    );
    expect({
      status: asViewer.status,
      headers: [...asViewer.headers],
      body: await asViewer.json(),
    }).toEqual({
      status: asSignedOut.status,
      headers: [...asSignedOut.headers],
      body: await asSignedOut.json(),
    });
    expect((await readGroupMap(account)).error).toBeNull();

    for (const [path, method] of [
      ["/change-password", "POST"],
      ["/sign-in/email", "POST"],
    ] as const) {
      const response = await authRequest(path, { cookie: account.viewer.cookie, method });
      expect({ path, status: response.status, body: await response.json() }).toMatchObject({
        path,
        status: 403,
        body: { message: "A web viewer can only read." },
      });
    }

    const signOut = await authRequest("/sign-out", {
      cookie: account.viewer.cookie,
      method: "POST",
    });
    expect(signOut.status).toBe(200);
    expect(await prisma.session.findUnique({ where: { id: account.viewer.id } })).toBeNull();
    expect((await readGroupMap(account)).error).toEqual({
      code: "UNAUTHORIZED",
      message: "UNAUTHORIZED",
      reason: null,
    });
  });

  test("last 30 days from linking with no refresh", async () => {
    const account = await createAccount();
    const session = await prisma.session.findUniqueOrThrow({ where: { id: account.viewer.id } });
    expect(session.expiresAt.getTime() - session.createdAt.getTime()).toBe(30 * day);

    for (const days of [8, 25, 29]) {
      setSystemTime(new Date(session.createdAt.getTime() + days * day));
      expect((await readGroupMap(account)).error).toBeNull();
    }
    expect(
      (await prisma.session.findUniqueOrThrow({ where: { id: account.viewer.id } })).expiresAt,
    ).toEqual(session.expiresAt);

    setSystemTime(new Date(session.expiresAt.getTime() + 60_000));
    expect((await readGroupMap(account)).error).toMatchObject({ code: "UNAUTHORIZED" });
  });

  test("ask to link again once the phone that linked them is removed", async () => {
    const account = await createAccount();
    const other = await createViewerSession({ userId: account.userId, deviceId: account.deviceId });
    await recordBrowser([account.viewer.id, other.id]);

    const removed = await call({
      path: "account.removeThisDevice",
      cookie: account.phone.cookie,
      deviceId: account.deviceId,
    });
    expect(removed.error).toBeNull();

    expect(await prisma.session.findUnique({ where: { id: account.phone.sessionId } })).toBeNull();
    expect((await readGroupMap(account)).error).toMatchObject(relinkNeeded);
    expect(
      (await call({ path: "groupMembership.list", cookie: other.cookie })).error,
    ).toMatchObject(relinkNeeded);
    expect(await endedViewers([account.viewer.id, other.id])).toEqual([
      { deviceId: null, ipAddress: null, userAgent: null },
      { deviceId: null, ipAddress: null, userAgent: null },
    ]);
  });

  test("ask to link again once the phone's device row is deleted", async () => {
    const account = await createAccount();
    await prisma.userDevice.delete({ where: { id: account.deviceId } });

    expect((await readGroupMap(account)).error).toMatchObject(relinkNeeded);
  });

  test("ask to link again once the phone is no longer Active", async () => {
    const account = await createAccount();
    await prisma.userDevice.update({
      where: { id: account.deviceId },
      data: { activatedAt: null },
    });

    expect((await readGroupMap(account)).error).toMatchObject(relinkNeeded);
  });

  test("ask to link again after a Recovery reset", async () => {
    const account = await createAccount();
    const phone = (path: string, input?: unknown) =>
      call({ path, cookie: account.phone.cookie, deviceId: account.deviceId, input });
    const phrase = generateRecoveryPhrase();
    const first = historyKeyInput(phrase, account.userId, 1);
    const { escrow, version, ...created } = first.input;
    expect((await phone("accountHistory.create", created)).error).toBeNull();
    expect(
      (
        await phone("accountRecovery.setup", {
          escrows: [{ ...escrow, version }],
          recoveryKey: recoveryKeyInput(phrase),
        })
      ).error,
    ).toBeNull();
    expect((await readGroupMap(account)).error).toBeNull();
    await recordBrowser([account.viewer.id]);

    const newPhrase = generateRecoveryPhrase();
    const reset = await phone("accountRecovery.reset", {
      confirmReset: true,
      historyKey: historyKeyInput(newPhrase, account.userId, 2).input,
      recoveryKey: recoveryKeyInput(newPhrase),
    });
    expect(reset.error).toBeNull();

    expect((await readGroupMap(account)).error).toMatchObject(relinkNeeded);
    expect(await endedViewers([account.viewer.id])).toEqual([
      { deviceId: null, ipAddress: null, userAgent: null },
    ]);
    expect((await phone("groupMembership.list")).error).toBeNull();
  });

  test("end with Sign out other sessions", async () => {
    const account = await createAccount();

    const signedOut = await call({
      path: "account.signOutOtherSessions",
      cookie: account.phone.cookie,
      deviceId: account.deviceId,
    });
    expect(signedOut.error).toBeNull();

    expect(await prisma.session.findUnique({ where: { id: account.viewer.id } })).toBeNull();
    expect((await readGroupMap(account)).error).toMatchObject({
      code: "UNAUTHORIZED",
      reason: null,
    });
  });

  test("carry on when the phone that linked them signs out without removing itself", async () => {
    const account = await createAccount();

    const signOut = await authRequest("/sign-out", {
      cookie: account.phone.cookie,
      method: "POST",
    });
    expect(signOut.status).toBe(200);

    expect(await prisma.session.findUnique({ where: { id: account.phone.sessionId } })).toBeNull();
    expect((await readGroupMap(account)).error).toBeNull();
  });

  test("move their own last used time at most hourly by the database clock, never the phone's last seen time", async () => {
    const account = await createAccount();
    const { lastSeenAt } = await prisma.userDevice.findUniqueOrThrow({
      where: { id: account.deviceId },
    });
    const lastUsedAt = async () =>
      (await prisma.session.findUniqueOrThrow({ where: { id: account.viewer.id } })).lastUsedAt;
    const setLastUsed = async (minutesAgo: number) => {
      const lastUsed = new Date((await readDatabaseTime(prisma)).getTime() - minutesAgo * 60_000);
      await prisma.session.update({
        where: { id: account.viewer.id },
        data: { lastUsedAt: lastUsed },
      });
      return lastUsed;
    };

    setSystemTime(new Date(Date.now() + 2 * day));
    const before = await readDatabaseTime(prisma);
    expect((await readGroupMap(account)).error).toBeNull();
    const after = await readDatabaseTime(prisma);
    const firstUse = (await lastUsedAt())?.getTime() ?? 0;
    expect(firstUse).toBeGreaterThanOrEqual(before.getTime());
    expect(firstUse).toBeLessThanOrEqual(after.getTime() + 1);
    setSystemTime();

    const recent = await setLastUsed(59);
    expect((await readGroupMap(account)).error).toBeNull();
    expect(await lastUsedAt()).toEqual(recent);

    await setLastUsed(61);
    const stale = await readDatabaseTime(prisma);
    expect((await readGroupMap(account)).error).toBeNull();
    expect((await lastUsedAt())?.getTime()).toBeGreaterThanOrEqual(stale.getTime());

    expect(
      (await prisma.userDevice.findUniqueOrThrow({ where: { id: account.deviceId } })).lastSeenAt,
    ).toEqual(lastSeenAt);
  });
});
