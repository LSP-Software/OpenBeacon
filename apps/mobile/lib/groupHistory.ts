import { storage } from "./storage.ts";

const seenKey = (userId: string, groupId: string) => `groupHistory.seenAt.${userId}.${groupId}`;

export const hasUnseenGroupHistory = ({
  groupId,
  latestAt,
  userId,
}: {
  groupId: string;
  latestAt: Date | null;
  userId: string;
}) => {
  if (!latestAt) return false;
  const seenAt = storage.getNumber(seenKey(userId, groupId));
  return seenAt === undefined || latestAt.getTime() > seenAt;
};

export const markGroupHistorySeen = ({
  groupId,
  latestAt,
  userId,
}: {
  groupId: string;
  latestAt: Date | null;
  userId: string;
}) => {
  if (!latestAt || !hasUnseenGroupHistory({ groupId, latestAt, userId })) return;
  storage.set(seenKey(userId, groupId), latestAt.getTime());
};
