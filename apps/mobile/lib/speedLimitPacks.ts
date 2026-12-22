import { tryCatch } from "@openbeacon/shared";
import { CryptoDigestAlgorithm, digestStringAsync } from "expo-crypto";
import { File, Paths } from "expo-file-system";
import { getLastKnownPositionAsync } from "expo-location";
import { Platform } from "react-native";
import OpenBeaconTracking from "../modules/openbeacon-tracking/index.ts";
import { trpcClient } from "./api.ts";
import { refreshSpeedLimitPacks } from "./speedLimitRefresh.ts";
import { storage } from "./storage.ts";

const checkedAtKey = "speedLimits.checkedAt";
const regionAtKey = "speedLimits.regionAt";
const waitingForWifiKey = "speedLimits.waitingForWifi";
const attemptsKey = "speedLimits.attempts";
const checkedRegionKey = "speedLimits.checkedRegion";
const boundariesFile = () => new File(Paths.document, "speed-limit-boundaries.json");

export const speedLimitPackBudgetMb = 500;

export const refreshSpeedLimitData = async () => {
  if (Platform.OS !== "android") return;
  await refreshSpeedLimitPacks({
    now: Date.now,
    detectionOn: () => OpenBeaconTracking.isDriveDetectionOn(),
    recording: () => OpenBeaconTracking.isDriveRecording(),
    onWifi: async () => OpenBeaconTracking.isOnUnmeteredNetwork(),
    position: async () => {
      const last = await tryCatch(getLastKnownPositionAsync({ maxAge: 60 * 60 * 1000 }));
      return last.data?.coords ?? null;
    },
    readState: () => ({
      checkedAt: storage.getNumber(checkedAtKey) ?? 0,
      regionAt: storage.getNumber(regionAtKey) ?? 0,
      waitingForWifi: storage.getBoolean(waitingForWifiKey) ?? false,
      attempts: storage.getNumber(attemptsKey) ?? 0,
      checkedRegion: storage.getString(checkedRegionKey) ?? null,
    }),
    writeState: ({ checkedAt, regionAt, waitingForWifi, attempts, checkedRegion }) => {
      storage.set(checkedAtKey, checkedAt);
      storage.set(regionAtKey, regionAt);
      storage.set(waitingForWifiKey, waitingForWifi);
      storage.set(attemptsKey, attempts);
      if (checkedRegion === null) storage.remove(checkedRegionKey);
      else storage.set(checkedRegionKey, checkedRegion);
    },
    readBoundaries: async () => {
      const file = boundariesFile();
      return file.exists ? file.text() : null;
    },
    writeBoundaries: async (text) => {
      boundariesFile().write(text);
    },
    fetchSignedPacks: () => trpcClient.maps.getSignedSpeedLimitPackUrls.query(),
    fetchText: async (url) => {
      const response = await fetch(url);
      if (!response.ok)
        throw new Error(`Speed limit boundaries download failed: ${response.status}`);
      return response.text();
    },
    sha256: (text) => digestStringAsync(CryptoDigestAlgorithm.SHA256, text),
    installed: async () => (await OpenBeaconTracking.speedLimitPacks()).packs,
    noteRegion: (regionId) => OpenBeaconTracking.noteSpeedLimitRegion(regionId),
    download: (request) => OpenBeaconTracking.downloadSpeedLimitPack(request),
  });
};

export const readSpeedLimitDataSize = async () => {
  if (Platform.OS !== "android") return 0;
  const { packs } = await OpenBeaconTracking.speedLimitPacks();
  return packs.reduce((total, pack) => total + pack.size, 0);
};

export const deleteSpeedLimitData = async () => {
  storage.remove(checkedAtKey);
  storage.remove(regionAtKey);
  storage.remove(waitingForWifiKey);
  storage.remove(attemptsKey);
  storage.remove(checkedRegionKey);
  const file = boundariesFile();
  if (file.exists) file.delete();
  if (Platform.OS === "android") await OpenBeaconTracking.deleteSpeedLimitPacks();
};
