import { TRPCClientError } from "@trpc/client";

export const isNetworkFailure = (error: unknown) =>
  error instanceof TRPCClientError && error.data === undefined && error.cause instanceof TypeError;
