import { tryCatch } from "@openbeacon/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CameraView, useCameraPermissions } from "expo-camera";
import { router } from "expo-router";
import { useRef, useState } from "react";
import { Linking, ScrollView, View } from "react-native";
import { ScreenHeader } from "../../components/headers/ScreenHeader.tsx";
import { LoadingIndicator } from "../../components/LoadingIndicator.tsx";
import { Button } from "../../components/ui/Button.tsx";
import { Text } from "../../components/ui/Text.tsx";
import { Alert } from "../../lib/alert.ts";
import { trpc } from "../../lib/api.ts";
import { checkServerCompatibility } from "@openbeacon/client-core/apiCompatibility.ts";
import { getBaseUrl } from "../../lib/currentServer.ts";
import { withOwnScreen } from "../../lib/ownScreen.ts";
import { thisDeviceNoun } from "../../lib/thisDeviceNoun.ts";
import { userMessage } from "../../lib/userMessage.ts";
import { approveViewerLink, readViewerLinkCode, viewerAddress } from "../../lib/viewerLink.ts";

const LinkWebViewerScreen = () => {
  const queryClient = useQueryClient();
  const [permission, requestPermission] = useCameraPermissions();
  const [step, setStep] = useState<"scan" | "confirm" | "approving" | "done">("scan");
  const [link, setLink] = useState<
    Extract<ReturnType<typeof readViewerLinkCode>, { kind: "viewerCode" }>["link"] | null
  >(null);
  const [problem, setProblem] = useState<string | null>(null);
  const scanned = useRef(false);
  const otherServerCode = useRef<string | null>(null);
  const server = getBaseUrl();
  const address = useQuery({
    queryKey: ["viewerAddress", server],
    queryFn: async () => {
      const health = await checkServerCompatibility(server);
      if (!health.viewerUrl) throw new Error("No web viewer address");
      return viewerAddress(health.viewerUrl);
    },
    staleTime: 5 * 60_000,
  });

  const scanAgain = () => {
    scanned.current = false;
    setLink(null);
    setProblem(null);
    setStep("scan");
  };

  const check = (code: string) => {
    if (scanned.current || !address.data || code === otherServerCode.current) return;
    scanned.current = true;
    setProblem(null);
    let read: ReturnType<typeof readViewerLinkCode>;
    try {
      read = readViewerLinkCode(code);
    } catch {
      read = { kind: "notViewerCode" };
    }
    if (read.kind === "otherServer") {
      otherServerCode.current = code;
      Alert.alert(
        "This code is for another server",
        `Open ${address.data} in the browser and scan the code there.`,
        [{ text: "OK", onPress: scanAgain }],
      );
      return;
    }
    if (read.kind === "newerVersion") {
      setProblem(`Update OpenBeacon on this ${thisDeviceNoun()} to link this web viewer.`);
      return;
    }
    if (read.kind === "notViewerCode") {
      setProblem("That isn’t a web viewer code. Scan the code the web viewer shows.");
      return;
    }
    setLink(read.link);
    setStep("confirm");
  };

  const approve = async () => {
    if (!link) return;
    setStep("approving");
    const result = await tryCatch(approveViewerLink(link));
    if (result.error) {
      setStep("confirm");
      Alert.alert("Couldn’t link the web viewer", userMessage(result.error), [
        { text: "OK", onPress: scanAgain },
      ]);
      return;
    }
    if (result.data === "lockedOut") {
      setStep("confirm");
      Alert.alert("Couldn’t link the web viewer", "Too many tries. Wait a moment, then try again.");
      return;
    }
    if (result.data !== "linked") {
      setStep("confirm");
      return;
    }
    setStep("done");
  };

  const finish = () => {
    void queryClient.invalidateQueries({ queryKey: trpc.viewerLink.list.queryKey() });
    router.back();
  };

  return (
    <View className="flex-1 bg-background">
      <ScreenHeader title="Link a web viewer" hideBack={step === "approving"} />
      <ScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-6 px-4 pb-10 pt-2"
        showsVerticalScrollIndicator={false}
      >
        {step === "scan" &&
          (address.isPending ? (
            <LoadingIndicator />
          ) : address.isError ? (
            <View className="gap-4">
              <Text className="text-secondary px-1 text-[15px] leading-5">
                We couldn’t reach your server. Check your connection and try again.
              </Text>
              <Button variant="secondary" onPress={() => address.refetch()}>
                <Text>Try again</Text>
              </Button>
            </View>
          ) : (
            <View className="gap-4">
              <Text className="text-secondary px-1 text-[15px] leading-5">
                Open <Text className="text-foreground font-semibold">{address.data}</Text> on a
                computer, then scan the code it shows.
              </Text>
              {problem && <Text className="text-destructive-text text-base">{problem}</Text>}
              {permission?.granted ? (
                <View
                  accessible
                  accessibilityLabel="Camera. Point it at the code in the web viewer."
                  className="overflow-hidden rounded-3xl"
                >
                  <CameraView
                    style={{ height: 320 }}
                    barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                    onBarcodeScanned={problem ? undefined : ({ data }) => check(data)}
                  />
                </View>
              ) : permission && !permission.canAskAgain ? (
                <View className="gap-4">
                  <Text className="text-secondary px-1 text-[15px] leading-5">
                    OpenBeacon isn’t allowed to use the camera. Turn on camera access in Settings to
                    scan the code.
                  </Text>
                  <Button onPress={() => void tryCatch(Linking.openSettings())}>
                    <Text>Open settings</Text>
                  </Button>
                </View>
              ) : (
                <Button
                  onPress={async () => {
                    if (!(await withOwnScreen(requestPermission)).granted) {
                      Alert.alert(
                        "Camera permission required",
                        "Allow camera access to scan the code in the web viewer.",
                      );
                    }
                  }}
                >
                  <Text>Scan the code</Text>
                </Button>
              )}
              {problem && (
                <Button variant="secondary" onPress={scanAgain}>
                  <Text>Scan again</Text>
                </Button>
              )}
            </View>
          ))}

        {(step === "confirm" || step === "approving") && link && (
          <View className="gap-4">
            <Text className="text-foreground px-1 text-2xl font-bold">Link this web viewer?</Text>
            <Text className="text-secondary px-1 text-[15px] leading-5">
              It will see everything this {thisDeviceNoun()} can see, including location history,
              for 30 days. You can sign it out in Devices at any time.
            </Text>
            <Text className="text-secondary px-1 text-[15px] leading-5">
              Only link a web viewer you opened yourself at{" "}
              <Text className="text-foreground font-semibold">{address.data}</Text>.
            </Text>
            <Button onPress={approve} loading={step === "approving"}>
              <Text>Link</Text>
            </Button>
            <Button
              variant="secondary"
              onPress={() => router.back()}
              disabled={step === "approving"}
            >
              <Text>Cancel</Text>
            </Button>
          </View>
        )}

        {step === "done" && (
          <View className="gap-4">
            <Text className="text-foreground px-1 text-2xl font-bold">Web viewer linked</Text>
            <Text className="text-secondary px-1 text-[15px] leading-5">
              Your map will open in the browser in a moment.
            </Text>
            <Button onPress={finish}>
              <Text>Done</Text>
            </Button>
          </View>
        )}
      </ScrollView>
    </View>
  );
};

export default LinkWebViewerScreen;
