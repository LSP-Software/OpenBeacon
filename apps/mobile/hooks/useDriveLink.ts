import type { DriveRecord } from "@openbeacon/encryption";
import { useEffect, useRef, useState } from "react";
import { driveKey, type LoadedDrive } from "@openbeacon/client-core/driveLoad.ts";

export const useDriveLink = ({
  drives,
  isFetching,
  link,
  onHandled,
  open,
  refetch,
}: {
  drives: readonly LoadedDrive[];
  isFetching: boolean;
  link: { driveId: string | null; passenger: boolean; senderUserId: string };
  onHandled: () => void;
  open: (drive: LoadedDrive & { record: DriveRecord }) => void;
  refetch: () => Promise<unknown>;
}) => {
  const [askPassengerFor, setAskPassengerFor] = useState<string | null>(null);
  const handledLink = useRef<string | null>(null);
  const linkRetries = useRef<{ key: string | null; count: number }>({ key: null, count: 0 });
  const key = link.driveId
    ? driveKey({ driveId: link.driveId, senderUserId: link.senderUserId })
    : null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a linked drive opens once, when it has loaded; until then the list is refetched a few times in case it is still uploading
  useEffect(() => {
    if (!key) {
      handledLink.current = null;
      return;
    }
    if (handledLink.current === key) return;
    if (linkRetries.current.key !== key) linkRetries.current = { key, count: 0 };
    const found = drives.find((drive) => driveKey(drive) === key);
    if (found?.record) {
      handledLink.current = key;
      if (link.passenger) setAskPassengerFor(key);
      open({ ...found, record: found.record });
      onHandled();
      return;
    }
    if (isFetching || linkRetries.current.count >= 6) return;
    const timer = setTimeout(() => {
      linkRetries.current.count += 1;
      void refetch();
    }, 10_000);
    return () => clearTimeout(timer);
  }, [drives, isFetching, key]);
  return askPassengerFor;
};
