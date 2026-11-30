import type { accountRequest } from "./accountSession.ts";
import type { EpochKeyMaterial, PlaceGeometryV1 } from "@openbeacon/encryption";
import { tryCatch } from "@openbeacon/shared";
import { queryOptions, skipToken } from "@tanstack/react-query";
import { Alert } from "./alert.ts";
import { trpcClient } from "./api.ts";
import { ensureDeviceKeyRegistration } from "./deviceKeys.ts";
import { resolveEpochKey } from "./epochKeys.ts";
import { errorReason } from "./errorReason.ts";
import { rotateGroupEpochIfRequired } from "./groupEncryption.ts";
import {
  decryptPlaceGeometry,
  encryptPlaceGeometry,
  type GroupPlace,
  isPlaceEditUnchanged,
  type PlaceEdit,
} from "@openbeacon/client-core/places.ts";
import { userMessage } from "./userMessage.ts";
import { thisDeviceNoun } from "./thisDeviceNoun.ts";

export const loadGroupPlaces = async (
  groupId: string,
  request?: ReturnType<typeof accountRequest>,
): Promise<GroupPlace[]> => {
  const [list, device] = await Promise.all([
    trpcClient.groupPlaces.list.query({ groupId }, request),
    ensureDeviceKeyRegistration(),
  ]);
  const epochKeys = new Map<string, Promise<EpochKeyMaterial | null>>();
  const epochKey = (epochId: string) => {
    const loaded = epochKeys.get(epochId) ?? resolveEpochKey({ device, epochId, groupId });
    epochKeys.set(epochId, loaded);
    return loaded;
  };
  return Promise.all(
    list.places.map(async (place) => {
      const key = await epochKey(place.epochId);
      return {
        ...place,
        geometry: key ? decryptPlaceGeometry({ epochKey: key, groupId, place }) : null,
      };
    }),
  );
};

export const groupPlacesQueryKey = (groupId: string) => ["groupPlaces", groupId] as const;

export const groupPlacesQueryOptions = (groupId: string, userId: string | undefined) =>
  queryOptions({
    queryKey: [...groupPlacesQueryKey(groupId), userId],
    queryFn: userId ? () => loadGroupPlaces(groupId) : skipToken,
    staleTime: 5 * 60_000,
  });

export const savePlace = async ({
  emoji,
  existing,
  geometry,
  groupId,
  name,
}: {
  emoji: string;
  existing: { before: PlaceEdit; expectedCiphertext: string; placeId: string } | null;
  geometry: PlaceGeometryV1;
  groupId: string;
  name: string;
}) => {
  const attempt = async (expectedCiphertext: string | null) => {
    const device = await ensureDeviceKeyRegistration();
    const latest = await trpcClient.groupEpoch.getLatest.query({ groupId });
    if (!latest) throw new Error("This group isn’t ready yet. Try again in a moment.");
    const epochKey = await resolveEpochKey({ device, epochId: latest.epochId, groupId });
    if (!epochKey)
      throw new Error(`This ${thisDeviceNoun()} can’t use this group’s current key yet.`);
    const encrypted = encryptPlaceGeometry({
      epochId: latest.epochId,
      epochKey,
      geometry,
      groupId,
      senderDeviceId: device.deviceId,
    });
    if (existing && expectedCiphertext !== null) {
      return trpcClient.groupPlaces.update.mutate({
        emoji,
        expectedCiphertext,
        geometry: encrypted,
        groupId,
        name,
        placeId: existing.placeId,
      });
    }
    return trpcClient.groupPlaces.create.mutate({ emoji, geometry: encrypted, groupId, name });
  };
  const write = async (expectedCiphertext: string | null) => {
    const first = await tryCatch(attempt(expectedCiphertext));
    if (!first.error) return first.data;
    const reason = errorReason(first.error);
    if (reason === "EPOCH_ROTATION_PENDING") {
      await rotateGroupEpochIfRequired(groupId);
      return attempt(expectedCiphertext);
    }
    if (reason === "EPOCH_NOT_LATEST") return attempt(expectedCiphertext);
    throw first.error;
  };
  const saved = await tryCatch(write(existing?.expectedCiphertext ?? null));
  if (!saved.error) return saved.data;
  if (!existing || errorReason(saved.error) !== "PLACE_CHANGED") throw saved.error;
  const refreshed = await tryCatch(loadGroupPlaces(groupId));
  const current = refreshed.data?.find((place) => place.id === existing.placeId);
  if (
    !current?.geometry ||
    !isPlaceEditUnchanged({
      before: existing.before,
      after: { emoji: current.emoji, geometry: current.geometry, name: current.name },
    })
  )
    throw saved.error;
  return write(current.ciphertext);
};

export const confirmDeletePlace = ({
  groupId,
  name,
  onDeleted,
  onDeleting,
  placeId,
}: {
  groupId: string;
  name: string;
  onDeleted: () => void;
  onDeleting?: (deleting: boolean) => void;
  placeId: string;
}) =>
  Alert.alert(
    `Delete ${name}?`,
    `${name} will be deleted for everyone in the group, along with its recent arrivals and departures.`,
    [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          onDeleting?.(true);
          const result = await tryCatch(trpcClient.groupPlaces.delete.mutate({ groupId, placeId }));
          if (result.error && errorReason(result.error) !== "PLACE_GONE") {
            onDeleting?.(false);
            Alert.alert("Couldn’t delete place", userMessage(result.error));
            return;
          }
          onDeleted();
        },
      },
    ],
  );
