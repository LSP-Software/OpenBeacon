import {
  createViewerLinkRequest,
  encodeBase64,
  openViewerLinkHandover,
} from "@openbeacon/encryption";
import { tryCatch } from "@openbeacon/shared";
import { z } from "zod";
import { viewerFetch } from "./api.ts";
import type { ViewerCompatibility } from "./compatibility.ts";
import type { ViewerKeys } from "./keyStore.ts";

export const CODE_LIFETIME_MS = 5 * 60_000;

const collectResponseSchema = z.discriminatedUnion("linked", [
  z.object({ linked: z.literal(false) }),
  z.object({
    linked: z.literal(true),
    ciphertext: z.string(),
    currentHistoryKeyVersion: z.number().int().nullable(),
    deviceId: z.string(),
    deviceName: z.string().nullable().catch(null),
    devicePublicKey: z.string(),
    enc: z.string(),
    expiresAt: z.iso.datetime(),
    historyKeys: z.array(z.object({ publicKey: z.string(), version: z.number().int() })),
    userId: z.string(),
  }),
]);

export type LinkRequest = ReturnType<typeof createViewerLinkRequest> & { createdAt: number };

export const newLinkRequest = (server: string): LinkRequest => ({
  ...createViewerLinkRequest({ server }),
  createdAt: Date.now(),
});

export const collectLink = async ({
  onCompatibility,
  request,
  server,
  sharedComputer,
}: {
  onCompatibility: (state: Exclude<ViewerCompatibility, "ok">) => void;
  request: LinkRequest;
  server: string;
  sharedComputer: boolean;
}): Promise<ViewerKeys | null> => {
  const response = await tryCatch(
    viewerFetch(
      `${server}/api/auth/viewer-link/collect`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          collectToken: request.collectToken,
          linkId: request.linkId,
          sharedComputer,
        }),
        signal: AbortSignal.timeout(15_000),
      },
      onCompatibility,
    ),
  );
  if (response.error || !response.data.ok) return null;
  const body = collectResponseSchema.parse(await response.data.json());
  if (!body.linked) return null;
  const opened = openViewerLinkHandover({
    currentHistoryKeyVersion: body.currentHistoryKeyVersion ?? 0,
    deviceId: body.deviceId,
    devicePublicKey: body.devicePublicKey,
    linkId: request.linkId,
    publishedHistoryKeys: body.historyKeys,
    sealed: body,
    secret: request.secret,
    userId: body.userId,
    viewerPrivateKey: request.privateKey,
  });
  return {
    deviceId: body.deviceId,
    devicePrivateKey: encodeBase64(opened.devicePrivateKey.expose()),
    devicePublicKey: body.devicePublicKey,
    expiresAt: new Date(body.expiresAt).toISOString(),
    historyKeys: opened.historyKeys.map(({ privateKey, version }) => ({
      privateKey: encodeBase64(privateKey.expose()),
      version,
    })),
    linkId: request.linkId,
    linkedAt: new Date().toISOString(),
    phoneName: body.deviceName,
    server,
    sharedComputer,
    userId: body.userId,
  };
};
