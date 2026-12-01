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
import { createApi, signOutViewerSession, type ViewerApi } from "./api.ts";
import { type ViewerCompatibility, viewerCompatibility } from "./compatibility.ts";
import { type ViewerConfig, loadConfig } from "./config.ts";
import { Door, DoorButton, DoorHeading, Lede } from "./components/Door.tsx";
import { SignIn } from "./components/SignIn.tsx";
import {
  createEpochKeyResolver,
  type EpochKeyResolver,
  type LoadedGroup,
  loadGroups,
} from "./groups.ts";
import { createKeyStore, type ViewerKeys } from "./keyStore.ts";
import { isNetworkFailure } from "./networkFailure.ts";
import { createPictureLoader, type PictureLoader, releaseRemovedPictures } from "./pictures.ts";
import { isPastExpiry, needsRelink } from "./relink.ts";
import { useSettings, wipeSettings } from "./settings.ts";

const keyStore = createKeyStore({ indexedDB });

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
  groups: LoadedGroup[];
  keys: ViewerKeys;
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
  useTheme();

  const relink = useCallback(async () => {
    await tryCatch(keyStore.wipe());
    wipeSettings();
    queryClient.clear();
    history.replaceState(null, "", location.pathname + location.search);
    setState({ kind: "signIn", again: true });
  }, []);

  const relinkRef = useRef(relink);
  relinkRef.current = relink;

  useEffect(() => {
    handleQueryError = (error) => {
      if (needsRelink(error)) void relinkRef.current();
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
      const stored = await tryCatch(keyStore.load());
      const keys = stored.error ? null : stored.data;
      if (!keys) {
        setState({ kind: "signIn", again: false });
        return;
      }
      if (keys.server !== loaded.server || isPastExpiry(keys.expiresAt)) {
        await relinkRef.current();
        return;
      }
      setState({ kind: "loading", keys, fresh: false });
    })();
  }, []);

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
      const groups = await tryCatch(loadGroups({ api, resolveEpochKey }));
      if (cancelled) return;
      if (groups.error) {
        if (needsRelink(groups.error)) await relinkRef.current();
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
    if (!keys?.sharedComputer) return;
    const signOutOnClose = () => navigator.sendBeacon(`${keys.server}/api/auth/sign-out`);
    addEventListener("pagehide", signOutOnClose);
    return () => removeEventListener("pagehide", signOutOnClose);
  }, [keys]);

  const signOut = useCallback(async () => {
    if (config) await tryCatch(signOutViewerSession(config.server));
    await relinkRef.current();
  }, [config]);

  if (compatibility) {
    const reload = () => location.reload();
    if (compatibility === "reloadPage") {
      return (
        <Door>
          <DoorHeading>Reload the page</DoorHeading>
          <Lede>A newer version of the web viewer is ready.</Lede>
          <DoorButton onClick={reload}>Reload</DoorButton>
        </Door>
      );
    }
    return (
      <Door>
        <DoorHeading>
          {config?.selfHosted === false
            ? "We’re updating OpenBeacon"
            : "Your server needs updating"}
        </DoorHeading>
        <Lede>This web viewer needs a newer version of the server. Try again later.</Lede>
        <DoorButton onClick={reload}>Try again</DoorButton>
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
      <SignIn
        again={state.again}
        config={config}
        onCompatibility={setCompatibility}
        onLinked={(linked) => {
          void (async () => {
            await tryCatch(keyStore.save(linked));
            setState({ kind: "loading", keys: linked, fresh: true });
          })();
        }}
      />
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
          groups: state.groups,
          keys: state.keys,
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
