import { afterAll, describe, expect, test } from "bun:test";
import { auth } from "@openbeacon/auth";
import { createViewerSession } from "@openbeacon/auth/testing";
import { createIntegrationTestCache } from "@openbeacon/cache/integration";
import { prisma } from "@openbeacon/database";
import { createDeviceKeyPair } from "@openbeacon/encryption";
import { deviceIdHeader } from "@openbeacon/shared";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { appRouter } from "../root.ts";
import { createTRPCContext } from "../trpc.ts";

const prefix = `viewer-access-${crypto.randomUUID()}`;
const password = "testing-password-123";
const cache = createIntegrationTestCache(() => 0);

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
    error?: { json: { message: string; data: { code: string } } };
  };
  return {
    status: response.status,
    error: json.error
      ? { code: json.error.json.data.code, message: json.error.json.message }
      : null,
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
