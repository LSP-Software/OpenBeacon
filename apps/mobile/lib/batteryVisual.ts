import { describeBattery } from "@openbeacon/client-core/battery.ts";
import {
  BatteryChargingIcon,
  BatteryFullIcon,
  BatteryIcon,
  BatteryLowIcon,
  BatteryMediumIcon,
} from "lucide-react-native";

const icons = {
  unknown: BatteryIcon,
  charging: BatteryChargingIcon,
  low: BatteryLowIcon,
  medium: BatteryMediumIcon,
  full: BatteryFullIcon,
};

export const getBatteryVisual = (battery: { batteryLevel: number | null; charging: boolean }) => {
  const { level, low, label } = describeBattery(battery);
  return {
    icon: icons[level],
    colorClass: low ? "text-destructive-text" : "text-foreground",
    label,
  };
};
