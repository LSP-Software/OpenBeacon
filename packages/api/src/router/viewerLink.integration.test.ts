import { afterAll, afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { auth, createSecurityAlerts } from "@openbeacon/auth";
import { createAuth } from "@openbeacon/auth/createAuth.ts";
import { createViewerSession } from "@openbeacon/auth/testing";
import { createIntegrationTestCache } from "@openbeacon/cache/integration";
import { prisma, readDatabaseTime } from "@openbeacon/database";
import type { SecurityAlert } from "@openbeacon/email";
import {
  createDeviceKeyPair,
  createHistoryKeyPair,
  createViewerLinkRequest,
  deriveRecoveryKeyPair,
  encodeBase64,
  generateRecoveryPhrase,
  hashViewerCollectToken,
  openViewerLinkHandover,
  parseViewerLinkCode,
  sealHistoryKeyEscrow,
  sealViewerLinkHandover,
} from "@openbeacon/encryption";
import { deviceIdHeader } from "@openbeacon/shared";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { appRouter } from "../root.ts";
import { createTRPCContext } from "../trpc.ts";

const prefix = `viewer-link-${crypto.randomUUID()}`;
const password = "testing-password-123";
const cache = createIntegrationTestCache(() => 0);
const authUrl = "http://localhost:3000/api/auth";
const server = "http://localhost:3000";
const chromeOnWindows =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const sent: { userId: string; alert: SecurityAlert }[] = [];
const tasks: Promise<unknown>[] = [];
const securityAlerts = createSecurityAlerts({
  db: prisma,
  sendSecurityAlertEmail: async ({ userId, alert }) => {
    sent.push({ userId, alert });
  },
  runInBackground: (task) => tasks.push(task),
});
const viewerOrigin = "https://viewer.example.com";
const viewerAuth = createAuth({
  emailCodes: null,
  securityAlerts,
  rateLimits: cache.rateLimits,
  viewerOrigin,
});
const settle = async () => {
  while (tasks.length) await Promise.all(tasks.splice(0));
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
    result?: { data: { json: unknown } };
  };
  return {
    data: json.result?.data.json,
    status: response.status,
    error: json.error
      ? { code: json.error.json.data.code, message: json.error.json.message }
      : null,
  };
};

const collect = async ({
  collectToken,
  cookie,
  linkId,
  origin = server,
  sharedComputer,
}: {
  collectToken: string;
  cookie?: string;
  linkId: string;
  origin?: string;
  sharedComputer?: boolean;
}) => {
  const response = await viewerAuth.handler(
    new Request(`${authUrl}/viewer-link/collect`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin,
        "user-agent": chromeOnWindows,
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify({ collectToken, linkId, sharedComputer }),
    }),
  );
  const body = (await response.json()) as
    | { linked: false }
    | {
        linked: true;
        ciphertext: string;
        currentHistoryKeyVersion: number | null;
        deviceId: string;
        deviceName: string;
        devicePublicKey: string;
        enc: string;
        expiresAt: string;
        historyKeys: { publicKey: string; version: number }[];
        userId: string;
      };
  await settle();
  return {
    body,
    sessionCookie: response.headers
      .getSetCookie()
      .find((cookie) => cookie.includes("session_token=")),
    setCookie: response.headers.get("set-cookie"),
    status: response.status,
  };
};

let accountCounter = 0;
const createPhone = async ({
  userId,
  name,
  activated = true,
}: {
  userId: string;
  name: string;
  activated?: boolean;
}) => {
  accountCounter += 1;
  const email = (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).email;
  const { headers } = await auth.api.signInEmail({
    body: { email, password },
    returnHeaders: true,
  });
  const cookie = headers.get("set-cookie")?.split(";")[0] ?? "";
  const session = await prisma.session.findFirstOrThrow({
    orderBy: { createdAt: "desc" },
    where: { userId },
  });
  const keys = createDeviceKeyPair();
  const device = await prisma.userDevice.create({
    data: {
      activatedAt: activated ? new Date() : null,
      icon: "phone",
      id: `${prefix}-${accountCounter}-phone`,
      model: "Pixel 9",
      name,
      platform: "android",
      publicKey: keys.publicKey,
      publicKeyAlgorithm: "X25519",
      userId,
    },
  });
  await prisma.session.update({ where: { id: session.id }, data: { deviceId: device.id } });
  return { cookie, deviceId: device.id, keys, sessionId: session.id };
};

const createAccount = async () => {
  accountCounter += 1;
  const email = `${prefix}-${accountCounter}@example.test`;
  const { user } = await auth.api.signUpEmail({ body: { email, password, name: "Link Test" } });
  const historyKey = createHistoryKeyPair();
  await prisma.accountHistoryKey.create({
    data: {
      algorithm: historyKey.algorithm,
      id: crypto.randomUUID(),
      publicKey: historyKey.publicKey,
      userId: user.id,
      version: 1,
    },
  });
  const phone = await createPhone({ userId: user.id, name: "Sam’s Pixel" });
  return { historyKey, phone, userId: user.id };
};

const sealFor = (
  account: Awaited<ReturnType<typeof createAccount>>,
  request: ReturnType<typeof createViewerLinkRequest>,
) => {
  const scanned = parseViewerLinkCode(request.code);
  if (!scanned) throw new Error("The code didn't parse.");
  return {
    collectTokenHash: scanned.collectTokenHash,
    linkId: scanned.linkId,
    ...sealViewerLinkHandover({
      deviceId: account.phone.deviceId,
      devicePrivateKey: account.phone.keys.privateKey,
      historyKeys: [{ privateKey: account.historyKey.privateKey, version: 1 }],
      linkId: scanned.linkId,
      secret: scanned.secret,
      userId: account.userId,
      viewerPublicKey: scanned.publicKey,
    }),
  };
};

const upload = (
  account: Awaited<ReturnType<typeof createAccount>>,
  request: ReturnType<typeof createViewerLinkRequest>,
  phone: { cookie: string; deviceId: string } = account.phone,
) =>
  call({
    path: "viewerLink.upload",
    cookie: phone.cookie,
    deviceId: phone.deviceId,
    input: sealFor(account, request),
  });

const signOut = ({
  handler,
  cookie,
  origin,
}: {
  handler: (request: Request) => Promise<Response>;
  cookie: string;
  origin: string;
}) =>
  handler(
    new Request(`${authUrl}/sign-out`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie, origin },
      body: "{}",
    }),
  );

const viewerSessions = (userId: string) =>
  prisma.session.findMany({ where: { userId, kind: "VIEWER" } });

beforeEach(() => {
  sent.length = 0;
});

afterEach(() => {
  setSystemTime();
});

afterAll(async () => {
  if (process.env["OPENBEACON_INTEGRATION"] !== "1") return;
  await prisma.user.deleteMany({ where: { email: { startsWith: prefix } } });
  await prisma.$disconnect();
});

describe.skipIf(process.env["OPENBEACON_INTEGRATION"] !== "1")("Viewer link", () => {
  test("creates a 30-day Viewer session tied to the phone's device and hands over its keys", async () => {
    const account = await createAccount();
    const request = createViewerLinkRequest({ server });
    expect((await upload(account, request)).error).toBeNull();

    const collected = await collect(request);

    if (!collected.body.linked) throw new Error("The link wasn't collected.");
    const [session, ...others] = await viewerSessions(account.userId);
    expect(others).toEqual([]);
    expect(session).toMatchObject({
      deviceId: account.phone.deviceId,
      kind: "VIEWER",
      userAgent: chromeOnWindows,
    });
    expect((session?.expiresAt.getTime() ?? 0) - (session?.createdAt.getTime() ?? 0)).toBe(
      30 * 24 * 60 * 60_000,
    );
    expect(collected.setCookie).toContain("Max-Age=2592000");
    expect(collected.body).toMatchObject({
      currentHistoryKeyVersion: 1,
      deviceId: account.phone.deviceId,
      deviceName: "Sam’s Pixel",
      devicePublicKey: account.phone.keys.publicKey,
      historyKeys: [{ publicKey: account.historyKey.publicKey, version: 1 }],
      userId: account.userId,
    });
    const opened = openViewerLinkHandover({
      currentHistoryKeyVersion: collected.body.currentHistoryKeyVersion ?? 0,
      deviceId: collected.body.deviceId,
      devicePublicKey: collected.body.devicePublicKey,
      linkId: request.linkId,
      publishedHistoryKeys: collected.body.historyKeys,
      sealed: collected.body,
      secret: request.secret,
      userId: collected.body.userId,
      viewerPrivateKey: request.privateKey,
    });
    expect(encodeBase64(opened.devicePrivateKey.expose())).toBe(
      encodeBase64(account.phone.keys.privateKey.expose()),
    );

    const cookie = collected.setCookie?.split(";")[0] ?? "";
    expect(
      (await call({ path: "groupMembership.list", cookie, deviceId: account.phone.deviceId }))
        .error,
    ).toBeNull();
    expect(
      (await call({ path: "viewerLink.upload", cookie, input: sealFor(account, request) })).error,
    ).toMatchObject({ code: "FORBIDDEN", message: "A web viewer can only read." });
  });

  test("gives a shared computer a 12-hour Viewer session and a cookie that ends with the browser", async () => {
    const account = await createAccount();
    const request = createViewerLinkRequest({ server });
    await upload(account, request);

    const collected = await collect({ ...request, sharedComputer: true });

    if (!collected.body.linked) throw new Error("The link wasn't collected.");
    const session = await prisma.session.findFirstOrThrow({
      where: { userId: account.userId, kind: "VIEWER" },
    });
    expect(session.expiresAt.getTime() - session.createdAt.getTime()).toBe(12 * 60 * 60_000);
    expect(new Date(collected.body.expiresAt).getTime()).toBe(session.expiresAt.getTime());
    expect(collected.sessionCookie).toBeDefined();
    expect(collected.sessionCookie).not.toMatch(/max-age|expires/i);
  });

  test("gives a computer that isn't shared the usual 30-day session and cookie", async () => {
    const account = await createAccount();
    const request = createViewerLinkRequest({ server });
    await upload(account, request);

    const collected = await collect({ ...request, sharedComputer: false });

    if (!collected.body.linked) throw new Error("The link wasn't collected.");
    const session = await prisma.session.findFirstOrThrow({
      where: { userId: account.userId, kind: "VIEWER" },
    });
    expect(session.expiresAt.getTime() - session.createdAt.getTime()).toBe(30 * 24 * 60 * 60_000);
    expect(collected.sessionCookie).toContain("Max-Age=2592000");
  });

  test("refuses a shared computer's Viewer session after 12 hours, however much it was used", async () => {
    const account = await createAccount();
    const request = createViewerLinkRequest({ server });
    await upload(account, request);
    const collected = await collect({ ...request, sharedComputer: true });
    const cookie = collected.sessionCookie?.split(";")[0] ?? "";
    const session = await prisma.session.findFirstOrThrow({
      where: { userId: account.userId, kind: "VIEWER" },
    });

    const twelveHoursLater = session.createdAt.getTime() + 12 * 60 * 60_000;
    setSystemTime(new Date(twelveHoursLater - 60_000));
    expect((await call({ path: "groupMembership.list", cookie })).error).toBeNull();
    expect(
      (await prisma.session.findUniqueOrThrow({ where: { id: session.id } })).expiresAt,
    ).toEqual(session.expiresAt);

    setSystemTime(new Date(twelveHoursLater + 60_000));
    expect((await call({ path: "groupMembership.list", cookie })).error).toMatchObject({
      code: "UNAUTHORIZED",
    });
  });

  test("hands the session over only once", async () => {
    const account = await createAccount();
    const request = createViewerLinkRequest({ server });
    await upload(account, request);

    expect((await collect(request)).body.linked).toBe(true);
    const second = await collect(request);

    expect(second.body).toEqual({ linked: false });
    expect(second.setCookie).toBeNull();
    expect(await viewerSessions(account.userId)).toHaveLength(1);
    expect(
      await prisma.viewerLink.findUniqueOrThrow({
        where: { id: request.linkId },
        select: { ciphertext: true, collectedAt: true, enc: true },
      }),
    ).toEqual({ ciphertext: null, collectedAt: expect.any(Date), enc: null });
  });

  test("hands the session over only once when two collects race", async () => {
    const account = await createAccount();
    const request = createViewerLinkRequest({ server });
    await upload(account, request);

    const results = await Promise.all(Array.from({ length: 5 }, () => collect(request)));

    expect(results.filter(({ body }) => body.linked)).toHaveLength(1);
    expect(await viewerSessions(account.userId)).toHaveLength(1);
  });

  test("refuses a wrong collect token and keeps the link for the right one", async () => {
    const account = await createAccount();
    const request = createViewerLinkRequest({ server });
    await upload(account, request);

    for (const collectToken of [
      createViewerLinkRequest({ server }).collectToken,
      hashViewerCollectToken(request.collectToken),
    ]) {
      const wrong = await collect({ collectToken, linkId: request.linkId });
      expect(wrong.body).toEqual({ linked: false });
      expect(wrong.setCookie).toBeNull();
    }
    expect(await viewerSessions(account.userId)).toEqual([]);

    expect((await collect(request)).body.linked).toBe(true);
  });

  test("says nothing is linked before the phone uploads", async () => {
    const request = createViewerLinkRequest({ server });

    expect(await collect(request)).toMatchObject({ body: { linked: false }, setCookie: null });
  });

  test("refuses to collect a link once it has expired", async () => {
    const account = await createAccount();
    const request = createViewerLinkRequest({ server });
    await upload(account, request);
    const link = await prisma.viewerLink.findUniqueOrThrow({ where: { id: request.linkId } });
    const [clock] = await prisma.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS now`;
    expect(link.expiresAt.getTime() - (clock?.now.getTime() ?? 0)).toBeGreaterThan(4 * 60_000);
    expect(link.expiresAt.getTime() - (clock?.now.getTime() ?? 0)).toBeLessThanOrEqual(5 * 60_000);
    await prisma.viewerLink.update({
      where: { id: request.linkId },
      data: { expiresAt: new Date((clock?.now.getTime() ?? 0) - 1000) },
    });

    expect(await collect(request)).toMatchObject({ body: { linked: false }, setCookie: null });
    expect(await viewerSessions(account.userId)).toEqual([]);
  });

  test("refuses an upload from a Pending or removed phone", async () => {
    const account = await createAccount();
    const pending = await createPhone({
      userId: account.userId,
      name: "New phone",
      activated: false,
    });
    const pendingRequest = createViewerLinkRequest({ server });

    expect((await upload(account, pendingRequest, pending)).error).toMatchObject({
      code: "FORBIDDEN",
    });

    const removed = await createPhone({ userId: account.userId, name: "Old phone" });
    await prisma.userDevice.update({
      where: { id: removed.deviceId },
      data: { revokedAt: new Date() },
    });
    const removedRequest = createViewerLinkRequest({ server });
    expect((await upload(account, removedRequest, removed)).error).not.toBeNull();

    expect(
      await prisma.viewerLink.findMany({
        where: { id: { in: [pendingRequest.linkId, removedRequest.linkId] } },
      }),
    ).toEqual([]);
  });

  test("refuses to collect once the phone that uploaded it has been removed", async () => {
    const account = await createAccount();
    const request = createViewerLinkRequest({ server });
    await upload(account, request);
    await prisma.userDevice.update({
      where: { id: account.phone.deviceId },
      data: { revokedAt: new Date() },
    });

    expect(await collect(request)).toMatchObject({ body: { linked: false }, setCookie: null });
    expect(await viewerSessions(account.userId)).toEqual([]);
  });

  const endings: {
    name: string;
    end: (account: Awaited<ReturnType<typeof createAccount>>) => Promise<unknown>;
  }[] = [
    {
      name: "the phone is removed",
      end: (account) =>
        call({
          path: "account.removeThisDevice",
          cookie: account.phone.cookie,
          deviceId: account.phone.deviceId,
        }),
    },
    {
      name: "the account signs out other sessions",
      end: (account) =>
        call({
          path: "account.signOutOtherSessions",
          cookie: account.phone.cookie,
          deviceId: account.phone.deviceId,
        }),
    },
    {
      name: "the recovery phrase is reset",
      end: (account) => {
        const historyKey = createHistoryKeyPair();
        const recoveryKey = deriveRecoveryKeyPair(generateRecoveryPhrase());
        return call({
          path: "accountRecovery.reset",
          cookie: account.phone.cookie,
          deviceId: account.phone.deviceId,
          input: {
            confirmReset: true,
            historyKey: {
              algorithm: historyKey.algorithm,
              escrow: sealHistoryKeyEscrow({
                historyPrivateKey: historyKey.privateKey,
                recoveryPrivateKey: recoveryKey.privateKey,
                userId: account.userId,
                version: 2,
              }),
              id: crypto.randomUUID(),
              publicKey: historyKey.publicKey,
              version: 2,
            },
            recoveryKey: {
              algorithm: recoveryKey.algorithm,
              derivationVersion: recoveryKey.derivationVersion,
              publicKey: recoveryKey.publicKey,
            },
          },
        });
      },
    },
    {
      name: "the password is changed",
      end: (account) =>
        auth.handler(
          new Request(`${authUrl}/change-password`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              cookie: account.phone.cookie,
              origin: server,
            },
            body: JSON.stringify({
              currentPassword: password,
              newPassword: "another-password-456",
              revokeOtherSessions: true,
            }),
          }),
        ),
    },
    {
      name: "the password is reset",
      end: async (account) => {
        const token = crypto.randomUUID();
        const context = await auth.$context;
        await context.internalAdapter.createVerificationValue({
          identifier: `reset-password:${token}`,
          value: account.userId,
          expiresAt: new Date(Date.now() + 5 * 60_000),
        });
        await auth.api.resetPassword({ body: { token, newPassword: "reset-password-789" } });
      },
    },
    {
      name: "the account is scheduled for deletion",
      end: (account) =>
        call({
          path: "account.requestDeletion",
          cookie: account.phone.cookie,
          deviceId: account.phone.deviceId,
          input: { password },
        }),
    },
  ];

  for (const { name, end } of endings) {
    test(`deletes the account's uncollected links when ${name}`, async () => {
      const account = await createAccount();
      const stranger = await createAccount();
      const request = createViewerLinkRequest({ server });
      const strangerRequest = createViewerLinkRequest({ server });
      expect((await upload(account, request)).error).toBeNull();
      expect((await upload(stranger, strangerRequest)).error).toBeNull();

      const ended = await end(account);

      if (ended instanceof Response) expect(ended.status).toBe(200);
      else if (ended) expect(ended).toMatchObject({ error: null });
      expect(await prisma.viewerLink.findUnique({ where: { id: request.linkId } })).toBeNull();
      expect(await collect(request)).toMatchObject({ body: { linked: false }, setCookie: null });
      expect(await viewerSessions(account.userId)).toEqual([]);
      expect(
        await prisma.viewerLink.findUnique({ where: { id: strangerRequest.linkId } }),
      ).not.toBeNull();
    });

    test(`keeps the account's collected links until they expire when ${name}`, async () => {
      const account = await createAccount();
      const request = createViewerLinkRequest({ server });
      expect((await upload(account, request)).error).toBeNull();
      expect((await collect(request)).body.linked).toBe(true);

      await end(account);

      expect(
        await prisma.viewerLink.findUnique({
          where: { id: request.linkId },
          select: { ciphertext: true, collectedAt: true },
        }),
      ).toEqual({ ciphertext: null, collectedAt: expect.any(Date) });
    });
  }

  test("never links a web viewer while the account is scheduled for deletion", async () => {
    const account = await createAccount();
    const request = createViewerLinkRequest({ server });
    await upload(account, request);
    const deletionDate = new Date(Date.now() + 24 * 60 * 60_000);
    await prisma.user.update({
      where: { id: account.userId },
      data: { pendingDeletion: true, deletionDate },
    });

    expect(await collect(request)).toMatchObject({ body: { linked: false }, setCookie: null });
    await expect(
      createViewerSession({ userId: account.userId, deviceId: account.phone.deviceId }),
    ).rejects.toThrow();

    expect(await viewerSessions(account.userId)).toEqual([]);
    expect(
      await prisma.user.findUniqueOrThrow({
        where: { id: account.userId },
        select: { pendingDeletion: true, deletionDate: true, deletionCancellationPending: true },
      }),
    ).toEqual({ pendingDeletion: true, deletionDate, deletionCancellationPending: false });
  });

  test("answers the same phone sending the same link again while it waits, without a second row", async () => {
    const account = await createAccount();
    const request = createViewerLinkRequest({ server });
    const input = sealFor(account, request);
    const send = () =>
      call({
        path: "viewerLink.upload",
        cookie: account.phone.cookie,
        deviceId: account.phone.deviceId,
        input,
      });
    const first = await send();
    const second = await send();

    expect(first).toMatchObject({ error: null, data: { outcome: "pending" } });
    expect(second).toEqual(first);
    expect(await prisma.viewerLink.count({ where: { id: request.linkId } })).toBe(1);
    expect((await collect(request)).body.linked).toBe(true);
    expect((await collect(request)).body).toEqual({ linked: false });
    expect(await viewerSessions(account.userId)).toHaveLength(1);
  });

  test("tells the same phone a collected link is linked and never makes it collectable again", async () => {
    const account = await createAccount();
    const request = createViewerLinkRequest({ server });
    const input = sealFor(account, request);
    expect((await upload(account, request)).error).toBeNull();
    expect((await collect(request)).body.linked).toBe(true);

    const again = await call({
      path: "viewerLink.upload",
      cookie: account.phone.cookie,
      deviceId: account.phone.deviceId,
      input,
    });

    expect(again).toMatchObject({ error: null, data: { outcome: "linked" } });
    expect(
      await prisma.viewerLink.findUniqueOrThrow({
        where: { id: request.linkId },
        select: { ciphertext: true, enc: true },
      }),
    ).toEqual({ ciphertext: null, enc: null });
    expect(await collect(request)).toMatchObject({ body: { linked: false }, setCookie: null });
    expect(await viewerSessions(account.userId)).toHaveLength(1);
  });

  test("refuses the same link from another phone, account or collect token, waiting or collected", async () => {
    for (const collected of [false, true]) {
      const account = await createAccount();
      const tablet = await createPhone({ userId: account.userId, name: "Sam’s tablet" });
      const stranger = await createAccount();
      const request = createViewerLinkRequest({ server });
      await upload(account, request);
      if (collected) expect((await collect(request)).body.linked).toBe(true);
      const conflict = {
        code: "CONFLICT",
        message: "This code has already been used. Scan the new code in the web viewer.",
      };

      expect((await upload(account, request, tablet)).error).toEqual(conflict);
      expect((await upload(stranger, request)).error).toEqual(conflict);
      expect(
        (
          await call({
            path: "viewerLink.upload",
            cookie: account.phone.cookie,
            deviceId: account.phone.deviceId,
            input: {
              ...sealFor(account, request),
              collectTokenHash: hashViewerCollectToken(
                createViewerLinkRequest({ server }).collectToken,
              ),
            },
          })
        ).error,
      ).toEqual(conflict);
      expect(
        await prisma.viewerLink.findUniqueOrThrow({
          where: { id: request.linkId },
          select: { deviceId: true, collectedAt: true },
        }),
      ).toEqual({
        deviceId: account.phone.deviceId,
        collectedAt: collected ? expect.any(Date) : null,
      });
    }
  });

  test("counts only uncollected links towards the 10 waiting", async () => {
    const account = await createAccount();
    const now = await readDatabaseTime(prisma);
    await prisma.viewerLink.createMany({
      data: Array.from({ length: 12 }, () => ({
        collectTokenHash: "hash",
        collectedAt: now,
        deviceId: account.phone.deviceId,
        expiresAt: new Date(now.getTime() + 4 * 60_000),
        id: crypto.randomUUID(),
      })),
    });
    const request = createViewerLinkRequest({ server });

    expect((await upload(account, request)).error).toBeNull();
    expect((await collect(request)).body.linked).toBe(true);
  });

  test("keeps at most 10 uncollected links per account and drops expired ones on upload", async () => {
    const account = await createAccount();
    const tablet = await createPhone({ userId: account.userId, name: "Sam’s tablet" });
    const now = await readDatabaseTime(prisma);
    const waiting = Array.from({ length: 10 }, (_, index) => {
      const request = createViewerLinkRequest({ server });
      const { collectTokenHash, linkId, ...sealed } = sealFor(account, request);
      return {
        ...sealed,
        collectTokenHash,
        deviceId: index < 5 ? account.phone.deviceId : tablet.deviceId,
        expiresAt: new Date(now.getTime() + 4 * 60_000),
        id: linkId,
      };
    });
    await prisma.viewerLink.createMany({ data: waiting });
    const stranger = await createAccount();
    const strangerRequest = createViewerLinkRequest({ server });
    const refusedRequest = createViewerLinkRequest({ server });

    expect((await upload(account, refusedRequest)).error).toEqual({
      code: "TOO_MANY_REQUESTS",
      message: "Too many web viewer codes are waiting to be used. Try again in a few minutes.",
    });
    expect((await upload(stranger, strangerRequest)).error).toBeNull();
    expect(await prisma.viewerLink.count({ where: { device: { userId: account.userId } } })).toBe(
      10,
    );

    await prisma.viewerLink.update({
      where: { id: waiting[0]?.id },
      data: { expiresAt: new Date(now.getTime() - 1000) },
    });
    const request = createViewerLinkRequest({ server });

    expect((await upload(account, request)).error).toBeNull();
    expect(await prisma.viewerLink.findUnique({ where: { id: waiting[0]?.id } })).toBeNull();
    expect(await prisma.viewerLink.count({ where: { device: { userId: account.userId } } })).toBe(
      10,
    );
    expect((await collect(request)).body.linked).toBe(true);
  });

  test("never stores the keys in the clear, the secret or the collect token", async () => {
    const account = await createAccount();
    const request = createViewerLinkRequest({ server });
    await upload(account, request);

    const stored = JSON.stringify(
      await prisma.viewerLink.findUniqueOrThrow({ where: { id: request.linkId } }),
    );
    const forms = (bytes: Uint8Array) => [
      Buffer.from(bytes).toString("base64"),
      Buffer.from(bytes).toString("base64url"),
      Buffer.from(bytes).toString("hex"),
    ];
    for (const secret of [
      request.secret,
      Buffer.from(request.collectToken, "base64url"),
      account.phone.keys.privateKey.expose(),
      account.historyKey.privateKey.expose(),
    ]) {
      for (const form of forms(secret)) expect(stored).not.toContain(form);
    }
    expect(stored).toContain(hashViewerCollectToken(request.collectToken));
  });

  test("sends a New sign-in alert naming the browser and the phone, following its switch", async () => {
    const account = await createAccount();
    const otherPhone = await createPhone({ userId: account.userId, name: "Sam’s tablet" });
    const link = async () => {
      const request = createViewerLinkRequest({ server });
      await upload(account, request);
      await collect(request);
    };
    const notices = () =>
      prisma.accountNotice.findMany({
        where: { userId: account.userId, type: "WEB_VIEWER_LINKED" },
        select: { deviceModel: true, deviceName: true, excludeDeviceId: true },
      });

    await link();

    expect(sent).toEqual([
      {
        userId: account.userId,
        alert: {
          type: "viewer-linked",
          browser: "Chrome on Windows",
          linkedBy: { model: "Pixel 9", name: "Sam’s Pixel", platform: "android" },
        },
      },
    ]);
    expect(await notices()).toEqual([
      {
        deviceModel: "Chrome on Windows",
        deviceName: "Sam’s Pixel",
        excludeDeviceId: account.phone.deviceId,
      },
    ]);
    expect(otherPhone.deviceId).not.toBe(account.phone.deviceId);

    await prisma.notificationSetting.create({
      data: { userId: account.userId, type: "NEW_SIGN_IN", email: false, phone: false },
    });
    sent.length = 0;
    await link();

    expect(sent).toEqual([]);
    expect(await notices()).toHaveLength(1);
    expect(await viewerSessions(account.userId)).toHaveLength(2);
  });

  test("lets a signed-out web viewer link again and drops its old session", async () => {
    const account = await createAccount();
    const old = await createViewerSession({
      userId: account.userId,
      deviceId: account.phone.deviceId,
    });
    await prisma.session.update({ where: { id: old.id }, data: { deviceId: null } });
    const request = createViewerLinkRequest({ server });
    await upload(account, request);

    const collected = await collect({ ...request, cookie: old.cookie });

    expect(collected.body.linked).toBe(true);
    const sessions = await viewerSessions(account.userId);
    expect(sessions.map(({ id }) => id)).not.toContain(old.id);
    expect(sessions).toHaveLength(1);
  });

  test("lets only VIEWER_ORIGIN collect and sign out while the browser holds a cookie", async () => {
    const account = await createAccount();
    const old = await createViewerSession({
      userId: account.userId,
      deviceId: account.phone.deviceId,
    });
    await prisma.session.update({ where: { id: old.id }, data: { deviceId: null } });
    const request = createViewerLinkRequest({ server });
    await upload(account, request);

    const fromElsewhere = await collect({
      ...request,
      cookie: old.cookie,
      origin: "https://evil.example.com",
    });
    expect(fromElsewhere.status).toBe(403);
    expect(fromElsewhere.setCookie).toBeNull();

    const fromViewer = await collect({ ...request, cookie: old.cookie, origin: viewerOrigin });
    expect(fromViewer.body.linked).toBe(true);
    const [linked] = await viewerSessions(account.userId);
    const cookie = fromViewer.setCookie?.split(";")[0] ?? "";

    const refused = await signOut({
      handler: viewerAuth.handler,
      cookie,
      origin: "https://evil.example.com",
    });
    expect(refused.status).toBe(403);
    const unsetOrigin = await signOut({ handler: auth.handler, cookie, origin: viewerOrigin });
    expect(unsetOrigin.status).toBe(403);
    expect(await viewerSessions(account.userId)).toHaveLength(1);

    const signedOut = await signOut({ handler: viewerAuth.handler, cookie, origin: viewerOrigin });
    expect(signedOut.status).toBe(200);
    expect(await prisma.session.findUnique({ where: { id: linked?.id } })).toBeNull();
  });

  test("lists the account's live web viewers on every phone, without ended ones", async () => {
    const account = await createAccount();
    const tablet = await createPhone({ userId: account.userId, name: "Sam’s tablet" });
    const request = createViewerLinkRequest({ server });
    await upload(account, request);
    const collected = await collect(request);
    const linked = await prisma.session.findFirstOrThrow({
      where: { userId: account.userId, kind: "VIEWER" },
    });
    const ended = await createViewerSession({
      userId: account.userId,
      deviceId: account.phone.deviceId,
    });
    await prisma.session.update({ where: { id: ended.id }, data: { deviceId: null } });
    const expired = await createViewerSession({
      userId: account.userId,
      deviceId: account.phone.deviceId,
    });
    await prisma.session.update({
      where: { id: expired.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    const oldPhone = await createPhone({ userId: account.userId, name: "Old phone" });
    await createViewerSession({ userId: account.userId, deviceId: oldPhone.deviceId });
    await prisma.userDevice.update({
      where: { id: oldPhone.deviceId },
      data: { revokedAt: new Date() },
    });
    const stranger = await createAccount();
    await createViewerSession({ userId: stranger.userId, deviceId: stranger.phone.deviceId });

    const fromPhone = await call({
      path: "viewerLink.list",
      cookie: account.phone.cookie,
      deviceId: account.phone.deviceId,
    });
    const fromTablet = await call({
      path: "viewerLink.list",
      cookie: tablet.cookie,
      deviceId: tablet.deviceId,
    });

    expect(collected.body.linked).toBe(true);
    expect(fromPhone.data).toEqual([
      {
        id: linked.id,
        browser: "Chrome on Windows",
        linkedAt: linked.createdAt.toISOString(),
        lastUsedAt: linked.createdAt.toISOString(),
        linkedBy: { name: "Sam’s Pixel", isCurrent: true },
      },
    ]);
    expect(fromTablet.data).toEqual([
      expect.objectContaining({
        id: linked.id,
        linkedBy: { name: "Sam’s Pixel", isCurrent: false },
      }),
    ]);
  });

  test("shows when a web viewer was last used", async () => {
    const account = await createAccount();
    const viewer = await createViewerSession({
      userId: account.userId,
      deviceId: account.phone.deviceId,
    });
    const lastUsedAt = new Date(Date.now() - 5 * 60_000);
    await prisma.session.update({ where: { id: viewer.id }, data: { lastUsedAt } });

    const listed = await call({
      path: "viewerLink.list",
      cookie: account.phone.cookie,
      deviceId: account.phone.deviceId,
    });

    expect(listed.data).toEqual([
      expect.objectContaining({ id: viewer.id, lastUsedAt: lastUsedAt.toISOString() }),
    ]);
  });

  test("Sign out other sessions counts live web viewers but not ended ones, and deletes both", async () => {
    const account = await createAccount();
    await prisma.session.deleteMany({
      where: { userId: account.userId, id: { not: account.phone.sessionId } },
    });
    await createViewerSession({ userId: account.userId, deviceId: account.phone.deviceId });
    const ended = await createViewerSession({
      userId: account.userId,
      deviceId: account.phone.deviceId,
    });
    await prisma.session.update({ where: { id: ended.id }, data: { deviceId: null } });

    const signedOut = await call({
      path: "account.signOutOtherSessions",
      cookie: account.phone.cookie,
      deviceId: account.phone.deviceId,
    });

    expect(signedOut.data).toEqual({ signedOut: 1 });
    expect(await viewerSessions(account.userId)).toEqual([]);
  });

  test("Sign out other sessions judges expiry by the database clock", async () => {
    const account = await createAccount();
    await prisma.session.deleteMany({
      where: { userId: account.userId, id: { not: account.phone.sessionId } },
    });
    const expired = await createViewerSession({
      userId: account.userId,
      deviceId: account.phone.deviceId,
    });
    await prisma.session.update({
      where: { id: expired.id },
      data: { expiresAt: new Date((await readDatabaseTime(prisma)).getTime() - 60_000) },
    });
    setSystemTime(new Date(Date.now() - 24 * 60 * 60_000));

    const signedOut = await call({
      path: "account.signOutOtherSessions",
      cookie: account.phone.cookie,
      deviceId: account.phone.deviceId,
    });

    expect(signedOut.data).toEqual({ signedOut: 0 });
    expect(await viewerSessions(account.userId)).toEqual([]);
  });

  test("signing a web viewer out from a phone ends its session at once", async () => {
    const account = await createAccount();
    const request = createViewerLinkRequest({ server });
    await upload(account, request);
    const collected = await collect(request);
    const cookie = collected.setCookie?.split(";")[0] ?? "";
    const session = await prisma.session.findFirstOrThrow({
      where: { userId: account.userId, kind: "VIEWER" },
    });
    expect(
      (await call({ path: "groupMembership.list", cookie, deviceId: account.phone.deviceId }))
        .error,
    ).toBeNull();

    const signedOut = await call({
      path: "viewerLink.signOut",
      cookie: account.phone.cookie,
      deviceId: account.phone.deviceId,
      input: { sessionId: session.id },
    });

    expect(signedOut.error).toBeNull();
    expect(await viewerSessions(account.userId)).toEqual([]);
    expect(
      (
        await call({
          path: "viewerLink.list",
          cookie: account.phone.cookie,
          deviceId: account.phone.deviceId,
        })
      ).data,
    ).toEqual([]);
    expect(
      (await call({ path: "groupMembership.list", cookie, deviceId: account.phone.deviceId }))
        .error,
    ).toMatchObject({ code: "UNAUTHORIZED" });
  });

  test("can't sign out another account's web viewer or a phone session", async () => {
    const account = await createAccount();
    const stranger = await createAccount();
    const viewer = await createViewerSession({
      userId: stranger.userId,
      deviceId: stranger.phone.deviceId,
    });

    for (const sessionId of [viewer.id, stranger.phone.sessionId, account.phone.sessionId]) {
      await call({
        path: "viewerLink.signOut",
        cookie: account.phone.cookie,
        deviceId: account.phone.deviceId,
        input: { sessionId },
      });
    }

    expect(await viewerSessions(stranger.userId)).toHaveLength(1);
    expect(
      await prisma.session.count({
        where: { id: { in: [stranger.phone.sessionId, account.phone.sessionId] } },
      }),
    ).toBe(2);
  });

  test("a web viewer can't list or sign out web viewers", async () => {
    const account = await createAccount();
    const viewer = await createViewerSession({
      userId: account.userId,
      deviceId: account.phone.deviceId,
    });

    expect((await call({ path: "viewerLink.list", cookie: viewer.cookie })).error).toMatchObject({
      code: "FORBIDDEN",
    });
    expect(
      (
        await call({
          path: "viewerLink.signOut",
          cookie: viewer.cookie,
          input: { sessionId: viewer.id },
        })
      ).error,
    ).toMatchObject({ code: "FORBIDDEN" });
    expect(await viewerSessions(account.userId)).toHaveLength(1);
  });
});
