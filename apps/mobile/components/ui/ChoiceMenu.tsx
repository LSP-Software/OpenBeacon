import {
  AssistChip,
  DropdownMenu,
  DropdownMenuItem,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import { Picker, Text as SwiftText } from "@expo/ui/swift-ui";
import {
  accessibilityLabel as accessibilityLabelModifier,
  pickerStyle,
  tag,
} from "@expo/ui/swift-ui/modifiers";
import { useState } from "react";
import { Platform } from "react-native";
import { useColors } from "../../lib/theme.ts";
import { AndroidHost, IosHost } from "./NativeHost.tsx";

export const ChoiceMenu = <T,>({
  accessibilityLabel,
  onChange,
  options,
  selected,
}: {
  accessibilityLabel: string;
  onChange: (value: T) => void;
  options: readonly { label: string; value: T }[];
  selected: T;
}) => {
  const { palette } = useColors();
  const [open, setOpen] = useState(false);
  const selectedIndex = options.findIndex((option) => option.value === selected);

  if (Platform.OS === "ios") {
    return (
      <IosHost matchContents>
        <Picker
          label={accessibilityLabel}
          selection={selectedIndex}
          onSelectionChange={(index) => {
            const option = options[index];
            if (option) onChange(option.value);
          }}
          modifiers={[pickerStyle("menu"), accessibilityLabelModifier(accessibilityLabel)]}
        >
          {options.map((option, index) => (
            <SwiftText key={option.label} modifiers={[tag(index)]}>
              {option.label}
            </SwiftText>
          ))}
        </Picker>
      </IosHost>
    );
  }

  return (
    <AndroidHost matchContents>
      <DropdownMenu color={palette.card} expanded={open} onDismissRequest={() => setOpen(false)}>
        <DropdownMenu.Trigger>
          <AssistChip
            border={{ color: palette["border-strong"], width: 1 }}
            colors={{ containerColor: palette.card, labelColor: palette.foreground }}
            onClick={() => setOpen(true)}
          >
            <AssistChip.Label>
              <ComposeText maxLines={1}>{options[selectedIndex]?.label ?? ""}</ComposeText>
            </AssistChip.Label>
          </AssistChip>
        </DropdownMenu.Trigger>
        <DropdownMenu.Items>
          {options.map((option) => (
            <DropdownMenuItem
              key={option.label}
              elementColors={{
                textColor: option.value === selected ? palette["primary-text"] : palette.foreground,
              }}
              onClick={() => {
                setOpen(false);
                onChange(option.value);
              }}
            >
              <DropdownMenuItem.Text>
                <ComposeText>{option.label}</ComposeText>
              </DropdownMenuItem.Text>
            </DropdownMenuItem>
          ))}
        </DropdownMenu.Items>
      </DropdownMenu>
    </AndroidHost>
  );
};
