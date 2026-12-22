import { initialsFromName } from "@openbeacon/client-core/buildLiveMapMarkers.ts";
import { useQuery } from "@tanstack/react-query";
import { pictureQueryOptions } from "../pictures.ts";
import { useViewer } from "../viewer.tsx";

const usePicture = (url: string | null) => {
  const { pictures, trpc, groups: loadedGroups } = useViewer();
  const { data: polledGroups } = useQuery({
    ...trpc.groupMembership.list.queryOptions(),
    enabled: false,
  });
  const groups = polledGroups ?? loadedGroups;
  const { data } = useQuery(
    pictureQueryOptions({ load: () => pictures.load({ groups, url }), url }),
  );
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
  greyed = false,
  image,
  name,
  ring,
  ringColors,
  size,
}: {
  color: string;
  greyed?: boolean | undefined;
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
      style={{
        width: size,
        height: size,
        padding: ring,
        background: ringBackground(greyed ? ["#8A8299"] : ringColors),
        filter: greyed ? "grayscale(1) opacity(0.7)" : undefined,
      }}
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
