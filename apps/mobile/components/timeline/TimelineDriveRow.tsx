import { CarIcon, ChevronRightIcon } from "lucide-react-native";
import { Pressable, View } from "react-native";
import { Icon } from "../ui/Icon.tsx";
import { Text } from "../ui/Text.tsx";
import { DriveScoreBadge } from "./DriveBadges.tsx";

export const TimelineDriveRow = ({
  detail,
  note,
  onPress,
  passenger,
  score,
  title,
}: {
  detail: string;
  note: string | null;
  onPress: () => void;
  passenger: boolean;
  score: number | null;
  title: string;
}) => (
  <Pressable
    accessibilityRole="button"
    accessibilityLabel={`${passenger ? "Passenger drive" : "Drive"}, ${title}, ${detail}${score === null ? "" : `, Driving score ${score}`}${note ? `, ${note}` : ""}. Opens the drive.`}
    onPress={onPress}
    className="flex-row items-center gap-3 rounded-2xl bg-primary-soft px-3 py-2.5"
  >
    <Icon as={CarIcon} size={22} className="text-foreground" />
    <View className="flex-1">
      <Text className="font-semibold text-foreground" numberOfLines={1}>
        {passenger ? "Passenger drive" : "Drive"} · {title}
      </Text>
      <Text className="text-sm text-secondary" numberOfLines={2}>
        {detail}
      </Text>
      {note ? <Text className="text-sm text-secondary">{note}</Text> : null}
    </View>
    <DriveScoreBadge score={score} />
    <Icon as={ChevronRightIcon} size={20} className="text-foreground" />
  </Pressable>
);
