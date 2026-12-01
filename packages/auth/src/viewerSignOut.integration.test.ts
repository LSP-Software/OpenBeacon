import { afterAll, describe, expect, test } from "bun:test";
import { prisma } from "@openbeacon/database";
import { auth } from "./index.ts";
import { createViewerSession } from "./viewerSession.testUtil.ts";

const email = `viewer-sign-out-${crypto.randomUUID()}@example.test`;

describe.skipIf(process.env["OPENBEACON_INTEGRATION"] !== "1")(
  "a web viewer signing out as its tab closes",
  () => {
    afterAll(async () => {
      await prisma.user.deleteMany({ where: { email } });
      await prisma.$disconnect();
    });

    const viewerSession = async () => {
      const user =
        (await prisma.user.findUnique({ where: { email } })) ??
        (
          await auth.api.signUpEmail({
            body: { email, password: "testing-password-123", name: "Sam" },
          })
        ).user;
      const device = await prisma.userDevice.create({
        data: {
          activatedAt: new Date(),
          icon: "phone",
          id: `viewer-sign-out-${crypto.randomUUID()}`,
          name: "Sam's phone",
          publicKey: "viewer-sign-out-public-key",
          publicKeyAlgorithm: "X25519",
          userId: user.id,
        },
      });
      return createViewerSession({ userId: user.id, deviceId: device.id });
    };

    const closeTabSignOut = ({
      cookie,
      origin,
      site,
    }: {
      cookie: string;
      origin: string;
      site: "same-origin" | "same-site";
    }) => {
      const server = new URL(process.env["BETTER_AUTH_URL"] ?? "").origin;
      return auth.handler(
        new Request(`${server}/api/auth/sign-out`, {
          method: "POST",
          headers: {
            cookie,
            origin,
            ...(origin === "null" ? {} : { referer: `${origin}/` }),
            "sec-fetch-dest": "empty",
            "sec-fetch-mode": "no-cors",
            "sec-fetch-site": site,
          },
        }),
      );
    };

    test("a bodyless no-cors request that keeps the page's origin ends the Viewer session", async () => {
      const session = await viewerSession();

      const response = await closeTabSignOut({
        cookie: session.cookie,
        origin: new URL(process.env["BETTER_AUTH_URL"] ?? "").origin,
        site: "same-origin",
      });

      expect(response.status).toBe(200);
      expect(await prisma.session.findUnique({ where: { id: session.id } })).toBeNull();
    });

    test("a sign-out with a null origin from another host is still refused", async () => {
      const session = await viewerSession();

      const response = await closeTabSignOut({
        cookie: session.cookie,
        origin: "null",
        site: "same-site",
      });

      expect(response.status).toBe(403);
      expect(await prisma.session.findUnique({ where: { id: session.id } })).not.toBeNull();
    });
  },
);
