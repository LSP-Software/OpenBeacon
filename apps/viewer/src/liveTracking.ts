import { createMapTrackingSession } from "@openbeacon/client-core/mapTracking.ts";
import { createMapTrackingDecryptPoint } from "@openbeacon/client-core/mapTrackingDecrypt.ts";
import type {
  LiveMapPosition,
  MapTrackingDeps,
  MapTrackingStatus,
} from "@openbeacon/client-core/mapTrackingTypes.ts";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ViewerApi } from "./api.ts";
import type { EpochKeyResolver } from "./groups.ts";

const INITIAL_STATUS: MapTrackingStatus = {
  connection: "ok",
  groups: {},
  membership: "loading",
  undecryptable: [],
};

type MembershipList = Awaited<ReturnType<ViewerApi["groupMembership"]["list"]["query"]>>;

export const createViewerTrackingDeps = ({
  getLatest,
  listGroups,
  onGroups,
  poll,
  reportError,
  resolveEpochKey,
}: Pick<MapTrackingDeps, "getLatest" | "poll"> & {
  listGroups: (signal: AbortSignal) => Promise<MembershipList>;
  onGroups: (groups: MembershipList) => void;
  reportError: (error: unknown) => void;
  resolveEpochKey: EpochKeyResolver;
}): MapTrackingDeps => {
  const decryptPoint = createMapTrackingDecryptPoint({ resolveEpochKey });
  const reported = <T>(request: Promise<T>) =>
    request.catch((error: unknown) => {
      reportError(error);
      throw error;
    });

  return {
    clearEpochKeys: (groupId) => {
      if (groupId) decryptPoint.clearGroup(groupId);
      else decryptPoint.clear();
    },
    decryptPoint,
    getLatest: (groupId, signal) => reported(getLatest(groupId, signal)),
    listGroups: async (signal) => {
      const groups = await reported(listGroups(signal));
      onGroups(groups);
      return groups;
    },
    now: () => Date.now(),
    poll: (input, signal) => reported(poll(input, signal)),
    schedule: (callback, delayMs) => {
      const timeoutId = setTimeout(callback, delayMs);
      return { cancel: () => clearTimeout(timeoutId) };
    },
  };
};

export const useLiveTracking = ({
  api,
  onGroups,
  reportError,
  resolveEpochKey,
}: {
  api: ViewerApi;
  onGroups: (groups: MembershipList) => void;
  reportError: (error: unknown) => void;
  resolveEpochKey: EpochKeyResolver;
}) => {
  const [tracking, setTracking] = useState<{
    positions: LiveMapPosition[];
    status: MapTrackingStatus;
  }>({ positions: [], status: INITIAL_STATUS });
  const sessionRef = useRef<ReturnType<typeof createMapTrackingSession> | null>(null);
  const onGroupsRef = useRef(onGroups);
  onGroupsRef.current = onGroups;

  useEffect(() => {
    const session = createMapTrackingSession(
      createViewerTrackingDeps({
        getLatest: (groupId, signal) => api.groupTracking.getLatest.query({ groupId }, { signal }),
        listGroups: (signal) => api.groupMembership.list.query(undefined, { signal }),
        onGroups: (groups) => onGroupsRef.current(groups),
        poll: (input, signal) => api.groupTracking.poll.query(input, { signal }),
        reportError,
        resolveEpochKey,
      }),
    );
    sessionRef.current = session;
    const unsubscribe = session.subscribe(() => {
      setTracking({ positions: session.getLivePositions(), status: session.getStatus() });
    });
    const syncVisible = () => session.setActive(document.visibilityState === "visible");
    syncVisible();
    document.addEventListener("visibilitychange", syncVisible);
    return () => {
      document.removeEventListener("visibilitychange", syncVisible);
      unsubscribe();
      session.destroy();
      sessionRef.current = null;
    };
  }, [api, reportError, resolveEpochKey]);

  const dropRemovedDevices = useCallback(
    (input: { activeDeviceIds: ReadonlySet<string>; groupId: string }) => {
      sessionRef.current?.dropRemovedDevices(input);
    },
    [],
  );

  return { ...tracking, dropRemovedDevices };
};
