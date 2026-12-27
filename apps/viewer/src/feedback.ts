import type { AppRouter } from "@openbeacon/api";
import { withApiCompatibilityHeader } from "@openbeacon/client-core/apiCompatibility.ts";
import { FeedbackSource } from "@openbeacon/schemas";
import { hostedApiUrl } from "@openbeacon/shared";
import { createTRPCClient, httpLink } from "@trpc/client";
import superjson from "superjson";

export const sendFeedback = ({
  email,
  message,
  server = hostedApiUrl,
  serverVersion,
}: {
  email: string | undefined;
  message: string;
  server?: string | undefined;
  serverVersion: string | undefined;
}) =>
  createTRPCClient<AppRouter>({
    links: [
      httpLink({
        transformer: superjson,
        url: `${server}/api/trpc`,
        fetch: (url, options) =>
          fetch(
            url,
            withApiCompatibilityHeader({
              ...(options as RequestInit),
              credentials: "omit",
              signal: AbortSignal.timeout(15_000),
            }),
          ),
      }),
    ],
  }).feedback.submit.mutate({ email, message, serverVersion, source: FeedbackSource.WEB_VIEWER });
