import { DatePickerDialog } from "@expo/ui/jetpack-compose";
import { DatePicker } from "@expo/ui/swift-ui";
import { datePickerStyle } from "@expo/ui/swift-ui/modifiers";
import { Platform, View } from "react-native";
import { localDayOf } from "@openbeacon/client-core/timelineDays.ts";
import { useColors } from "../../lib/theme.ts";
import { BottomSheet } from "../ui/BottomSheet.tsx";
import { AndroidHost, IosHost } from "../ui/NativeHost.tsx";

export const TimelineDayPicker = ({
  first,
  last,
  onClose,
  onPick,
  selected,
  visible,
}: {
  first: number;
  last: number;
  onClose: () => void;
  onPick: (dayKey: string) => void;
  selected: number;
  visible: boolean;
}) => {
  const { palette } = useColors();

  if (Platform.OS === "ios") {
    return (
      <BottomSheet visible={visible} onClose={onClose}>
        <IosHost matchContents={{ vertical: true }} style={{ width: "100%" }}>
          <DatePicker
            selection={new Date(selected)}
            range={{ end: new Date(last), start: new Date(first) }}
            onDateChange={(date) => {
              onClose();
              onPick(localDayOf(date.getTime()).key);
            }}
            modifiers={[datePickerStyle("graphical")]}
          />
        </IosHost>
      </BottomSheet>
    );
  }

  if (!visible) return null;
  const utcNoon = (time: number) => {
    const date = new Date(time);
    return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), 12));
  };
  return (
    <View pointerEvents="none" className="absolute">
      <AndroidHost matchContents>
        <DatePickerDialog
          color={palette.card}
          confirmButtonLabel="Show day"
          dismissButtonLabel="Cancel"
          elementColors={{
            containerColor: palette.card,
            dayContentColor: palette.foreground,
            disabledDayContentColor: palette["border-strong"],
            headlineContentColor: palette.foreground,
            navigationContentColor: palette.foreground,
            selectedDayContainerColor: palette.action,
            selectedDayContentColor: "#FFFFFF",
            subheadContentColor: palette["text-secondary"],
            titleContentColor: palette["text-secondary"],
            todayContentColor: palette["primary-text"],
            todayDateBorderColor: palette["primary-text"],
            weekdayContentColor: palette["text-secondary"],
          }}
          initialDate={utcNoon(selected).toISOString()}
          onDateSelected={(date) => {
            onClose();
            onPick(
              localDayOf(
                new Date(
                  date.getUTCFullYear(),
                  date.getUTCMonth(),
                  date.getUTCDate(),
                  12,
                ).getTime(),
              ).key,
            );
          }}
          onDismissRequest={onClose}
          selectableDates={{ end: utcNoon(last), start: utcNoon(first) }}
          showVariantToggle={false}
        />
      </AndroidHost>
    </View>
  );
};
