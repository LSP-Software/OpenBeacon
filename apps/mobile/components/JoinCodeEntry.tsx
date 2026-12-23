import { tryCatch } from "@openbeacon/shared";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as Clipboard from "expo-clipboard";
import { CheckIcon, ClipboardPasteIcon, QrCodeIcon, XIcon } from "lucide-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { TextInput, View } from "react-native";
import { Alert } from "../lib/alert.ts";
import { cn } from "../lib/cn.ts";
import { joinCodeCharacters, joinInviteFromInput } from "../lib/inviteLink.ts";
import type { ReadInvite } from "../lib/inviteTypes.ts";
import { withOwnScreen } from "../lib/ownScreen.ts";
import { JoinCodeGrid } from "./JoinCodeGrid.tsx";
import { Button } from "./ui/Button.tsx";
import { Icon } from "./ui/Icon.tsx";
import { Text } from "./ui/Text.tsx";

export const JoinCodeEntry = ({
  code,
  onInvite,
  scanOnOpen = false,
  setCode,
}: {
  code: string;
  onInvite: (read: ReadInvite) => void;
  scanOnOpen?: boolean;
  setCode: (code: string) => void;
}) => {
  const [codeFocused, setCodeFocused] = useState(false);
  const [scanning, setScanning] = useState(false);
  const scanned = useRef(false);
  const mounted = useRef(true);
  const [permission, requestPermission] = useCameraPermissions();
  const openCamera = async () => {
    const granted = permission?.granted || (await withOwnScreen(requestPermission)).granted;
    if (!granted) return false;
    scanned.current = false;
    setScanning(true);
    return true;
  };
  const openCameraEvent = useEffectEvent(openCamera);
  const review = (input: string, from: "scan" | "typed") => {
    const read = joinInviteFromInput(input);
    if (!read?.invite) {
      Alert.alert(
        "Invalid code",
        read
          ? `That ${from === "scan" ? "QR code’s" : "invite’s"} server address can’t be used. Ask for a new invite.`
          : from === "scan"
            ? "That QR code isn’t an OpenBeacon invite."
            : "Enter the complete join code.",
      );
      return;
    }
    setScanning(false);
    setCode(read.invite.code);
    onInvite(read);
  };
  const enterCode = (text: string) => {
    const added = text.startsWith(code) ? text.slice(code.length) : text;
    if (added.length <= 1 || /^[0-9a-f\s-]*$/i.test(added)) {
      setCode(joinCodeCharacters(text));
      return;
    }
    if (joinInviteFromInput(added)) review(added, "typed");
    else Alert.alert("Invalid code", "That isn’t a join code or invite link.");
  };
  const paste = async () => {
    const pasted = await tryCatch(Clipboard.getStringAsync());
    if (!mounted.current) return;
    const text = pasted.data?.trim();
    if (pasted.error || !text) {
      Alert.alert("Nothing to paste", "Copy the join code or invite link first.");
      return;
    }
    if (joinInviteFromInput(text)) {
      review(text, "typed");
      return;
    }
    Alert.alert("Invalid code", "That isn’t a join code or invite link.");
  };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (scanOnOpen) void openCameraEvent();
  }, [scanOnOpen]);
  const scan = async () => {
    if (scanning) {
      setScanning(false);
      return;
    }
    if (await openCamera()) return;
    Alert.alert("Camera permission required", "Allow camera access to scan an invitation.");
  };
  return (
    <View className="gap-4">
      <View className="gap-3 rounded-3xl bg-card p-4">
        <View className="flex-row items-center gap-3">
          <View className="size-12 items-center justify-center rounded-lg bg-primary-soft">
            <Icon as={QrCodeIcon} className="text-primary-text size-6" />
          </View>
          <View className="flex-1">
            <Text className="font-semibold">Scan a QR code</Text>
            <Text className="text-sm text-secondary">Point your camera at their invite</Text>
          </View>
          <Button variant="secondary" size="sm" hitSlop={8} onPress={scan}>
            <Text>{scanning ? "Close" : "Scan"}</Text>
          </Button>
        </View>
        {scanning ? (
          <View className="overflow-hidden rounded-lg">
            <CameraView
              style={{ height: 300 }}
              barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
              onBarcodeScanned={({ data }) => {
                if (scanned.current) return;
                scanned.current = true;
                setScanning(false);
                review(data, "scan");
              }}
            />
          </View>
        ) : null}
      </View>
      <View className="flex-row items-center gap-3">
        <View className="h-px flex-1 bg-border" />
        <Text className="text-sm text-tertiary">or</Text>
        <View className="h-px flex-1 bg-border" />
      </View>
      <View className="gap-2">
        <View className="flex-row items-center justify-between">
          <Text variant="label">Join code</Text>
          {code.length === 32 ? (
            <View className="flex-row items-center gap-1">
              <Icon as={CheckIcon} className="text-success size-4" />
              <Text className="text-sm text-secondary">32 of 32</Text>
            </View>
          ) : code ? (
            <Text className="text-sm text-tertiary">{`${code.length} of 32`}</Text>
          ) : null}
        </View>
        <View
          className={cn(
            "flex-row items-center gap-2 rounded-lg border bg-input py-3 pl-4 pr-1",
            codeFocused ? "border-primary" : "border-border-strong",
          )}
        >
          <View className="flex-1">
            <JoinCodeGrid code={code} hidden />
            <TextInput
              accessibilityLabel="Join code"
              accessibilityHint="32 characters, 0 to 9 and A to F"
              value={code}
              selection={{ start: code.length, end: code.length }}
              // Fabric treats a colour of 0 ("transparent") as unset, so the default would show
              selectionColor="#00000001"
              contextMenuHidden
              onChangeText={enterCode}
              onFocus={() => setCodeFocused(true)}
              onBlur={() => setCodeFocused(false)}
              onSubmitEditing={() => review(code, "typed")}
              autoCapitalize="characters"
              autoCorrect={false}
              spellCheck={false}
              autoComplete="off"
              importantForAutofill="no"
              caretHidden
              className="absolute inset-0"
              style={{ color: "#00000001", fontSize: 1 }}
            />
          </View>
          {code ? (
            <Button
              variant="ghost"
              size="sm"
              className="px-3"
              hitSlop={8}
              accessibilityLabel="Clear join code"
              onPress={() => setCode("")}
            >
              <Icon as={XIcon} className="text-primary-text size-5" />
            </Button>
          ) : (
            <Button variant="ghost" size="sm" className="px-3" hitSlop={8} onPress={paste}>
              <Icon as={ClipboardPasteIcon} className="text-primary-text size-4" />
              <Text>Paste</Text>
            </Button>
          )}
        </View>
        <Text className="text-sm text-secondary">
          32 characters, 0–9 and A–F, from the person inviting you. You can paste their invite link
          or message too.
        </Text>
      </View>
      <Button disabled={code.length !== 32} onPress={() => review(code, "typed")}>
        <Text>Continue</Text>
      </Button>
    </View>
  );
};
