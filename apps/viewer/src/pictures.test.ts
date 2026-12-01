import { afterEach, describe, expect, jest, spyOn, test } from "bun:test";
import type { DecryptedImageResult } from "@openbeacon/client-core/imageDecryptor.ts";
import {
  encryptImage,
  encryptImageKey,
  type EpochKeyMaterial,
  generateGroupEpochKey,
} from "@openbeacon/encryption";

Object.assign(globalThis, { window: globalThis });

const { QueryClient, QueryObserver } = await import("@tanstack/react-query");
const { createPictureLoader, pictureQueryKey, pictureQueryOptions, releaseRemovedPictures } =
  await import("./pictures.ts");

const groupId = "group-1";
const epochId = "epoch-1";
const fileA = "0d6c8c2e-2b1a-4c55-9a4e-6f1b2f3c4d5e";
const fileB = "7f0a1b2c-3d4e-4f50-8a6b-7c8d9e0f1a2b";
const urlFor = (fileName: string) => `https://cdn.example/images/group/${fileName}`;
const bytes = new Uint8Array(Array.from({ length: 64 }, (_, index) => index));

const groupWithPicture = (epochKey: EpochKeyMaterial, fileName: string) => {
  const { blob, key } = encryptImage({ bytes, fileName, ownerId: groupId, purpose: "group-image" });
  return {
    blob,
    group: {
      id: groupId,
      image: urlFor(fileName),
      imageKey: encryptImageKey({
        epochId,
        epochKey,
        fileName,
        groupId,
        imageKey: key,
        kind: "group-image-key",
        ownerId: groupId,
        senderDeviceId: "device-1",
      }),
      members: [],
    },
  };
};

const pictureLoader = () => {
  const epochKey = generateGroupEpochKey();
  const served = new Map<string, Uint8Array>();
  const loader = createPictureLoader({
    download: async (url) => {
      const blob = served.get(url);
      if (!blob) throw new Error("Not found");
      return blob;
    },
    resolveEpochKey: async () => epochKey,
  });
  const load = (fileName: string) => {
    const { blob, group } = groupWithPicture(epochKey, fileName);
    served.set(group.image, blob);
    return loader.load({ groups: [group], url: group.image });
  };
  return { load, loader };
};

afterEach(() => {
  jest.useRealTimers();
});

describe("decrypted pictures", () => {
  test("a picture whose query is dropped is freed and decrypted again next time", async () => {
    const revoked = spyOn(URL, "revokeObjectURL");
    const { load, loader } = pictureLoader();
    const queryClient = new QueryClient();
    const stop = releaseRemovedPictures({
      pictures: loader,
      queryCache: queryClient.getQueryCache(),
    });

    const first = await load(fileA);
    queryClient.setQueryData(pictureQueryKey(urlFor(fileA)), first);
    const kept = await load(fileA);
    queryClient.removeQueries({ queryKey: pictureQueryKey(urlFor(fileA)) });
    const again = await load(fileA);

    expect(first.status).toBe("ready");
    expect(kept).toEqual(first);
    expect(revoked.mock.calls.map(([url]) => url)).toEqual([
      first.status === "ready" ? first.uri : "",
    ]);
    expect(again.status === "ready" && again.uri).not.toBe(first.status === "ready" && first.uri);
    stop();
    revoked.mockRestore();
  });

  test("a picture decrypted twice at once keeps only the newer copy", async () => {
    const revoked = spyOn(URL, "revokeObjectURL");
    const epochKey = generateGroupEpochKey();
    const { blob, key } = encryptImage({
      bytes,
      fileName: fileA,
      ownerId: groupId,
      purpose: "group-image",
    });
    const wrapped = () =>
      encryptImageKey({
        epochId,
        epochKey,
        fileName: fileA,
        groupId,
        imageKey: key,
        kind: "group-image-key",
        ownerId: groupId,
        senderDeviceId: "device-1",
      });
    let finishDownloads = () => {};
    const downloadsFinished = new Promise<void>((resolve) => {
      finishDownloads = resolve;
    });
    const loader = createPictureLoader({
      download: async () => {
        await downloadsFinished;
        return blob;
      },
      resolveEpochKey: async () => epochKey,
    });
    const loadWith = (imageKey: ReturnType<typeof wrapped>) =>
      loader.load({
        groups: [{ id: groupId, image: urlFor(fileA), imageKey, members: [] }],
        url: urlFor(fileA),
      });

    const loads = [loadWith(wrapped()), loadWith(wrapped())];
    finishDownloads();
    const uris = (await Promise.all(loads)).flatMap((result) =>
      result.status === "ready" ? [result.uri] : [],
    );
    const kept = await loadWith(wrapped());
    const keptUri = kept.status === "ready" ? kept.uri : "";

    expect(uris).toHaveLength(2);
    expect(uris).toContain(keptUri);
    expect(revoked.mock.calls.map(([uri]) => uri)).toEqual(uris.filter((uri) => uri !== keptUri));
    revoked.mockRestore();
  });

  test("signing out frees every picture", async () => {
    const revoked = spyOn(URL, "revokeObjectURL");
    const { load, loader } = pictureLoader();
    const queryClient = new QueryClient();
    const stop = releaseRemovedPictures({
      pictures: loader,
      queryCache: queryClient.getQueryCache(),
    });

    for (const fileName of [fileA, fileB]) {
      queryClient.setQueryData(pictureQueryKey(urlFor(fileName)), await load(fileName));
    }
    queryClient.clear();

    expect(revoked).toHaveBeenCalledTimes(2);
    stop();
    revoked.mockRestore();
  });

  test("a picture that couldn't be fetched is tried again a minute later", async () => {
    jest.useFakeTimers();
    const results: DecryptedImageResult[] = [
      { status: "unavailable" },
      { status: "ready", uri: "blob:picture" },
    ];
    let loads = 0;
    const observer = new QueryObserver(
      new QueryClient(),
      pictureQueryOptions({
        load: async () => results[Math.min(loads++, results.length - 1)] ?? { status: "no-key" },
        url: urlFor(fileA),
      }),
    );
    const seen: (string | undefined)[] = [];
    const stop = observer.subscribe(({ data }) => seen.push(data?.status));

    for (let elapsed = 0; elapsed <= 3 * 60_000; elapsed += 1_000) {
      await new Promise((resolve) => setImmediate(resolve));
      jest.advanceTimersByTime(1_000);
    }
    stop();

    expect(loads).toBe(2);
    expect(seen.at(-1)).toBe("ready");
  });
});
