import type { ApiCompatibilityProblem } from "@openbeacon/client-core/apiCompatibility.ts";

export type ViewerCompatibility = "ok" | "serverNeedsUpdating" | "reloadPage";

export const viewerCompatibility = (
  verdict: ApiCompatibilityProblem | "ok" | null,
): ViewerCompatibility | null => {
  if (verdict === null) return null;
  if (verdict === "ok") return "ok";
  return verdict === "serverTooOld" ? "serverNeedsUpdating" : "reloadPage";
};
