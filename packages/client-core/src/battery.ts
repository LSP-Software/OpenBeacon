export const describeBattery = ({
  batteryLevel,
  charging,
}: {
  batteryLevel: number | null;
  charging: boolean;
}): {
  level: "unknown" | "charging" | "low" | "medium" | "full";
  low: boolean;
  label: string | null;
} => {
  if (batteryLevel === null) {
    return { level: charging ? "charging" : "unknown", low: false, label: null };
  }
  const low = batteryLevel < 20;
  const label = `${batteryLevel}%`;
  if (charging) return { level: "charging", low, label };
  return { level: low ? "low" : batteryLevel <= 60 ? "medium" : "full", low, label };
};
