import {
  apiCompatibilityLevelHeader,
  deviceIdHeader,
  minClientApiCompatibilityLevelHeader,
} from "@openbeacon/shared";
import { Hono } from "hono";
import { except } from "hono/combine";
import { cors } from "hono/cors";
import { env } from "./env.ts";
import { apiCompatibility } from "./helpers/apiCompatibility.ts";
import healthRouter from "./routes/health.ts";
import authRouter from "./routes/auth.ts";
import trpcRouter from "./routes/trpc.ts";
import type { AppEnv } from "./types/AppEnv.ts";

export const app = new Hono<AppEnv>();

const feedbackPath = "/api/trpc/feedback.submit";

if (!env.SELF_HOSTED) {
  app.use(
    feedbackPath,
    cors({
      origin: "*",
      allowMethods: ["POST"],
      allowHeaders: ["content-type", apiCompatibilityLevelHeader],
      maxAge: 7200,
    }),
  );
}
if (env.VIEWER_ORIGIN) {
  app.use(
    "*",
    except(
      feedbackPath,
      cors({
        origin: env.VIEWER_ORIGIN,
        credentials: true,
        allowMethods: ["GET", "POST"],
        allowHeaders: ["content-type", deviceIdHeader, apiCompatibilityLevelHeader],
        exposeHeaders: [apiCompatibilityLevelHeader, minClientApiCompatibilityLevelHeader],
        maxAge: 7200,
      }),
    ),
  );
}
app.route("/", healthRouter);
app.use("/api/*", async (c, next) => {
  await next();
  c.header("Cache-Control", "no-store");
});
app.use("/api/*", apiCompatibility);
app.route("/api", authRouter);
app.route("/api", trpcRouter);
