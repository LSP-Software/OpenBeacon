import { afterAll, describe, expect, test } from "bun:test";
import { auth, backgroundWork } from "@openbeacon/auth";
import { createViewerSession } from "@openbeacon/auth/testing";
import { createIntegrationTestCache } from "@openbeacon/cache/integration";
import { Prisma, prisma } from "@openbeacon/database";
import { createDeviceKeyPair } from "@openbeacon/encryption";
import { deviceIdHeader } from "@openbeacon/shared";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { storeLatestTrackingPoint, storeTrackingPoints } from "../lib/trackingPoints.testUtil.ts";
import { viewerProcedures } from "../lib/viewerSessions.ts";
import { appRouter } from "../root.ts";
import { createTRPCContext } from "../trpc.ts";

const prefix = `viewer-access-${crypto.randomUUID()}`;
const password = "testing-password-123";
const cache = createIntegrationTestCache(() => 0);
const authUrl = "http://localhost:3000/api/auth";
const readOnly = "A web viewer can only read.";

const trpcRequest = async (req: Request) => {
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
  return { status: response.status, json: (await response.json()) as unknown };
};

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
  const { status, json } = await trpcRequest(
    new Request(url, {
      method: query ? "GET" : "POST",
      headers: {
        cookie,
        "content-type": "application/json",
        ...(deviceId ? { [deviceIdHeader]: deviceId } : {}),
      },
      ...(query ? {} : { body }),
    }),
  );
  const { error } = json as { error?: { json: { message: string; data: { code: string } } } };
  return {
    status,
    error: error ? { code: error.json.data.code, message: error.json.message } : null,
  };
};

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
    email,
    userId: user.id,
    deviceId: device.id,
    groupId: group.id,
    phone: { cookie, sessionId: phoneSession.id },
    viewer,
  };
};

const fillGroup = async ({
  deviceId,
  groupId,
  userId,
}: {
  deviceId: string;
  groupId: string;
  userId: string;
}) => {
  const epochId = `${groupId}-epoch`;
  await prisma.groupEpoch.create({
    data: {
      id: epochId,
      groupId,
      epochNumber: 1,
      senderPublicKey: "public-key",
      createdByDeviceId: deviceId,
      recipientKeys: {
        create: {
          recipientDeviceId: deviceId,
          wrappedKey: "wrapped-key",
          ephemeralPublicKey: "ephemeral-public-key",
          algorithm: "X25519",
        },
      },
    },
  });
  const place = await prisma.place.create({
    data: {
      groupId,
      name: "Home",
      emoji: "🏠",
      epochId,
      senderDeviceId: deviceId,
      algorithm: "XChaCha20-Poly1305",
      nonce: "nonce",
      ciphertext: "ciphertext",
      createdByUserId: userId,
    },
  });
  await prisma.placeTransition.create({
    data: {
      placeId: place.id,
      groupId,
      deviceId,
      userId,
      direction: "ARRIVE",
      occurredAt: new Date(Date.now() - 60_000),
      clientId: crypto.randomUUID(),
    },
  });
  await prisma.groupEvent.create({
    data: { groupId, type: "PLACE_ADDED", actorUserId: userId, name: "Home", emoji: "🏠" },
  });
  const stream = { epochId, groupId, senderDeviceId: deviceId, senderUserId: userId };
  await storeTrackingPoints(prisma, { ...stream, count: 3 });
  await storeLatestTrackingPoint(prisma, stream);
  await prisma.driveCopy.create({
    data: {
      ...stream,
      driveId: "0".repeat(32),
      startHour: Math.floor(Date.now() / 3_600_000),
      payload: new Uint8Array(64),
      receivedAt: new Date(),
    },
  });
  await prisma.crashAlert.create({
    data: {
      ...stream,
      messageId: crypto.randomUUID(),
      payload: new Uint8Array(64),
      receivedAt: new Date(),
    },
  });
  return { epochId };
};

const databaseFingerprint = async (viewerSessionId: string) => {
  const tables = await prisma.$queryRaw<{ name: string }[]>(Prisma.sql`
    SELECT table_name::text AS name FROM information_schema.tables
    WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'
      AND table_name <> '_prisma_migrations'
    ORDER BY table_name
  `);
  const fingerprint: Record<string, string> = {};
  for (const { name } of tables) {
    const row =
      name === "Session"
        ? Prisma.sql`CASE WHEN t.id = ${viewerSessionId} THEN to_jsonb(t) - 'lastUsedAt' - 'updatedAt' ELSE to_jsonb(t) END`
        : Prisma.sql`to_jsonb(t)`;
    const [result] = await prisma.$queryRaw<{ digest: string | null }[]>(Prisma.sql`
      SELECT count(*)::text || ':' || coalesce(md5(string_agg(md5(r::text), '' ORDER BY md5(r::text))), '') AS digest
      FROM (SELECT ${row} AS r FROM ${Prisma.raw(`"${name}"`)} AS t) AS rows
    `);
    fingerprint[name] = result?.digest ?? "";
  }
  return fingerprint;
};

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

describe.skipIf(process.env["OPENBEACON_INTEGRATION"] !== "1")("Web viewer access", () => {
  test("changes no row but the web viewer's last used time on every procedure it may run", async () => {
    const account = await createAccount();
    const { groupId, deviceId } = account;
    const { epochId } = await fillGroup(account);
    const hour = Math.floor(Date.now() / 3_600_000);
    const inputs: Record<string, unknown> = {
      "crashAlerts.group": { groupId },
      "groupEpoch.getEpochKeyWraps": { deviceId, epochId, groupId },
      "groupEpoch.listEpochKeyWraps": { deviceId, groupId },
      "groupHistory.list": { groupId },
      "groupMembership.colors": undefined,
      "groupMembership.list": undefined,
      "groupMembership.listMemberDevices": { groupId },
      "groupMembership.nicknames": { groupId },
      "groupPlaces.list": { groupId },
      "groupTracking.drives": { groupId, fromHour: hour - 1, toHour: hour + 1 },
      "groupTracking.getLatest": { groupId },
      "groupTracking.historyDays": { groupId },
      "groupTracking.historyRange": { groupId, fromHour: hour - 1, toHour: hour + 1 },
      "groupTracking.poll": { groupId },
      "maps.getSignedPmtilesUrl": {},
    };
    expect(Object.keys(inputs).sort()).toEqual([...viewerProcedures].sort());
    await backgroundWork.finish(5_000);
    const before = await databaseFingerprint(account.viewer.id);

    const results: { path: string; error: { code: string; message: string } | null }[] = [];
    for (const [path, input] of Object.entries(inputs)) {
      const { error } = await call({ path, cookie: account.viewer.cookie, deviceId, input });
      results.push({ path, error });
    }

    const needsMapStorage = "maps.getSignedPmtilesUrl";
    expect(results.filter(({ error }) => error?.message === readOnly)).toEqual([]);
    expect(results.filter(({ path, error }) => path !== needsMapStorage && error)).toEqual([]);
    expect(await databaseFingerprint(account.viewer.id)).toEqual(before);
    expect(
      (await prisma.session.findUniqueOrThrow({ where: { id: account.viewer.id } })).lastUsedAt,
    ).not.toBeNull();
  });

  test("refuses a web viewer on every better-auth route but get-session, sign-out and collect", async () => {
    const account = await createAccount();
    const endpoints = Object.values(auth.api as Record<string, unknown>).flatMap((endpoint) => {
      const { path, options } = endpoint as {
        path?: string;
        options?: { method?: string | string[]; metadata?: { SERVER_ONLY?: boolean } };
      };
      if (!path || options?.metadata?.SERVER_ONLY) return [];
      return [options?.method ?? "GET"].flat().map((method) => ({ path, method }));
    });
    const send = (path: string, method: string, cookie: string | null) =>
      auth.handler(
        new Request(`${authUrl}${path.replace(":id", "google").replace(":token", "token")}`, {
          method,
          headers: {
            origin: "http://localhost:3000",
            ...(cookie ? { cookie } : {}),
            ...(method === "GET" ? {} : { "content-type": "application/json" }),
          },
          ...(method === "GET" ? {} : { body: "{}" }),
        }),
      );
    const answer = async (response: Response) => ({
      status: response.status,
      body: await response.text(),
    });

    expect(endpoints.length).toBeGreaterThan(30);
    for (const { path, method } of [
      ...endpoints.filter(({ path }) => path !== "/sign-out"),
      ...endpoints.filter(({ path }) => path === "/sign-out"),
    ]) {
      const got = await answer(await send(path, method, account.viewer.cookie));
      const expected =
        path === "/get-session"
          ? await answer(await send(path, method, null))
          : path === "/sign-out"
            ? { status: 200, body: got.body }
            : path === "/viewer-link/collect"
              ? { status: 400, body: got.body }
              : auth.options.disabledPaths?.includes(path)
                ? { status: 404, body: got.body }
                : { status: 403, body: JSON.stringify({ message: readOnly }) };
      expect({ method, path, ...got }).toEqual({ method, path, ...expected });
    }
    expect(await prisma.session.findUnique({ where: { id: account.viewer.id } })).toBeNull();
  });

  test("checks each call in a batch on its own", async () => {
    const account = await createAccount();
    const headers = {
      cookie: account.viewer.cookie,
      "content-type": "application/json",
      [deviceIdHeader]: account.deviceId,
    };
    const input = encodeURIComponent(JSON.stringify({ 0: { json: null }, 1: { json: null } }));
    const read = await trpcRequest(
      new Request(
        `http://localhost/api/trpc/groupMembership.list,account.listDevices?batch=1&input=${input}`,
        { headers },
      ),
    );
    const reads = read.json as { result?: unknown; error?: { json: { message: string } } }[];
    expect(read.status).toBe(207);
    expect(reads[0]?.result).toBeDefined();
    expect(reads[1]?.error?.json.message).toBe(readOnly);

    const write = await trpcRequest(
      new Request("http://localhost/api/trpc/account.updateName,viewerLink.signOut?batch=1", {
        method: "POST",
        headers,
        body: JSON.stringify({
          0: { json: { name: "Changed by a web viewer" } },
          1: { json: { sessionId: account.viewer.id } },
        }),
      }),
    );
    const writes = write.json as { error?: { json: { message: string } } }[];
    expect(writes.map((item) => item.error?.json.message)).toEqual([readOnly, readOnly]);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: account.userId } })).name).toBe(
      "Viewer Test",
    );
    expect(await prisma.session.findUnique({ where: { id: account.viewer.id } })).not.toBeNull();
  });

  test("ends at once on a password change, a password reset or a scheduled deletion", async () => {
    const readGroups = (cookie: string) => call({ path: "groupMembership.list", cookie });

    const changed = await createAccount();
    const change = await auth.handler(
      new Request(`${authUrl}/change-password`, {
        method: "POST",
        headers: {
          cookie: changed.phone.cookie,
          origin: "http://localhost:3000",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          currentPassword: password,
          newPassword: "another-password-456",
          revokeOtherSessions: true,
        }),
      }),
    );
    expect(change.status).toBe(200);
    expect((await readGroups(changed.viewer.cookie)).error).toMatchObject({ code: "UNAUTHORIZED" });

    const reset = await createAccount();
    const token = crypto.randomUUID();
    await (
      await auth.$context
    ).internalAdapter.createVerificationValue({
      identifier: `reset-password:${token}`,
      value: reset.userId,
      expiresAt: new Date(Date.now() + 5 * 60_000),
    });
    await auth.api.resetPassword({ body: { token, newPassword: "reset-password-789" } });
    expect((await readGroups(reset.viewer.cookie)).error).toMatchObject({ code: "UNAUTHORIZED" });

    const deleting = await createAccount();
    const scheduled = await call({
      path: "account.requestDeletion",
      cookie: deleting.phone.cookie,
      deviceId: deleting.deviceId,
      input: { password },
    });
    expect(scheduled.error).toBeNull();
    expect((await readGroups(deleting.viewer.cookie)).error).toMatchObject({
      code: "UNAUTHORIZED",
    });
  });

  test("uses its own rate limits, so web viewers never use up the phone's", async () => {
    const account = await createAccount();
    const listGroups = (cookie: string, deviceId?: string) =>
      call({ path: "groupMembership.list", cookie, ...(deviceId ? { deviceId } : {}) });

    for (let tick = 0; tick < 60; tick += 1) {
      expect((await listGroups(account.viewer.cookie)).error).toBeNull();
    }
    expect((await listGroups(account.viewer.cookie)).error).toMatchObject({
      code: "TOO_MANY_REQUESTS",
    });
    expect((await listGroups(account.phone.cookie, account.deviceId)).error).toBeNull();
    const otherViewer = await createViewerSession({
      userId: account.userId,
      deviceId: account.deviceId,
    });
    expect((await listGroups(otherViewer.cookie)).error).toBeNull();
  });
});
