import { announcementSchema } from "@openbeacon/schemas";
import {
  apiCompatibilityLevel,
  apiCompatibilityLevelHeader,
  minClientApiCompatibilityLevelHeader,
  minServerApiCompatibilityLevel,
  parseApiCompatibilityLevel,
  tryCatch,
} from "@openbeacon/shared";
import { z } from "zod";

export const healthAnnouncementsSchema = z
  .array(announcementSchema.nullable().catch(null))
  .optional()
  .catch(undefined)
  .transform((announcements) =>
    (announcements ?? []).filter((announcement) => announcement !== null).slice(0, 20),
  );

export const apiCompatibilityProblemSchema = z.enum(["appTooOld", "serverTooOld", "outOfSync"]);

export type ApiCompatibilityProblem = z.infer<typeof apiCompatibilityProblemSchema>;

const appLevels = { apiCompatibilityLevel, minServerApiCompatibilityLevel };

export const decideApiCompatibility = ({
  app = appLevels,
  server,
}: {
  app?: typeof appLevels;
  server: { apiCompatibilityLevel: number; minClientApiCompatibilityLevel: number };
}): "appTooOld" | "serverTooOld" | "ok" => {
  if (app.apiCompatibilityLevel < server.minClientApiCompatibilityLevel) return "appTooOld";
  if (server.apiCompatibilityLevel < app.minServerApiCompatibilityLevel) return "serverTooOld";
  return "ok";
};

export const decideUnknownProcedure = ({
  appLevel = apiCompatibilityLevel,
  serverLevel,
}: {
  appLevel?: number;
  serverLevel: number;
}): ApiCompatibilityProblem => {
  if (appLevel > serverLevel) return "serverTooOld";
  if (appLevel < serverLevel) return "appTooOld";
  return "outOfSync";
};

const levelSchema = z.number().int().nonnegative();

const messageSchema = z
  .string()
  .max(280)
  .optional()
  .catch(undefined)
  .transform((message) => message ?? null);

const clientTooOldSchema = z.object({
  code: z.literal("CLIENT_TOO_OLD"),
  minClientApiCompatibilityLevel: levelSchema,
  message: messageSchema,
});

const unknownProcedureSchema = z.object({
  code: z.literal("UNKNOWN_PROCEDURE"),
  apiCompatibilityLevel: levelSchema,
});

const healthSchema = z.union([
  z.object({
    version: z.string(),
    apiCompatibilityLevel: levelSchema,
    minClientApiCompatibilityLevel: levelSchema,
    message: messageSchema,
    announcements: healthAnnouncementsSchema,
    viewerUrl: z
      .url({ protocol: /^https?$/ })
      .nullable()
      .optional()
      .catch(null),
  }),
  z
    .object({
      status: z.literal("ok"),
      version: z.string(),
      apiCompatibilityLevel: z.never().optional(),
      minClientApiCompatibilityLevel: z.never().optional(),
    })
    .transform(({ version }) => ({
      version,
      apiCompatibilityLevel: 0,
      minClientApiCompatibilityLevel: 0,
      message: null,
      announcements: [],
      viewerUrl: null,
    })),
]);

const readJson = async (response: Response) => {
  const body = await tryCatch<unknown>(response.clone().json());
  return body.error ? null : body.data;
};

export const readApiCompatibilityResponse = async (
  response: Response,
): Promise<{
  verdict: ApiCompatibilityProblem | "ok" | null;
  message?: string | null;
  sticky: boolean;
}> => {
  if (response.status === 426) {
    const body = clientTooOldSchema.safeParse(await readJson(response));
    if (!body.success) return { verdict: null, sticky: false };
    return {
      verdict:
        apiCompatibilityLevel < body.data.minClientApiCompatibilityLevel
          ? "appTooOld"
          : "outOfSync",
      message: body.data.message,
      sticky: true,
    };
  }
  if (response.status === 404) {
    const body = unknownProcedureSchema.safeParse(await readJson(response));
    if (body.success) {
      return {
        verdict: decideUnknownProcedure({ serverLevel: body.data.apiCompatibilityLevel }),
        sticky: true,
      };
    }
  }
  const serverLevel = parseApiCompatibilityLevel(response.headers.get(apiCompatibilityLevelHeader));
  const minClientLevel = parseApiCompatibilityLevel(
    response.headers.get(minClientApiCompatibilityLevelHeader),
  );
  if (serverLevel === null || minClientLevel === null) return { verdict: null, sticky: false };
  return {
    verdict: decideApiCompatibility({
      server: {
        apiCompatibilityLevel: serverLevel,
        minClientApiCompatibilityLevel: minClientLevel,
      },
    }),
    sticky: false,
  };
};

export const checkServerCompatibility = async (serverUrl: string) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  const response = await tryCatch(
    fetch(`${serverUrl}/health`, { signal: controller.signal, credentials: "omit" }),
  );
  const body = response.error || !response.data.ok ? null : await readJson(response.data);
  clearTimeout(timer);
  const health = healthSchema.safeParse(body);
  if (!health.success) {
    return {
      verdict: null,
      serverVersion: null,
      announcements: null,
      problem: controller.signal.aborted
        ? ({ kind: "timeout" } as const)
        : response.error
          ? ({ kind: "unreachable" } as const)
          : response.data.ok
            ? ({ kind: "notOpenBeacon" } as const)
            : ({ kind: "httpStatus", status: response.data.status } as const),
    };
  }
  return {
    verdict: decideApiCompatibility({ server: health.data }),
    serverVersion: health.data.version,
    message: health.data.message,
    announcements: health.data.announcements,
    viewerUrl: health.data.viewerUrl ?? null,
  };
};

export const withApiCompatibilityHeader = (init?: RequestInit): RequestInit => {
  const headers = new Headers(init?.headers);
  headers.set(apiCompatibilityLevelHeader, String(apiCompatibilityLevel));
  return { ...init, headers };
};
