import { ClockIcon, EyeOffIcon, HourglassIcon, PauseIcon } from "lucide-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { Platform, View } from "react-native";
import Svg, { Circle, Defs, Path, RadialGradient, Stop } from "react-native-svg";
import { useLocationStale } from "../../hooks/useLocationStale.ts";
import { cn } from "../../lib/cn.ts";
import { type DeviceIcon, deviceIconFor } from "../../lib/deviceIcons.ts";
import type { MapPersonStatus } from "@openbeacon/client-core/mapPeopleTypes.ts";
import { DecryptedAvatarImage } from "../image/DecryptedAvatarImage.tsx";
import { Avatar, AvatarFallback } from "../ui/Avatar.tsx";
import { Text } from "../ui/Text.tsx";
import { Icon } from "../ui/Icon.tsx";

const PIN_SIZE = 48;
const PIN_RADIUS = PIN_SIZE / 2;
const SPOT_LENGTH = 42;
const SPOT_HALF_ANGLE_RAD = (18 * Math.PI) / 180;
const BEAM_COLOR = "#FF1464";
const OUTER_RADIUS = PIN_RADIUS + SPOT_LENGTH;
const OUTER_SIZE = 2 * OUTER_RADIUS;
const CENTER = OUTER_SIZE / 2;
const RING_RADIUS = 20.5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const polar = (radius: number, angleRad: number) => ({
  x: CENTER + radius * Math.sin(angleRad),
  y: CENTER - radius * Math.cos(angleRad),
});

const StatusBadge = ({
  children,
  destructive = false,
  label,
}: {
  children: React.ReactNode;
  destructive?: boolean;
  label: string;
}) => (
  <View
    accessibilityLabel={label}
    className={cn(
      "absolute bottom-0 left-0 size-5 items-center justify-center rounded-full border border-border",
      destructive ? "bg-destructive" : "bg-card",
    )}
  >
    {children}
  </View>
);

const leftOuter = polar(OUTER_RADIUS, -SPOT_HALF_ANGLE_RAD);
const rightOuter = polar(OUTER_RADIUS, SPOT_HALF_ANGLE_RAD);
const SPOTLIGHT_PATH = [
  `M ${CENTER} ${CENTER}`,
  `L ${leftOuter.x} ${leftOuter.y}`,
  `A ${OUTER_RADIUS} ${OUTER_RADIUS} 0 0 1 ${rightOuter.x} ${rightOuter.y}`,
  "Z",
].join(" ");

export const LiveMapMarkerPin = ({
  deviceCount,
  deviceIcon,
  devicePlatform,
  fillColor,
  hasUnreadableUpdate = false,
  headingDegrees = null,
  image,
  initials,
  name,
  onBitmapContentChange,
  reservesHeadingSpace = false,
  ringColor,
  ringColors,
  status,
  timestamp,
}: {
  deviceCount?: number | undefined;
  deviceIcon?: DeviceIcon | undefined;
  devicePlatform?: string | null | undefined;
  fillColor?: string | undefined;
  hasUnreadableUpdate?: boolean;
  headingDegrees?: number | null;
  image: string | null;
  initials: string;
  name: string;
  onBitmapContentChange?: (() => void) | undefined;
  reservesHeadingSpace?: boolean;
  ringColor: string;
  ringColors?: string[] | undefined;
  status?: MapPersonStatus | null | undefined;
  timestamp: string | null;
}) => {
  const isStale = useLocationStale(timestamp);
  const [imageStatusChanges, setImageStatusChanges] = useState(0);
  const refreshBitmap = useEffectEvent(() => onBitmapContentChange?.());

  // biome-ignore lint/correctness/useExhaustiveDependencies: Android draws map pins into a bitmap that needs an explicit refresh when the pin's look changes
  useEffect(() => {
    refreshBitmap();
  }, [hasUnreadableUpdate, imageStatusChanges, isStale]);
  const showHeading = headingDegrees !== null;
  // MapLibre Android packs pin bitmaps into a shared icon atlas, and a bitmap that changes size is suspected of leaving other pins drawing part of it, so the self pin keeps one size
  const size = showHeading || reservesHeadingSpace ? OUTER_SIZE : PIN_SIZE;
  const badgeIcon = deviceIcon ? deviceIconFor(deviceIcon, devicePlatform) : null;

  return (
    <View
      collapsable={false}
      style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}
    >
      {showHeading ? (
        <View
          pointerEvents="none"
          collapsable={false}
          style={{
            position: "absolute",
            width: OUTER_SIZE,
            height: OUTER_SIZE,
            transform: [{ rotate: `${headingDegrees}deg` }],
          }}
        >
          <Svg width={OUTER_SIZE} height={OUTER_SIZE}>
            <Defs>
              <RadialGradient
                id="selfHeadingSpotlight"
                gradientUnits="userSpaceOnUse"
                cx={CENTER}
                cy={CENTER}
                rx={OUTER_RADIUS}
                ry={OUTER_RADIUS}
              >
                <Stop offset="0%" stopColor={BEAM_COLOR} stopOpacity="0.5" />
                <Stop offset="36%" stopColor={BEAM_COLOR} stopOpacity="0.4" />
                <Stop offset="70%" stopColor={BEAM_COLOR} stopOpacity="0.14" />
                <Stop offset="100%" stopColor={BEAM_COLOR} stopOpacity="0" />
              </RadialGradient>
            </Defs>
            <Path d={SPOTLIGHT_PATH} fill="url(#selfHeadingSpotlight)" />
          </Svg>
        </View>
      ) : null}
      {Platform.OS === "android" && onBitmapContentChange ? (
        <Svg
          width={52}
          height={52}
          pointerEvents="none"
          style={{ position: "absolute", left: size / 2 - 26, top: size / 2 - 24 }}
        >
          <Defs>
            <RadialGradient
              id="pinShadow"
              gradientUnits="userSpaceOnUse"
              cx={26}
              cy={26}
              rx={26}
              ry={26}
            >
              <Stop offset="77%" stopColor="#000000" stopOpacity="0.28" />
              <Stop offset="88%" stopColor="#000000" stopOpacity="0.14" />
              <Stop offset="100%" stopColor="#000000" stopOpacity="0" />
            </RadialGradient>
          </Defs>
          <Circle cx={26} cy={26} r={26} fill="url(#pinShadow)" />
        </Svg>
      ) : null}
      <View
        collapsable={false}
        style={{
          width: 46,
          height: 46,
          borderRadius: 23,
          backgroundColor: "#FFFFFF",
          shadowColor: "#000000",
          shadowOffset: { width: 0, height: 2 },
          shadowOpacity: 0.2,
          shadowRadius: 3,
          elevation: 3,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Avatar alt={name} className="size-10" style={status ? { opacity: 0.45 } : undefined}>
          <DecryptedAvatarImage
            url={image}
            {...(onBitmapContentChange ? { fadeDuration: 0 } : {})}
            onLoadingStatusChange={() => setImageStatusChanges((changes) => changes + 1)}
          />
          <AvatarFallback
            className={status ? "bg-neutral-500" : ""}
            style={fillColor && !status ? { backgroundColor: fillColor } : undefined}
          >
            <Text className="font-bold">{initials}</Text>
          </AvatarFallback>
        </Avatar>
        <Svg
          width={46}
          height={46}
          viewBox="0 0 46 46"
          style={{ position: "absolute", left: 0, top: 0 }}
          pointerEvents="none"
        >
          {status ? (
            <Circle
              cx={23}
              cy={23}
              r={RING_RADIUS}
              fill="none"
              stroke="#8A8299"
              strokeWidth={3}
              strokeDasharray="5 4"
            />
          ) : ringColors ? (
            ringColors.map((color, index) => (
              <Circle
                key={color}
                cx={23}
                cy={23}
                r={RING_RADIUS}
                fill="none"
                stroke={color}
                strokeWidth={3}
                strokeDasharray={`${RING_CIRCUMFERENCE / ringColors.length} ${RING_CIRCUMFERENCE}`}
                strokeDashoffset={(-index * RING_CIRCUMFERENCE) / ringColors.length}
                rotation={-90}
                origin="23, 23"
              />
            ))
          ) : (
            <Circle
              cx={23}
              cy={23}
              r={RING_RADIUS}
              fill="none"
              stroke={ringColor}
              strokeWidth={3}
            />
          )}
        </Svg>
        {status === "paused" ? (
          <StatusBadge label="Location sharing paused">
            <Icon as={PauseIcon} size={12} className="text-foreground" />
          </StatusBadge>
        ) : status === "hidden" ? (
          <StatusBadge label="Hidden on the map">
            <Icon as={EyeOffIcon} size={12} className="text-foreground" />
          </StatusBadge>
        ) : status === "waitingForLocation" ? (
          <StatusBadge label="Waiting for location">
            <Icon as={HourglassIcon} size={12} className="text-foreground" />
          </StatusBadge>
        ) : status === "cantLocate" ? (
          <StatusBadge label="Location unknown">
            <Text className="text-[12px] font-bold leading-[14px] text-foreground">?</Text>
          </StatusBadge>
        ) : status === "cantRead" || hasUnreadableUpdate ? (
          <StatusBadge
            destructive
            label={status === "cantRead" ? "Can’t read location" : "Newer location can’t be read"}
          >
            <Text className="text-[12px] font-bold leading-[14px] text-destructive-foreground">
              !
            </Text>
          </StatusBadge>
        ) : isStale ? (
          <StatusBadge label="Location is over 10 minutes old">
            <Icon as={ClockIcon} size={13} className="text-foreground" />
          </StatusBadge>
        ) : null}
        {badgeIcon ? (
          <View
            accessibilityLabel={badgeIcon.label}
            className="absolute bottom-0 right-0 size-5 items-center justify-center rounded-full border border-border bg-card"
          >
            <Icon as={badgeIcon.icon} size={14} className="text-foreground" />
          </View>
        ) : null}
        {deviceCount !== undefined && deviceCount > 1 ? (
          <View
            accessibilityLabel={`${deviceCount} devices here`}
            className="absolute -right-1 -top-1 h-5 min-w-5 items-center justify-center rounded-full border border-border bg-card px-1"
          >
            <Text className="text-[11px] font-bold leading-[13px] text-foreground">
              {deviceCount}
            </Text>
          </View>
        ) : null}
      </View>
    </View>
  );
};
