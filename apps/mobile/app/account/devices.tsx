import { zodResolver } from "@hookform/resolvers/zod";
import { deviceIconSchema, deviceNameSchema } from "@openbeacon/schemas";
import { tryCatch } from "@openbeacon/shared";
import { useIsFocused } from "@react-navigation/native";
import { useMutation, useMutationState, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useFocusEffect } from "expo-router";
import { MonitorIcon, PlusIcon } from "lucide-react-native";
import { useCallback, useState } from "react";
import { useForm } from "react-hook-form";
import { Pressable, ScrollView, View } from "react-native";
import { z } from "zod";
import { ScreenHeader } from "../../components/headers/ScreenHeader.tsx";
import { LocationSharingCard } from "../../components/LocationSharingCard.tsx";
import { isSharingPaused } from "@openbeacon/shared";
import { LoadingIndicator } from "../../components/LoadingIndicator.tsx";
import { Button } from "../../components/ui/Button.tsx";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "../../components/ui/Dialog.tsx";
import { Icon } from "../../components/ui/Icon.tsx";
import { Input } from "../../components/ui/Input.tsx";
import { ListRow, ListSection } from "../../components/ui/List.tsx";
import { Text } from "../../components/ui/Text.tsx";
import { useLiveTrackingPositions } from "../../hooks/useLiveTrackingPositions.ts";
import { Alert } from "../../lib/alert.ts";
import { type RouterOutputs, trpc } from "../../lib/api.ts";
import { authClient } from "../../lib/auth-client.ts";
import { cn } from "../../lib/cn.ts";
import { serverNow } from "../../lib/locationSharing.ts";
import { deviceIconFor, selectableDeviceIcons } from "../../lib/deviceIcons.ts";
import { shortTimeSince } from "@openbeacon/client-core/timeSince.ts";
import { openScannerFromApp } from "../../lib/scannerEntry.ts";
import { userMessage } from "../../lib/userMessage.ts";
import { thisDeviceNoun } from "../../lib/thisDeviceNoun.ts";

const schema = z.object({ name: deviceNameSchema, icon: deviceIconSchema });

const DevicesScreen = () => {
  const queryClient = useQueryClient();
  const devices = useQuery(trpc.account.listDevices.queryOptions());
  const sharing = useQuery(trpc.account.locationSharing.queryOptions());
  const { data: session } = authClient.useSession();
  const groups = useQuery(trpc.groupMembership.list.queryOptions());
  const { positions } = useLiveTrackingPositions();
  const updateDevice = useMutation(trpc.account.updateDevice.mutationOptions());
  const isFocused = useIsFocused();
  const viewers = useQuery({
    ...trpc.viewerLink.list.queryOptions(),
    refetchInterval: 30_000,
    subscribed: isFocused,
  });
  const signOutViewer = useMutation(trpc.viewerLink.signOut.mutationOptions());
  const pendingViewerSignOuts = useMutationState({
    filters: { mutationKey: trpc.viewerLink.signOut.mutationKey(), status: "pending" },
    select: ({ state }) => ({
      isPaused: state.isPaused,
      sessionId:
        typeof state.variables === "object" &&
        state.variables !== null &&
        "sessionId" in state.variables
          ? state.variables.sessionId
          : null,
    }),
  });
  const refetchViewers = viewers.refetch;
  const [editing, setEditing] = useState<RouterOutputs["account"]["listDevices"][number] | null>(
    null,
  );
  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { name: "", icon: "phone" },
  });
  const selectedIcon = form.watch("icon");

  useFocusEffect(
    useCallback(() => {
      void refetchViewers();
    }, [refetchViewers]),
  );

  const confirmSignOutViewer = (viewer: RouterOutputs["viewerLink"]["list"][number]) => {
    Alert.alert(
      `Sign out ${viewer.browser ?? "this web viewer"}?`,
      "It will stop showing your map straight away. To use it again, link it from a phone.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Sign out",
          style: "destructive",
          onPress: async () => {
            const result = await tryCatch(signOutViewer.mutateAsync({ sessionId: viewer.id }));
            if (result.error) {
              Alert.alert("Couldn’t sign out the web viewer", userMessage(result.error));
              return;
            }
            await queryClient.invalidateQueries({ queryKey: trpc.viewerLink.list.queryKey() });
          },
        },
      ],
    );
  };

  const save = async ({ name, icon }: z.infer<typeof schema>) => {
    if (!editing) return;
    const result = await tryCatch(updateDevice.mutateAsync({ deviceId: editing.id, name, icon }));
    if (result.error) {
      Alert.alert("Couldn’t update device", userMessage(result.error));
      return;
    }
    await queryClient.invalidateQueries({ queryKey: trpc.account.listDevices.queryKey() });
    void queryClient.invalidateQueries({
      queryKey: trpc.groupMembership.listMemberDevices.pathKey(),
    });
    setEditing(null);
  };

  return (
    <View className="flex-1 bg-background">
      <ScreenHeader title="Devices" />

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="max-h-[90%]">
          <ScrollView
            style={{ flexShrink: 1 }}
            contentContainerClassName="gap-4"
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
          >
            <DialogHeader>
              <DialogTitle>Edit device</DialogTitle>
            </DialogHeader>
            <Input control={form.control} name="name" label="Name" maxLength={40} />
            <View accessibilityRole="radiogroup" className="flex-row flex-wrap gap-3">
              {selectableDeviceIcons.map((icon) => {
                const selected = selectedIcon === icon;
                const option = deviceIconFor(icon, editing?.platform);
                return (
                  <Pressable
                    key={icon}
                    accessibilityRole="radio"
                    accessibilityLabel={option.label}
                    accessibilityState={{ checked: selected }}
                    onPress={() => form.setValue("icon", icon)}
                    className={cn(
                      "size-12 items-center justify-center rounded-full",
                      selected ? "bg-primary-soft" : "bg-container",
                    )}
                  >
                    <Icon
                      as={option.icon}
                      className={selected ? "text-primary-text size-6" : "text-secondary size-6"}
                    />
                  </Pressable>
                );
              })}
            </View>
            <Button onPress={form.handleSubmit(save)} loading={updateDevice.isPending}>
              <Text>Save</Text>
            </Button>
            {editing?.activatedAt ? (
              <LocationSharingCard
                device={devices.data?.find((device) => device.id === editing.id) ?? editing}
              />
            ) : null}
            {editing?.isCurrent ? (
              <Text className="text-tertiary text-sm leading-5">
                To remove this {thisDeviceNoun()}, sign out on the Account tab and choose to remove
                it.
              </Text>
            ) : (
              editing && (
                <Link
                  href={{
                    pathname: "/account/remove-device",
                    params: { deviceId: editing.id },
                  }}
                  onPress={() => setEditing(null)}
                  asChild
                >
                  <Button variant="destructive">
                    <Text>Remove device</Text>
                  </Button>
                </Link>
              )
            )}
          </ScrollView>
        </DialogContent>
      </Dialog>

      {devices.isPending ? (
        <LoadingIndicator />
      ) : devices.isError && !devices.data ? (
        <View className="flex-1 items-center justify-center gap-4 px-6">
          <Text className="text-tertiary text-center">
            We couldn’t load your devices. Check your connection and try again.
          </Text>
          <Button variant="secondary" onPress={() => devices.refetch()}>
            <Text>Try again</Text>
          </Button>
        </View>
      ) : (
        <ScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerClassName="gap-6 px-4 pb-10 pt-2"
          showsVerticalScrollIndicator={false}
        >
          <ListSection footer="Phones and tablets signed in to your account. Tap one to manage location sharing, rename it, change its icon or remove it.">
            {devices.data.map((device) => {
              const lastActive = shortTimeSince(device.lastSeenAt);
              const position = positions.find(
                (item) => item.deviceId === device.id && item.userId === session?.user.id,
              );
              const lastLocationAt = position?.timestamp ?? device.lastLocationAt;
              const lastLocation = lastLocationAt ? shortTimeSince(lastLocationAt) : null;
              return (
                <ListRow
                  key={device.id}
                  title={device.name}
                  icon={deviceIconFor(device.icon, device.platform).icon}
                  iconColor="gray"
                  accessibilityHint="Manage location sharing, edit name and icon, or remove it"
                  onPress={() => {
                    form.reset({ name: device.name, icon: device.icon });
                    setEditing(device);
                  }}
                  subtitle={[
                    device.isCurrent ? `This ${thisDeviceNoun()}` : null,
                    !device.activatedAt ? "Waiting for setup" : null,
                    [
                      device.model,
                      `Added ${device.createdAt.toLocaleDateString(undefined, { dateStyle: "medium" })}`,
                    ]
                      .filter(Boolean)
                      .join(" · "),
                    device.isCurrent || lastActive === "now"
                      ? "Active now"
                      : `Last active ${lastActive} ago`,
                    !device.activatedAt
                      ? "Can’t see anyone’s location until it’s set up"
                      : isSharingPaused(device, serverNow()) ||
                          (sharing.data && isSharingPaused(sharing.data.account, serverNow()))
                        ? "Location sharing paused"
                        : groups.data?.length === 0
                          ? "Not sharing with any group"
                          : [
                              lastLocation === null
                                ? "No location shared yet"
                                : lastLocation === "now"
                                  ? "Location updated now"
                                  : `Location updated ${lastLocation} ago`,
                              position && position.battery.level !== null
                                ? `Battery ${position.battery.level}%`
                                : null,
                            ]
                              .filter(Boolean)
                              .join(" · "),
                  ]
                    .filter(Boolean)
                    .join("\n")}
                />
              );
            })}
          </ListSection>
          <ListSection>
            <ListRow
              title="Add a device"
              icon={PlusIcon}
              iconColor="blue"
              href="/account/add-device"
              onPress={() => openScannerFromApp("addDevice")}
            />
          </ListSection>
          <ListSection title="Web viewers">
            <ListRow
              title="Link a web viewer"
              icon={PlusIcon}
              iconColor="blue"
              href="/account/link-web-viewer"
              onPress={() => openScannerFromApp("linkWebViewer")}
            />
            {viewers.isPending ? (
              <ListRow title="Loading web viewers…" icon={MonitorIcon} iconColor="gray" />
            ) : viewers.isError && !viewers.data ? (
              <ListRow
                title="Couldn’t load web viewers"
                subtitle="Check your connection and try again."
                icon={MonitorIcon}
                iconColor="gray"
                trailing={
                  <Button size="sm" variant="secondary" onPress={() => refetchViewers()}>
                    <Text>Try again</Text>
                  </Button>
                }
              />
            ) : null}
            {viewers.data?.map((viewer) => {
              const signingOut = pendingViewerSignOuts.find(
                ({ sessionId }) => sessionId === viewer.id,
              );
              return (
                <ListRow
                  key={viewer.id}
                  title={
                    viewer.browser
                      ? `${viewer.browser.charAt(0).toUpperCase()}${viewer.browser.slice(1)}`
                      : "Web viewer"
                  }
                  icon={MonitorIcon}
                  iconColor="gray"
                  subtitle={[
                    `Linked by ${viewer.linkedBy.isCurrent ? `this ${thisDeviceNoun()}` : viewer.linkedBy.name} on ${viewer.linkedAt.toLocaleDateString(undefined, { dateStyle: "medium" })} at ${viewer.linkedAt.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`,
                    serverNow() - viewer.lastUsedAt.getTime() < 60 * 60_000
                      ? "Used in the last hour"
                      : `Last used ${shortTimeSince(viewer.lastUsedAt, serverNow())} ago`,
                    signingOut?.isPaused
                      ? "Waiting for connection. This web viewer will be signed out when you’re back online."
                      : null,
                  ]
                    .filter(Boolean)
                    .join("\n")}
                  trailing={
                    <Button
                      size="sm"
                      variant="secondary"
                      accessibilityLabel={`Sign out ${viewer.browser ?? "web viewer"}`}
                      onPress={() => confirmSignOutViewer(viewer)}
                      disabled={signingOut !== undefined}
                    >
                      <Text>Sign out</Text>
                    </Button>
                  }
                />
              );
            })}
          </ListSection>
        </ScrollView>
      )}
    </View>
  );
};

export default DevicesScreen;
