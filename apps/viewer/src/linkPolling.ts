import { tryCatch } from "@openbeacon/shared";
import type { ViewerKeys } from "./keyStore.ts";
import { CODE_LIFETIME_MS, type LinkRequest } from "./linkFlow.ts";

const POLL_MS = 2_000;
const SLOW_POLL_MS = 10_000;
const SLOW_AFTER_MS = 15 * 60_000;

export const pollForLink = ({
  collect,
  first,
  newCode,
  onCode,
  onFailed,
  onLinked,
}: {
  collect: (code: LinkRequest) => Promise<ViewerKeys | null>;
  first: LinkRequest;
  newCode: () => LinkRequest;
  onCode: (code: LinkRequest) => void;
  onFailed: (code: LinkRequest) => Promise<void>;
  onLinked: (keys: ViewerKeys) => void;
}) => {
  let codes = [first];
  let visibleSince = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let polling = false;
  let stopped = false;

  const hidden = () => document.visibilityState === "hidden";

  const show = (code: LinkRequest) => {
    codes = [code, ...codes.filter((old) => code.createdAt - old.createdAt < 2 * CODE_LIFETIME_MS)];
    onCode(code);
  };

  const schedule = () => {
    clearTimeout(timer);
    if (stopped || hidden()) return;
    const now = Date.now();
    const rotateIn = (codes[0]?.createdAt ?? now) + CODE_LIFETIME_MS - now;
    const pollIn = now - visibleSince < SLOW_AFTER_MS ? POLL_MS : SLOW_POLL_MS;
    timer = setTimeout(() => void poll(), Math.max(0, Math.min(rotateIn, pollIn)));
  };

  const poll = async () => {
    if (stopped || polling || hidden()) return;
    polling = true;
    if (Date.now() - (codes[0]?.createdAt ?? 0) >= CODE_LIFETIME_MS) show(newCode());
    for (const code of codes) {
      const result = await tryCatch(collect(code));
      if (stopped) return;
      if (result.data) {
        stopped = true;
        onLinked(result.data);
        return;
      }
      if (result.error) {
        const current = codes[0] === code;
        codes = codes.filter((other) => other !== code);
        if (current) show(newCode());
        await onFailed(code);
        if (stopped) return;
        break;
      }
    }
    polling = false;
    schedule();
  };

  const onVisibilityChange = () => {
    if (hidden()) {
      clearTimeout(timer);
      return;
    }
    visibleSince = Date.now();
    void poll();
  };

  document.addEventListener("visibilitychange", onVisibilityChange);
  schedule();
  return () => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", onVisibilityChange);
  };
};
