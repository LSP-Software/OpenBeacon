import { tryCatch } from "@openbeacon/shared";
import { saveJoinLinkForAfterSetup } from "../lib/pendingJoinCode.ts";

const decodeSegment = (segment: string) => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

const routeSegments = (path: string) => {
  const withoutScheme = path.replace(/^[a-z][a-z\d+.-]*:\/\//i, "").split(/[?#]/)[0] ?? "";
  const kept: string[] = [];
  for (const segment of withoutScheme.split("/").map(decodeSegment)) {
    if (segment === "..") kept.pop();
    else if (segment && segment !== ".") kept.push(segment);
  }
  return kept;
};

export const redirectSystemPath = async ({ path, initial }: { path: string; initial: boolean }) => {
  if (/^openbeacon:\/\/\/?google-deletion(?:[/?#]|$)/i.test(path)) return initial ? "/" : null;
  if (/(?:^|\/)account\/(?:link-web-viewer|add-device)$/i.test(routeSegments(path).join("/"))) {
    return "/account/devices";
  }
  const saved = await tryCatch(Promise.resolve().then(() => saveJoinLinkForAfterSetup(path)));
  return saved.data ? null : path;
};
