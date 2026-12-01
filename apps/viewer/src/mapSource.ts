import { TRPCClientError } from "@trpc/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { addProtocol } from "maplibre-gl";
import { Protocol } from "pmtiles";
import { createSignedPmtilesSources, refreshDelayMs } from "./signedPmtiles.ts";
import { useViewer } from "./viewer.tsx";

const RETRY_SOON_MS = 15_000;

const protocol = new Protocol();
const applySignedUrl = createSignedPmtilesSources(protocol);
let protocolAdded = false;

export const registerPmtilesProtocol = () => {
  if (protocolAdded) return;
  addProtocol("pmtiles", async (params, abortController) => {
    const response = await protocol.tilev4(params, abortController);
    const { data } = response;
    return {
      data: typeof data === "object" && data !== null ? data : new Uint8Array(),
      ...(response.cacheControl ? { cacheControl: response.cacheControl } : {}),
      ...(response.expires ? { expires: response.expires } : {}),
    };
  });
  protocolAdded = true;
};

const queryKey = ["viewerSignedPmtiles"];

export const useSignedPmtilesKey = () => {
  const { api } = useViewer();
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const previous = queryClient.getQueryData<{ archiveId: string | null }>(queryKey);
      const signed = await api.maps.getSignedPmtilesUrl.query(
        previous?.archiveId ? { archiveId: previous.archiveId } : undefined,
        { signal },
      );
      return { ...signed, key: applySignedUrl(signed) };
    },
    staleTime: ({ state }) => (state.data ? refreshDelayMs(state.data.refreshAt) : 0),
    refetchInterval: ({ state }) =>
      state.data ? refreshDelayMs(state.data.refreshAt) || RETRY_SOON_MS : false,
    retry: (failures, error) => {
      const details: unknown = error instanceof TRPCClientError ? error.data : null;
      const code =
        typeof details === "object" && details !== null && "code" in details ? details.code : null;
      return code === "SERVICE_UNAVAILABLE" || (code !== "UNAUTHORIZED" && failures < 4);
    },
    retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 30_000),
  });
  return data?.key ?? null;
};
