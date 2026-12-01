import {
  createImageDecryptor,
  type DecryptedImageResult,
  ImageGoneError,
  imageKeySources,
} from "@openbeacon/client-core/imageDecryptor.ts";
import { imageFileNameFromUrl } from "@openbeacon/client-core/imageFileName.ts";
import type { StoredImageKey } from "@openbeacon/client-core/imageKeyTypes.ts";
import { type QueryCache, queryOptions } from "@tanstack/react-query";
import type { EpochKeyResolver } from "./groups.ts";

const DOWNLOAD_TIMEOUT_MS = 30_000;
const RETRY_MS = 60_000;

export const downloadPicture = async (url: string) => {
  const response = await fetch(url, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  });
  if (response.status === 403 || response.status === 404) {
    throw new ImageGoneError(`Picture download failed with ${response.status}.`);
  }
  if (!response.ok) throw new Error(`Picture download failed with ${response.status}.`);
  return new Uint8Array(await response.arrayBuffer());
};

export const createPictureLoader = ({
  download = downloadPicture,
  resolveEpochKey,
}: {
  download?: (url: string) => Promise<Uint8Array>;
  resolveEpochKey: EpochKeyResolver;
}) => {
  const objectUrls = new Map<string, string>();
  const decryptor = createImageDecryptor({
    cachedUri: (fileName) => objectUrls.get(fileName) ?? null,
    download,
    generation: () => 0,
    getOwnImageKey: async () => null,
    now: Date.now,
    resolveEpochKey,
    writeCached: ({ bytes, fileName }) => {
      const replaced = objectUrls.get(fileName);
      if (replaced) URL.revokeObjectURL(replaced);
      const objectUrl = URL.createObjectURL(new Blob([new Uint8Array(bytes)]));
      objectUrls.set(fileName, objectUrl);
      return objectUrl;
    },
  });

  return {
    dispose: () => {
      for (const objectUrl of objectUrls.values()) URL.revokeObjectURL(objectUrl);
      objectUrls.clear();
    },
    load: ({
      groups,
      url,
    }: {
      groups: readonly {
        id: string;
        image: string | null;
        imageKey: StoredImageKey | null;
        members: readonly {
          image: string | null;
          imageKey: StoredImageKey | null;
          userId: string;
        }[];
      }[];
      url: string | null;
    }) => {
      const fileName = imageFileNameFromUrl(url);
      return decryptor.load({
        sources: fileName ? imageKeySources({ fileName, groups, self: null }) : [],
        url,
      });
    },
    release: (url: string) => {
      const fileName = imageFileNameFromUrl(url);
      const objectUrl = fileName ? objectUrls.get(fileName) : undefined;
      if (!fileName || !objectUrl) return;
      URL.revokeObjectURL(objectUrl);
      objectUrls.delete(fileName);
    },
  };
};

export type PictureLoader = ReturnType<typeof createPictureLoader>;

export const pictureQueryKey = (url: string | null) => ["viewerPicture", url] as const;

const isFinal = (result: DecryptedImageResult | undefined) =>
  result?.status === "ready" || result?.status === "no-picture";

export const pictureQueryOptions = ({
  load,
  url,
}: {
  load: () => Promise<DecryptedImageResult>;
  url: string | null;
}) =>
  queryOptions({
    queryKey: pictureQueryKey(url),
    enabled: url !== null,
    queryFn: load,
    staleTime: ({ state }) => (isFinal(state.data) ? Number.POSITIVE_INFINITY : RETRY_MS),
    refetchInterval: ({ state }) => (state.data && !isFinal(state.data) ? RETRY_MS : false),
  });

export const releaseRemovedPictures = ({
  pictures,
  queryCache,
}: {
  pictures: Pick<PictureLoader, "release">;
  queryCache: QueryCache;
}) =>
  queryCache.subscribe((event) => {
    const [name, url] = event.query.queryKey;
    if (event.type === "removed" && name === "viewerPicture" && typeof url === "string") {
      pictures.release(url);
    }
  });
