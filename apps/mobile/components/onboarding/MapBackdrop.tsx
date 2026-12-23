import Svg, { Path, Rect } from "react-native-svg";
import { useColors } from "../../lib/theme.ts";

export const MapBackdrop = () => {
  const { isDark, palette } = useColors();
  const road = isDark ? palette["border-strong"] : "#FFFFFF";
  return (
    <Svg width="100%" height="100%" viewBox="0 0 350 210" preserveAspectRatio="xMidYMid slice">
      <Rect width={350} height={210} fill={palette.container} />
      <Rect x={150} y={24} width={78} height={62} rx={14} fill={isDark ? "#24382B" : "#D5EBC9"} />
      <Path
        d="M-10 170 C60 150 70 60 120 40 S200 -10 220 -20"
        stroke={isDark ? "#24405A" : "#B9DCF5"}
        strokeWidth={16}
        fill="none"
      />
      <Path
        d="M-10 110 L360 90 M90 -10 L130 220 M260 -10 L240 220 M-10 190 L360 170 M180 90 L190 220"
        stroke={road}
        strokeWidth={8}
        fill="none"
      />
      <Path
        d="M-10 50 L360 30 M30 -10 L50 220 M310 -10 L320 220"
        stroke={road}
        strokeWidth={4}
        fill="none"
      />
    </Svg>
  );
};
