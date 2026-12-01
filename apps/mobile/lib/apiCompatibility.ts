import {
  type ApiCompatibilityProblem,
  apiCompatibilityProblemSchema,
  checkServerCompatibility,
  readApiCompatibilityResponse,
  withApiCompatibilityHeader,
} from "@openbeacon/client-core/apiCompatibility.ts";
import { apiCompatibilityLevel } from "@openbeacon/shared";
import { useSyncExternalStore } from "react";
import { z } from "zod";
import { saveAnnouncements } from "./announcements.ts";
import { getBaseUrl } from "./currentServer.ts";
import { storage } from "./storage.ts";
import { appVersion } from "./versions.ts";

const storageKey = "api_compatibility";

const savedSchema = z.object({
  serverUrl: z.string(),
  appLevel: z.number(),
  appVersion: z.string(),
  problem: apiCompatibilityProblemSchema,
  serverVersion: z.string().nullable(),
  message: z.string().max(280).nullable().catch(null),
  sticky: z.boolean(),
  notified: z.boolean(),
});

type ApiCompatibilityState = Omit<
  z.infer<typeof savedSchema>,
  "serverUrl" | "appLevel" | "appVersion"
>;

const loadSaved = (): ApiCompatibilityState | null => {
  const raw = storage.getString(storageKey);
  if (raw === undefined) return null;
  let saved: z.infer<typeof savedSchema>;
  try {
    saved = savedSchema.parse(JSON.parse(raw));
  } catch {
    storage.remove(storageKey);
    return null;
  }
  if (
    saved.serverUrl !== getBaseUrl() ||
    saved.appLevel !== apiCompatibilityLevel ||
    saved.appVersion !== appVersion
  ) {
    storage.remove(storageKey);
    return null;
  }
  return {
    problem: saved.problem,
    serverVersion: saved.serverVersion,
    message: saved.message,
    sticky: saved.sticky,
    notified: saved.notified,
  };
};

let state = loadSaved();
const listeners = new Set<() => void>();

const setState = (next: ApiCompatibilityState | null) => {
  state = next;
  if (next) {
    storage.set(
      storageKey,
      JSON.stringify({
        serverUrl: getBaseUrl(),
        appLevel: apiCompatibilityLevel,
        appVersion,
        ...next,
      }),
    );
  } else {
    storage.remove(storageKey);
  }
  for (const listener of listeners) listener();
};

let revision = 0;
let latestHealthCheck = 0;
let lastBackgroundRefreshAt: number | null = null;

const applyVerdict = ({
  verdict,
  serverVersion,
  message,
  sticky,
  userRequested,
}: {
  verdict: ApiCompatibilityProblem | "ok" | null;
  serverVersion: string | null;
  message: string | null | undefined;
  sticky: boolean;
  userRequested: boolean;
}) => {
  if (verdict === null) return;
  const nextMessage = message === undefined ? (state?.message ?? null) : message;
  if (verdict === "ok") {
    if (!state) return;
    if (!state.sticky || userRequested) {
      setState(null);
      return;
    }
    if (
      serverVersion !== null &&
      state.serverVersion !== null &&
      state.serverVersion !== serverVersion
    ) {
      setState(null);
      return;
    }
    if (
      state.serverVersion !== (serverVersion ?? state.serverVersion) ||
      state.message !== nextMessage
    ) {
      setState({
        ...state,
        serverVersion: serverVersion ?? state.serverVersion,
        message: nextMessage,
      });
    }
    return;
  }
  const nextSticky = sticky || (state?.problem === verdict && state.sticky);
  if (
    state?.problem === verdict &&
    (serverVersion === null || state.serverVersion === serverVersion) &&
    state.message === nextMessage &&
    state.sticky === nextSticky
  ) {
    return;
  }
  setState({
    problem: verdict,
    serverVersion: serverVersion ?? (state?.problem === verdict ? state.serverVersion : null),
    message: nextMessage,
    sticky: nextSticky,
    notified: state?.problem === verdict && state.notified,
  });
};

export const refreshApiCompatibility = async ({ userRequested }: { userRequested: boolean }) => {
  const startedAt = revision;
  latestHealthCheck += 1;
  const healthCheck = latestHealthCheck;
  const server = getBaseUrl();
  const { verdict, serverVersion, message, announcements } = await checkServerCompatibility(server);
  if (getBaseUrl() !== server) return verdict;
  if (announcements && healthCheck === latestHealthCheck) saveAnnouncements(announcements);
  if (revision === startedAt) {
    applyVerdict({ verdict, serverVersion, message, sticky: false, userRequested });
  }
  return verdict;
};

export const refreshApiCompatibilityInBackground = async (now = Date.now()) => {
  if (lastBackgroundRefreshAt !== null && now - lastBackgroundRefreshAt < 5 * 60_000) return null;
  lastBackgroundRefreshAt = now;
  return refreshApiCompatibility({ userRequested: false });
};

export const apiCompatibilityFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const server = getBaseUrl();
  const response = await fetch(input, withApiCompatibilityHeader({ ...init, credentials: "omit" }));
  if (getBaseUrl() !== server) return response;
  const { verdict, message, sticky } = await readApiCompatibilityResponse(response);
  if (getBaseUrl() !== server) return response;
  if (verdict !== null && verdict !== "ok") revision += 1;
  applyVerdict({ verdict, serverVersion: null, message, sticky, userRequested: false });
  if (sticky && state?.serverVersion === null) {
    void refreshApiCompatibility({ userRequested: false });
  }
  return response;
};

export const getApiCompatibility = () => state;

export const clearApiCompatibility = () => setState(null);

export const markApiCompatibilityNotified = () => {
  if (state && !state.notified) setState({ ...state, notified: true });
};

export const useApiCompatibility = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
