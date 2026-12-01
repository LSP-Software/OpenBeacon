import { useCalendars } from "expo-localization";
import { localeUses24HourClock } from "@openbeacon/client-core/timelineClock.ts";

export const useUses24HourClock = () =>
  useCalendars()[0]?.uses24hourClock ?? localeUses24HourClock();
