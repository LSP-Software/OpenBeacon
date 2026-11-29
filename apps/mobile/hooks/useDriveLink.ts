import type { DriveRecord } from "@openbeacon/encryption";
import { useEffect, useRef, useState } from "react";
import type { LoadedDrive } from "../lib/driveLoad.ts";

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
  link: { driveId: string | null; passenger: boolean };
  onHandled: () => void;
  open: (drive: LoadedDrive & { record: DriveRecord }) => void;
  refetch: () => Promise<unknown>;
}) => {
  const [askPassengerFor, setAskPassengerFor] = useState<string | null>(null);
  const handledLink = useRef<string | null>(null);
  const linkRetries = useRef<{ driveId: string | null; count: number }>({
    driveId: null,
    count: 0,
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: a linked drive opens once, when it has loaded; until then the list is refetched a few times in case it is still uploading
  useEffect(() => {
    const { driveId } = link;
    if (!driveId) {
      handledLink.current = null;
      return;
    }
    if (handledLink.current === driveId) return;
    if (linkRetries.current.driveId !== driveId) linkRetries.current = { driveId, count: 0 };
    const found = drives.find((drive) => drive.driveId === driveId);
    if (found?.record) {
      handledLink.current = driveId;
      if (link.passenger) setAskPassengerFor(driveId);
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
  }, [drives, isFetching, link.driveId]);
  return askPassengerFor;
};
