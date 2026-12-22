import { useIsFocused } from "@react-navigation/native";
import * as Location from "expo-location";
import { useEffect, useRef, useState } from "react";
import { runForegroundPermissionedWatch } from "../lib/runForegroundPermissionedWatch.ts";
import type { SelfDeviceLocation } from "../lib/selfDeviceLocation.ts";
import { watchPositionWithLastKnown } from "../lib/watchPositionWithLastKnown.ts";

const KEEP_LAST_LOCATION_MS = 2 * 60_000;

export const useSelfDeviceLocation = (enabled: boolean) => {
  const isFocused = useIsFocused();
  const [location, setLocation] = useState<(SelfDeviceLocation & { cached: boolean }) | null>(null);
  const expiryRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (expiryRef.current !== null) clearTimeout(expiryRef.current);
    },
    [],
  );

  useEffect(() => {
    const cancelExpiry = () => {
      if (expiryRef.current !== null) clearTimeout(expiryRef.current);
      expiryRef.current = null;
    };
    if (!enabled) {
      cancelExpiry();
      setLocation(null);
      return;
    }
    if (!isFocused) return;

    return runForegroundPermissionedWatch({
      createSubscription: (isWanted) =>
        watchPositionWithLastKnown({
          getLastKnownPosition: () =>
            Location.getLastKnownPositionAsync({
              maxAge: KEEP_LAST_LOCATION_MS,
              requiredAccuracy: 100,
            }),
          isWanted,
          onPosition: (position, cached) => {
            cancelExpiry();
            setLocation({
              cached,
              latitude: position.coords.latitude,
              longitude: position.coords.longitude,
              timestamp: new Date(position.timestamp).toISOString(),
            });
          },
          watchPosition: (onPosition) =>
            Location.watchPositionAsync(
              {
                accuracy: Location.Accuracy.High,
                distanceInterval: 5,
                timeInterval: 1_000,
                mayShowUserSettingsDialog: false,
              },
              onPosition,
            ),
        }),
      onInactive: () => {
        setLocation((current) => current && { ...current, cached: true });
        expiryRef.current ??= setTimeout(() => {
          expiryRef.current = null;
          setLocation(null);
        }, KEEP_LAST_LOCATION_MS);
      },
    });
  }, [enabled, isFocused]);

  return location;
};
