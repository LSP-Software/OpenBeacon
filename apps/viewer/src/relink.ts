import { TRPCClientError } from "@trpc/client";

export class EpochKeyUnreadableError extends Error {
  readonly epochs: readonly { epochId: string; groupId: string }[];

  constructor(epochs: readonly { epochId: string; groupId: string }[]) {
    super(
      `This web viewer can't open the latest key for ${epochs.map(({ groupId }) => `group ${groupId}`).join(", ")}.`,
    );
    this.epochs = epochs;
  }
}

export const isPastExpiry = (expiresAt: string, now = new Date()) =>
  new Date(expiresAt).getTime() <= now.getTime();

export const describeExpiryTime = (expiresAt: string, now = new Date()) => {
  const expiry = new Date(expiresAt);
  const time = expiry.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  if (expiry.toDateString() === now.toDateString()) return time;
  if (expiry.toDateString() === tomorrow.toDateString()) return `${time} tomorrow`;
  return `${time} on ${expiry.toLocaleDateString(undefined, { day: "numeric", month: "long" })}`;
};

export const sessionEnded = (error: unknown) => {
  if (!(error instanceof TRPCClientError)) return false;
  const data: unknown = error.data;
  if (typeof data !== "object" || data === null) return false;
  return (
    ("reason" in data && data.reason === "VIEWER_RELINK_NEEDED") ||
    ("code" in data && data.code === "UNAUTHORIZED") ||
    ("httpStatus" in data && data.httpStatus === 401)
  );
};

export const needsRelink = (error: unknown) =>
  error instanceof EpochKeyUnreadableError || sessionEnded(error);
