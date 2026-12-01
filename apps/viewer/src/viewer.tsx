import { checkServerCompatibility } from "@openbeacon/client-core/apiCompatibility.ts";
import { tryCatch } from "@openbeacon/shared";
import { QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createTRPCOptionsProxy } from "@trpc/tanstack-react-query";
import type { AppRouter } from "@openbeacon/api";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import { createApi, type ViewerApi } from "./api.ts";
import { type ViewerCompatibility, viewerCompatibility } from "./compatibility.ts";
import { type ViewerConfig, loadConfig } from "./config.ts";
import { Door, DoorButton, DoorHeading, Lede } from "./components/Door.tsx";
import { NewBuildNotice } from "./components/NewBuildNotice.tsx";
import { SignIn } from "./components/SignIn.tsx";
import {
  createEpochKeyResolver,
  type EpochKeyResolver,
  type LoadedGroup,
  loadGroups,
} from "./groups.ts";
import { createKeyStore, type ViewerKeys } from "./keyStore.ts";
import { isNetworkFailure } from "./networkFailure.ts";
import { fetchLatestBuildId, reloadAdvice, runningBuildId, watchForNewBuild } from "./newBuild.ts";
import { createPictureLoader, type PictureLoader, releaseRemovedPictures } from "./pictures.ts";
import { EpochKeyUnreadableError, isPastExpiry, needsRelink, sessionEnded } from "./relink.ts";
import { createViewerSession } from "./session.ts";
import { keepSettingsInMemory, useSettings, wipeSettings } from "./settings.ts";
import { createUnreadableEpochs } from "./unreadableEpochs.ts";

const viewerSession = createViewerSession({
  channel: new BroadcastChannel("openbeacon-viewer"),
  keyStore: createKeyStore({ indexedDB }),
  settings: { keepInMemory: keepSettingsInMemory, wipe: wipeSettings },
  storage: localStorage,
});

const unreadableEpochs = createUnreadableEpochs(localStorage);

let handleQueryError: (error: unknown) => void = () => {};

export const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: (error) => handleQueryError(error) }),
  defaultOptions: {
    queries: { retry: (failures, error) => failures < 3 && !needsRelink(error) },
  },
});

const ViewerContext = createContext<{
  api: ViewerApi;
  config: ViewerConfig;
  epochUnreadable: (epoch: { epochId: string; groupId: string }) => boolean;
  groups: LoadedGroup[];
  keys: ViewerKeys;
  newBuild: boolean;
  pictures: PictureLoader;
  reportError: (error: unknown) => void;
  resolveEpochKey: EpochKeyResolver;
  signOut: () => Promise<void>;
  trpc: ReturnType<typeof createTRPCOptionsProxy<AppRouter>>;
} | null>(null);

export const useViewer = () => {
  const viewer = useContext(ViewerContext);
  if (!viewer) throw new Error("useViewer needs a linked web viewer.");
  return viewer;
};

type State =
  | { kind: "starting" }
  | { kind: "unreachable" }
  | { kind: "failed" }
  | { kind: "signIn"; again: boolean }
  | { kind: "loading"; keys: ViewerKeys; fresh: boolean }
  | {
      kind: "ready";
      keys: ViewerKeys;
      api: ViewerApi;
      groups: LoadedGroup[];
      pictures: PictureLoader;
      resolveEpochKey: EpochKeyResolver;
      trpc: ReturnType<typeof createTRPCOptionsProxy<AppRouter>>;
    };

const ReloadPage = () => {
  const [advice, setAdvice] = useState<"checking" | "reload" | "wait">("checking");
  useEffect(() => {
    let stopWatching = () => {};
    let stopped = false;
    void (async () => {
      const running = runningBuildId();
      const next = reloadAdvice({ latest: await fetchLatestBuildId(), running });
      if (stopped) return;
      setAdvice(next);
      if (next === "reload") return;
      stopWatching = watchForNewBuild({
        checkEveryMs: 30_000,
        latestBuildId: fetchLatestBuildId,
        onNewBuild: () => location.reload(),
        running,
      });
    })();
    return () => {
      stopped = true;
      stopWatching();
    };
  }, []);

  if (advice === "checking") {
    return (
      <Door>
        <Lede status>Loading.</Lede>
      </Door>
    );
  }
  if (advice === "wait") {
    return (
      <Door>
        <DoorHeading>Updating the web viewer</DoorHeading>
        <Lede status>The web viewer is being updated. Try again in a few minutes.</Lede>
        <DoorButton onClick={() => location.reload()}>Try again</DoorButton>
      </Door>
    );
  }
  return (
    <Door>
      <DoorHeading>Reload the page</DoorHeading>
      <Lede>A newer version of the web viewer is ready.</Lede>
      <DoorButton onClick={() => location.reload()}>Reload</DoorButton>
    </Door>
  );
};

const darkQuery = "(prefers-color-scheme: dark)";

const subscribeToBrowserTheme = (listener: () => void) => {
  const media = matchMedia(darkQuery);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
};

export const useResolvedTheme = () => {
  const { theme } = useSettings();
  const browserDark = useSyncExternalStore(
    subscribeToBrowserTheme,
    () => matchMedia(darkQuery).matches,
  );
  return theme === "system" ? (browserDark ? "dark" : "light") : theme;
};

const useTheme = () => {
  const theme = useResolvedTheme();
  useEffect(() => {
    document.documentElement.dataset["theme"] = theme;
  }, [theme]);
};

export const Viewer = ({ children }: { children: React.ReactNode }) => {
  const [state, setState] = useState<State>({ kind: "starting" });
  const [config, setConfig] = useState<ViewerConfig | null>(null);
  const [compatibility, setCompatibility] = useState<Exclude<ViewerCompatibility, "ok"> | null>(
    null,
  );
  const signOutState = useSyncExternalStore(viewerSession.subscribe, viewerSession.signOutState);
  const [newBuild, setNewBuild] = useState(false);
  useTheme();

  useEffect(
    () =>
      watchForNewBuild({
        checkEveryMs: 10 * 60_000,
        latestBuildId: fetchLatestBuildId,
        onNewBuild: () => setNewBuild(true),
        running: runningBuildId(),
      }),
    [],
  );

  const relink = useCallback(async (error?: unknown) => {
    if (!(await viewerSession.end({ signOut: !sessionEnded(error) }))) return;
    if (error instanceof EpochKeyUnreadableError) unreadableEpochs.relinked(error.epochs);
    queryClient.clear();
    history.replaceState(null, "", location.pathname + location.search);
    setState({ kind: "signIn", again: true });
  }, []);

  const relinkRef = useRef(relink);
  relinkRef.current = relink;

  const showStoredKeys = useCallback(
    async ({ again, server }: { again: boolean; server: string }) => {
      const stored = await viewerSession.storedKeys();
      if (stored) viewerSession.use(stored);
      const keys =
        stored && stored.server === server && !isPastExpiry(stored.expiresAt) ? stored : null;
      if (stored && !keys) await viewerSession.end({ signOut: true });
      queryClient.clear();
      if (keys) setState({ kind: "loading", keys, fresh: false });
      else {
        setState((current) =>
          current.kind === "signIn" ? current : { kind: "signIn", again: again || stored !== null },
        );
      }
    },
    [],
  );

  useEffect(() => {
    handleQueryError = (error) => {
      if (needsRelink(error)) void relinkRef.current(error);
    };
  }, []);

  useEffect(() => {
    void (async () => {
      const loaded = await loadConfig();
      if (!loaded) {
        setState({ kind: "unreachable" });
        return;
      }
      setConfig(loaded);
      const check = viewerCompatibility((await checkServerCompatibility(loaded.server)).verdict);
      if (check === null) {
        setState({ kind: "unreachable" });
        return;
      }
      if (check !== "ok") {
        setCompatibility(check);
        return;
      }
      await viewerSession.retryPendingSignOut(loaded.server);
      await showStoredKeys({ again: false, server: loaded.server });
    })();
  }, [showStoredKeys]);

  useEffect(() => {
    if (state.kind !== "loading" || !config) return;
    let cancelled = false;
    const api = createApi({
      deviceId: state.keys.deviceId,
      onCompatibility: setCompatibility,
      server: config.server,
    });
    const resolveEpochKey = createEpochKeyResolver({ api, keys: state.keys });
    void (async () => {
      const groups = await tryCatch(loadGroups({ api, resolveEpochKey, unreadableEpochs }));
      if (cancelled) return;
      if (groups.error) {
        if (needsRelink(groups.error)) await relinkRef.current(groups.error);
        else setState({ kind: isNetworkFailure(groups.error) ? "unreachable" : "failed" });
        return;
      }
      setState({
        kind: "ready",
        keys: state.keys,
        api,
        groups: groups.data,
        pictures: createPictureLoader({ resolveEpochKey }),
        resolveEpochKey,
        trpc: createTRPCOptionsProxy<AppRouter>({ client: api, queryClient }),
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [state, config]);

  const keys = state.kind === "loading" || state.kind === "ready" ? state.keys : null;
  const pictures = state.kind === "ready" ? state.pictures : null;

  useEffect(() => {
    if (!pictures) return;
    const stopReleasing = releaseRemovedPictures({
      pictures,
      queryCache: queryClient.getQueryCache(),
    });
    return () => {
      stopReleasing();
      pictures.dispose();
    };
  }, [pictures]);

  const reportError = useCallback((error: unknown) => handleQueryError(error), []);

  useEffect(() => {
    if (!keys) return;
    const timer = setInterval(() => {
      if (isPastExpiry(keys.expiresAt)) void relinkRef.current();
    }, 60_000);
    return () => clearInterval(timer);
  }, [keys]);

  useEffect(() => {
    if (!config) return;
    const retry = () => void viewerSession.retryPendingSignOut(config.server);
    let closed = false;
    const onPageHide = () => {
      if (!viewerSession.closeTab()) return;
      unreadableEpochs.clear();
      closed = true;
      flushSync(() => setState({ kind: "signIn", again: true }));
      queryClient.clear();
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted || !closed) return;
      closed = false;
      retry();
    };
    const stopListening = viewerSession.listen((next) => {
      history.replaceState(null, "", location.pathname + location.search);
      if (next === "reload") {
        void showStoredKeys({ again: true, server: config.server });
        return;
      }
      queryClient.clear();
      setState({ kind: "signIn", again: true });
    });
    addEventListener("online", retry);
    addEventListener("pagehide", onPageHide);
    addEventListener("pageshow", onPageShow);
    return () => {
      stopListening();
      removeEventListener("online", retry);
      removeEventListener("pagehide", onPageHide);
      removeEventListener("pageshow", onPageShow);
    };
  }, [config, showStoredKeys]);

  useEffect(() => {
    if (!config || signOutState === "none") return;
    const timer = setInterval(() => void viewerSession.retryPendingSignOut(config.server), 60_000);
    return () => clearInterval(timer);
  }, [config, signOutState]);

  const signOut = useCallback(() => {
    unreadableEpochs.clear();
    return relink();
  }, [relink]);

  if (compatibility) {
    if (compatibility === "reloadPage") return <ReloadPage />;
    return (
      <Door>
        <DoorHeading>
          {config?.selfHosted === false
            ? "We’re updating OpenBeacon"
            : "Your server needs updating"}
        </DoorHeading>
        <Lede>This web viewer needs a newer version of the server. Try again later.</Lede>
        <DoorButton onClick={() => location.reload()}>Try again</DoorButton>
      </Door>
    );
  }

  if (state.kind === "starting") {
    return (
      <Door>
        <Lede status>Loading.</Lede>
      </Door>
    );
  }

  if (state.kind === "failed") {
    return (
      <Door>
        <DoorHeading>Couldn’t load your groups</DoorHeading>
        <Lede>Try again in a minute.</Lede>
        <DoorButton onClick={() => location.reload()}>Try again</DoorButton>
      </Door>
    );
  }

  if (state.kind === "unreachable" || !config) {
    return (
      <Door>
        <DoorHeading>Can’t reach the server</DoorHeading>
        <Lede>Check your connection, then try again.</Lede>
        <DoorButton onClick={() => location.reload()}>Try again</DoorButton>
      </Door>
    );
  }

  if (state.kind === "signIn") {
    return (
      <>
        <SignIn
          again={state.again}
          collect={viewerSession.collect}
          config={config}
          onCompatibility={setCompatibility}
          onLinked={(linked) => {
            void (async () => {
              await viewerSession.linked(linked);
              setState({ kind: "loading", keys: linked, fresh: true });
            })();
          }}
          onUnusableLink={(link) => viewerSession.unusable({ ...link, server: config.server })}
          signOutState={signOutState}
        />
        {newBuild ? (
          <NewBuildNotice className="fixed right-3 bottom-3 left-3 wide:right-auto wide:left-1/2 wide:-translate-x-1/2" />
        ) : null}
      </>
    );
  }

  if (state.kind === "loading") {
    return (
      <Door>
        {state.fresh ? <DoorHeading>Linked</DoorHeading> : null}
        <Lede status>Loading your groups.</Lede>
      </Door>
    );
  }

  return (
    <QueryClientProvider client={queryClient}>
      <ViewerContext.Provider
        value={{
          api: state.api,
          config,
          epochUnreadable: unreadableEpochs.stopped,
          groups: state.groups,
          keys: state.keys,
          newBuild,
          pictures: state.pictures,
          reportError,
          resolveEpochKey: state.resolveEpochKey,
          signOut,
          trpc: state.trpc,
        }}
      >
        {children}
      </ViewerContext.Provider>
    </QueryClientProvider>
  );
};
