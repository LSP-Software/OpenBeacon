import type { AppRouter } from "@openbeacon/api";
import {
  readApiCompatibilityResponse,
  withApiCompatibilityHeader,
} from "@openbeacon/client-core/apiCompatibility.ts";
import { deviceIdHeader } from "@openbeacon/shared";
import { createTRPCClient, httpBatchLink } from "@trpc/client";
import superjson from "superjson";
import { type ViewerCompatibility, viewerCompatibility } from "./compatibility.ts";

export const viewerFetch = async (
  url: string,
  init: RequestInit,
  onCompatibility: (state: Exclude<ViewerCompatibility, "ok">) => void,
) => {
  const response = await fetch(url, {
    ...withApiCompatibilityHeader(init),
    credentials: "include",
  });
  const state = viewerCompatibility((await readApiCompatibilityResponse(response)).verdict);
  if (state && state !== "ok") onCompatibility(state);
  return response;
};

export const createApi = ({
  deviceId,
  onCompatibility,
  server,
}: {
  deviceId: string;
  onCompatibility: (state: Exclude<ViewerCompatibility, "ok">) => void;
  server: string;
}) =>
  createTRPCClient<AppRouter>({
    links: [
      httpBatchLink({
        transformer: superjson,
        url: `${server}/api/trpc`,
        maxURLLength: 6000,
        maxItems: 20,
        headers: { [deviceIdHeader]: deviceId },
        fetch: (url, options) =>
          viewerFetch(
            String(url),
            {
              ...(options?.method ? { method: options.method } : {}),
              ...(options?.body ? { body: options.body as BodyInit } : {}),
              ...(options?.headers ? { headers: options.headers as HeadersInit } : {}),
              signal: options?.signal ?? null,
            },
            onCompatibility,
          ),
      }),
    ],
  });

export type ViewerApi = ReturnType<typeof createApi>;

export const signOutViewerSession = (server: string) =>
  fetch(`${server}/api/auth/sign-out`, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: "{}",
    keepalive: true,
    signal: AbortSignal.timeout(15_000),
  });

export const signOutViewerSessionOnClose = (server: string) =>
  fetch(`${server}/api/auth/sign-out`, {
    method: "POST",
    mode: "no-cors",
    credentials: "include",
    keepalive: true,
    referrerPolicy: "strict-origin",
  });
