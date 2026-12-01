import { initialsFromName } from "@openbeacon/client-core/buildLiveMapMarkers.ts";
import { useQuery } from "@tanstack/react-query";
import { useViewer } from "../viewer.tsx";

const usePicture = (url: string | null) => {
  const { pictures, trpc, groups: loadedGroups } = useViewer();
  const { data: polledGroups } = useQuery({
    ...trpc.groupMembership.list.queryOptions(),
    enabled: false,
  });
  const groups = polledGroups ?? loadedGroups;
  const { data } = useQuery({
    queryKey: ["viewerPicture", url],
    enabled: url !== null,
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: () => pictures.load({ groups, url }),
  });
  return data?.status === "ready" ? data.uri : null;
};

const ringBackground = (colors: readonly string[]) => {
  if (colors.length <= 1) return colors[0] ?? "transparent";
  const step = 360 / colors.length;
  return `conic-gradient(${colors
    .map((color, index) => `${color} ${index * step}deg ${(index + 1) * step}deg`)
    .join(", ")})`;
};

export const Avatar = ({
  color,
  image,
  name,
  ring,
  ringColors,
  size,
}: {
  color: string;
  image: string | null;
  name: string;
  ring: number;
  ringColors: readonly string[];
  size: number;
}) => {
  const picture = usePicture(image);
  return (
    <span
      className="flex flex-none items-center justify-center rounded-full"
      style={{ width: size, height: size, padding: ring, background: ringBackground(ringColors) }}
    >
      <span
        className="flex size-full items-center justify-center overflow-hidden rounded-full font-display font-semibold text-white"
        style={{ backgroundColor: color, fontSize: Math.round(size * 0.36) }}
      >
        {picture ? (
          <img src={picture} alt="" className="size-full object-cover" />
        ) : (
          <span aria-hidden="true">{initialsFromName(name)}</span>
        )}
      </span>
    </span>
  );
};
