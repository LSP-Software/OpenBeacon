import { tryCatch } from "@openbeacon/shared";
import { z } from "zod";
import { signOutViewerSession, signOutViewerSessionOnClose } from "./api.ts";
import type { KeyStore, ViewerKeys } from "./keyStore.ts";

const LINK_KEY = "openbeacon.viewer.link";
const SIGN_OUT_KEY = "openbeacon.viewer.signOutPending";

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
  const listeners = new Set<() => void>();

  const publish = () => {
    for (const listener of listeners) listener();
  };

  const isCurrent = (linkId: string) => {
    const current = storage.getItem(LINK_KEY);
    return current === null || current === linkId;
  };

  const settle = (linkId: string) => {
    if (storage.getItem(SIGN_OUT_KEY) === linkId) storage.removeItem(SIGN_OUT_KEY);
    if (closeSignOut?.linkId === linkId) closeSignOut = null;
    publish();
  };

  const signOut = async ({ linkId, server }: { linkId: string; server: string }) => {
    if (!isCurrent(linkId)) {
      settle(linkId);
      return;
    }
    storage.setItem(SIGN_OUT_KEY, linkId);
    publish();
    const response = await tryCatch(signOutViewerSession(server));
    if (response.data && (response.data.ok || response.data.status === 401)) settle(linkId);
  };

  const drop = async (link: ViewerKeys) => {
    if (keys?.linkId === link.linkId) keys = null;
    settings.keepInMemory(false);
    await tryCatch(keyStore.wipe(link.linkId));
  };

  const markLinked = (link: { linkId: string; server: string; sharedComputer: boolean }) => {
    storage.setItem(LINK_KEY, link.linkId);
    storage.removeItem(SIGN_OUT_KEY);
    closeSignOut = link.sharedComputer ? { linkId: link.linkId, server: link.server } : null;
    publish();
  };

  const endLink = async ({ signOut: needsSignOut }: { signOut: boolean }) => {
    const link = keys;
    if (!link) return null;
    const current = isCurrent(link.linkId);
    if (current && needsSignOut) await signOut(link);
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
    signOutPending: () => {
      const pending = storage.getItem(SIGN_OUT_KEY);
      return pending !== null && isCurrent(pending);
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

export type ViewerSession = ReturnType<typeof createViewerSession>;
