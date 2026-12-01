import { tryCatch } from "@openbeacon/shared";
import { z } from "zod";
import { signOutViewerSession, signOutViewerSessionOnClose } from "./api.ts";
import type { KeyStore, ViewerKeys } from "./keyStore.ts";

const LINK_KEY = "openbeacon.viewer.link";
const SIGN_OUT_KEY = "openbeacon.viewer.signOutPending";
const SIGN_OUT_FAILED_KEY = "openbeacon.viewer.signOutFailed";

const announcementSchema = z.object({
  kind: z.enum(["linked", "ended"]),
  linkId: z.string().min(1),
});

export const createViewerSession = ({
  channel,
  keyStore,
  settings,
  storage,
}: {
  channel: Pick<BroadcastChannel, "addEventListener" | "postMessage" | "removeEventListener">;
  keyStore: KeyStore;
  settings: { keepInMemory: (memory: boolean) => void; wipe: () => void };
  storage: Pick<Storage, "getItem" | "removeItem" | "setItem">;
}) => {
  let keys: ViewerKeys | null = null;
  let closeSignOut: { linkId: string; server: string } | null = null;
  let ending: Promise<ViewerKeys | null> | null = null;
  let cookieWork: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();

  const publish = () => {
    for (const listener of listeners) listener();
  };

  const isCurrent = (linkId: string) => {
    const current = storage.getItem(LINK_KEY);
    return current === null || current === linkId;
  };

  const inTurn = <T>(work: () => Promise<T>) => {
    const turn = cookieWork.then(work);
    cookieWork = turn.catch(() => undefined);
    return turn;
  };

  const settle = (linkId: string) => {
    for (const key of [SIGN_OUT_KEY, SIGN_OUT_FAILED_KEY]) {
      if (storage.getItem(key) === linkId) storage.removeItem(key);
    }
    if (closeSignOut?.linkId === linkId) closeSignOut = null;
    publish();
  };

  const signOut = ({ linkId, server }: { linkId: string; server: string }) => {
    if (!isCurrent(linkId)) {
      settle(linkId);
      return Promise.resolve();
    }
    storage.setItem(SIGN_OUT_KEY, linkId);
    publish();
    return inTurn(async () => {
      if (!isCurrent(linkId)) {
        settle(linkId);
        return;
      }
      const response = await tryCatch(signOutViewerSession(server));
      if (response.data && (response.data.ok || response.data.status === 401)) {
        settle(linkId);
      } else if (storage.getItem(SIGN_OUT_KEY) === linkId) {
        storage.setItem(SIGN_OUT_FAILED_KEY, linkId);
        publish();
      }
    });
  };

  const drop = async (link: ViewerKeys) => {
    if (keys?.linkId === link.linkId) keys = null;
    settings.keepInMemory(false);
    await tryCatch(keyStore.wipe(link.linkId));
  };

  const markLinked = (link: { linkId: string; server: string; sharedComputer: boolean }) => {
    storage.setItem(LINK_KEY, link.linkId);
    storage.removeItem(SIGN_OUT_KEY);
    storage.removeItem(SIGN_OUT_FAILED_KEY);
    closeSignOut = link.sharedComputer ? { linkId: link.linkId, server: link.server } : null;
    publish();
  };

  const endLink = async ({ signOut: needsSignOut }: { signOut: boolean }) => {
    const link = keys;
    if (!link) return null;
    const current = isCurrent(link.linkId);
    if (current && needsSignOut) void signOut(link);
    else settle(link.linkId);
    await drop(link);
    if (current) {
      settings.wipe();
      channel.postMessage({ kind: "ended", linkId: link.linkId });
    }
    return link;
  };

  return {
    closeTab: () => {
      const link = closeSignOut;
      closeSignOut = null;
      if (!link || !isCurrent(link.linkId)) return false;
      storage.setItem(SIGN_OUT_KEY, link.linkId);
      void tryCatch(signOutViewerSessionOnClose(link.server));
      if (keys) void drop(keys);
      return true;
    },
    collect: (run: () => Promise<ViewerKeys | null>) =>
      inTurn(async () => {
        const found = await run();
        if (found) markLinked(found);
        return found;
      }),
    end: (options: { signOut: boolean }) => {
      ending ??= endLink(options).finally(() => {
        ending = null;
      });
      return ending;
    },
    linked: async (link: ViewerKeys) => {
      markLinked(link);
      keys = link;
      if (link.sharedComputer) settings.wipe();
      settings.keepInMemory(link.sharedComputer);
      await tryCatch(keyStore.save(link));
      channel.postMessage({ kind: "linked", linkId: link.linkId });
    },
    listen: (onOtherTab: (next: "signIn" | "reload") => void) => {
      const onMessage = (event: MessageEvent) => {
        const announcement = announcementSchema.safeParse(event.data);
        if (!announcement.success) return;
        const { kind, linkId } = announcement.data;
        const link = keys;
        if (kind === "ended" ? link?.linkId !== linkId : link?.linkId === linkId) return;
        if (link) {
          if (closeSignOut?.linkId === link.linkId) closeSignOut = null;
          void drop(link);
        }
        onOtherTab(link?.sharedComputer ? "signIn" : "reload");
      };
      channel.addEventListener("message", onMessage);
      return () => channel.removeEventListener("message", onMessage);
    },
    retryPendingSignOut: async (server: string) => {
      const pending = storage.getItem(SIGN_OUT_KEY);
      if (pending) await signOut({ linkId: pending, server });
    },
    signOutState: () => {
      const pending = storage.getItem(SIGN_OUT_KEY);
      if (pending === null || !isCurrent(pending)) return "none";
      return storage.getItem(SIGN_OUT_FAILED_KEY) === pending ? "failed" : "pending";
    },
    storedKeys: async () => {
      const stored = await tryCatch(keyStore.load());
      const found = stored.error ? null : stored.data;
      if (!found) return null;
      if (isCurrent(found.linkId) && storage.getItem(SIGN_OUT_KEY) !== found.linkId) return found;
      await tryCatch(keyStore.wipe(found.linkId));
      return null;
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      addEventListener("storage", listener);
      return () => {
        listeners.delete(listener);
        removeEventListener("storage", listener);
      };
    },
    unusable: async ({ linkId, server }: { linkId: string; server: string }) => {
      markLinked({ linkId, server, sharedComputer: false });
      channel.postMessage({ kind: "linked", linkId });
      await signOut({ linkId, server });
    },
    use: (link: ViewerKeys) => {
      keys = link;
      settings.keepInMemory(link.sharedComputer);
    },
  };
};
