import type { DriveRecord } from "@openbeacon/encryption";
import type { ReactNode } from "react";
import { View } from "react-native";
import type { useGroupDrives } from "../../hooks/useGroupDrives.ts";
import type { LoadedDrive } from "@openbeacon/client-core/driveLoad.ts";
import type { DistanceUnit, SpeedUnit } from "@openbeacon/client-core/units.ts";
import { driverWeekOf, weeklyDrivingReport } from "../../lib/weeklyDrivingReport.ts";
import { Text } from "../ui/Text.tsx";
import { ProblemNote } from "./ProblemNote.tsx";
import { WeeklyDrivingReport } from "./WeeklyDrivingReport.tsx";

export const TimelineWeekView = ({
  detectionOffText,
  deviceId,
  groupName,
  header,
  isOwn,
  name,
  onOpen,
  onSeeAll,
  onStep,
  personId,
  query,
  rowOf,
  top,
  units,
  visibleFrom,
  weekStep,
}: {
  detectionOffText: string | null;
  deviceId: string | null;
  groupName: string;
  header: ReactNode;
  isOwn: boolean;
  name: string;
  onOpen: (drive: LoadedDrive & { record: DriveRecord }) => void;
  onSeeAll: () => void;
  onStep: (weeks: number) => void;
  personId: string | null;
  query: ReturnType<typeof useGroupDrives>["query"];
  rowOf: (drive: { record: DriveRecord }) => {
    figures: string;
    note: string | null;
    score: number | null;
    title: string;
  };
  top: number;
  units: { distance: DistanceUnit; speed: SpeedUnit };
  visibleFrom: number | null;
  weekStep: number;
}) => {
  if (personId === null) {
    return (
      <View
        className="absolute inset-x-0 bottom-0 items-center bg-background px-6 pt-10"
        style={{ top }}
      >
        <Text className="text-center text-tertiary">
          Choose someone above to see their week of driving.
        </Text>
      </View>
    );
  }
  const weekDrives = (query.data?.drives ?? []).filter(
    (drive) => drive.senderUserId === personId && drive.senderDeviceId === deviceId,
  );
  const weekOffset =
    weekDrives
      .flatMap((drive) => (drive.record ? [drive.record] : []))
      .sort((first, second) => second.start.time - first.start.time)[0]?.utcOffsetMinutes ??
    -new Date().getTimezoneOffset();
  const thisMonday = driverWeekOf(Date.now(), weekOffset).monday;
  const report = query.data
    ? weeklyDrivingReport({
        drives: weekDrives,
        monday: thisMonday + weekStep * 7,
        now: Date.now(),
        offsetMinutes: weekOffset,
        visibleFrom,
      })
    : null;
  return (
    <WeeklyDrivingReport
      canGoForward={weekStep < 0}
      detectionOffText={detectionOffText}
      footer={
        query.isError ? (
          <ProblemNote
            message="Couldn’t load drives. Check your connection and try again."
            loading={query.isFetching}
            onRetry={() => void query.refetch()}
          />
        ) : null
      }
      groupName={groupName}
      header={header}
      isOwn={isOwn}
      loading={query.isPending}
      name={name}
      onOpen={onOpen}
      onSeeAll={onSeeAll}
      onStep={onStep}
      report={report}
      rowOf={rowOf}
      thisMonday={thisMonday}
      top={top}
      units={units}
    />
  );
};
