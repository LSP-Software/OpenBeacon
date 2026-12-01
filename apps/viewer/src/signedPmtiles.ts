import { FetchSource, PMTiles, type Protocol } from "pmtiles";

export const pmtilesSourceKey = ({ archiveId, url }: { archiveId: string | null; url: string }) => {
  const unsigned = url.split("?")[0] ?? "";
  return archiveId ? `${unsigned}?archive=${encodeURIComponent(archiveId)}` : unsigned;
};

export const createSignedPmtilesSources = (protocol: Pick<Protocol, "add">) => {
  const signedUrls = new Map<string, { source: FetchSource }>();
  return (signed: { archiveId: string | null; url: string }) => {
    const key = pmtilesSourceKey(signed);
    const existing = signedUrls.get(key);
    if (existing) {
      existing.source = new FetchSource(signed.url);
      return key;
    }
    const current = { source: new FetchSource(signed.url) };
    signedUrls.set(key, current);
    protocol.add(
      new PMTiles({
        getKey: () => key,
        getBytes: (offset, length, signal, etag) =>
          current.source.getBytes(offset, length, signal, etag),
      }),
    );
    return key;
  };
};

export const refreshDelayMs = (refreshAt: string, now = Date.now()) => {
  const at = Date.parse(refreshAt);
  return Number.isNaN(at) ? 0 : Math.max(at - now, 0);
};
