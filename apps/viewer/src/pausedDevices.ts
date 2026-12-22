import type { GroupDeviceSharingState } from "@openbeacon/shared";
import { useMemo } from "react";

export const usePausedDeviceIds = (
  sharing: readonly GroupDeviceSharingState[] | undefined,
): ReadonlySet<string> => {
  const joined = (sharing ?? [])
    .filter((device) => device.paused)
    .map((device) => device.deviceId)
    .toSorted()
    .join(" ");
  return useMemo(() => new Set(joined === "" ? [] : joined.split(" ")), [joined]);
};
