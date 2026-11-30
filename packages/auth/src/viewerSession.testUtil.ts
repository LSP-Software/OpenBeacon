import { SessionKind } from "@openbeacon/database";
import { makeSignature } from "better-auth/crypto";
import { auth } from "./index.ts";

export const createViewerSession = async ({
  userId,
  deviceId,
}: {
  userId: string;
  deviceId: string;
}) => {
  const context = await auth.$context;
  const session = await context.internalAdapter.createSession(
    userId,
    false,
    { kind: SessionKind.VIEWER, deviceId },
    true,
  );
  const signed = `${session.token}.${await makeSignature(session.token, context.secret)}`;
  return {
    id: session.id,
    cookie: `${context.authCookies.sessionToken.name}=${encodeURIComponent(signed)}`,
  };
};
