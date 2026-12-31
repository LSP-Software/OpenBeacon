import { getPendingSharingChanges, hasLocallyPausedSharing } from "./locationSharing.ts";

export const isSharingPausedHere = (
  userId: string | undefined,
  loadedPaused: boolean | undefined,
) => {
  if (!userId) return false;
  if (hasLocallyPausedSharing(userId)) return true;
  const pending = getPendingSharingChanges(userId);
  return !pending.account && !pending.device && loadedPaused === true;
};
