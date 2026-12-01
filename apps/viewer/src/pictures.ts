import {
  createImageDecryptor,
  ImageGoneError,
  imageKeySources,
} from "@openbeacon/client-core/imageDecryptor.ts";
import { imageFileNameFromUrl } from "@openbeacon/client-core/imageFileName.ts";
import type { StoredImageKey } from "@openbeacon/client-core/imageKeyTypes.ts";
import type { EpochKeyResolver } from "./groups.ts";

const DOWNLOAD_TIMEOUT_MS = 30_000;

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
  };
};

export type PictureLoader = ReturnType<typeof createPictureLoader>;
