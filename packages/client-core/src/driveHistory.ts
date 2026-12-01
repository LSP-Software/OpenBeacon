import type { DriveRecord } from "@openbeacon/encryption";
import { type DistanceUnit, formatDistance, formatSpeed, type SpeedUnit } from "./units.ts";

export const formatDriveDuration = (seconds: number) => {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
};

export const driveHistoryItems = ({
  drives,
  nameOf,
  units,
}: {
  drives: readonly { driveId: string; record: DriveRecord | null; senderUserId: string }[];
  nameOf: (userId: string) => string;
  units: { distance: DistanceUnit; speed: SpeedUnit };
}) =>
  drives.flatMap(({ driveId, record, senderUserId }) => {
    if (!record) return [];
    const name = nameOf(senderUserId);
    return [
      {
        kind: "drive" as const,
        id: `drive:${senderUserId}:${driveId}`,
        driveId,
        senderUserId,
        at: new Date(record.end.time),
        ...(record.passenger
          ? {
              title: `${name} finished a passenger drive`,
              chips: [],
              note: `${name} marked it “I was a passenger”, so it has no numbers.`,
            }
          : {
              title: `${name} finished a drive`,
              chips: [
                formatDistance(record.distance, units.distance),
                formatDriveDuration(record.duration),
                `Top ${formatSpeed(record.topSpeed, units.speed)}`,
              ],
              note: null,
            }),
      },
    ];
  });
