import { View } from "react-native";
import { DecryptedAvatarImage } from "../image/DecryptedAvatarImage.tsx";
import { Avatar, AvatarFallback } from "../ui/Avatar.tsx";
import { Text } from "../ui/Text.tsx";

export const TimelineAvatar = ({
  person,
  size,
}: {
  person: { color: string; image: string | null; initials: string; name: string };
  size: number;
}) => (
  <View
    accessibilityElementsHidden
    importantForAccessibility="no-hide-descendants"
    className="rounded-full p-[2px]"
    style={{ backgroundColor: person.color }}
  >
    <Avatar alt={person.name} style={{ height: size - 4, width: size - 4 }}>
      <DecryptedAvatarImage url={person.image} />
      <AvatarFallback style={{ backgroundColor: person.color }}>
        <Text
          className="font-bold text-white"
          maxFontSizeMultiplier={1}
          style={{ fontSize: size * 0.38, lineHeight: size * 0.52 }}
        >
          {person.initials}
        </Text>
      </AvatarFallback>
    </Avatar>
  </View>
);
