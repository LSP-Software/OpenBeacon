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
