import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ActivityIndicator, Pressable, View } from "react-native";
import { useGroupColorRevision } from "../../hooks/useGroupColorRevision.ts";
import { Alert } from "../../lib/alert.ts";
import { authClient } from "../../lib/auth-client.ts";
import { GROUP_COLOR_NAMES, GROUP_COLOR_PALETTE } from "@openbeacon/client-core/groupColor.ts";
import { getGroupColor } from "../../lib/groupColor.ts";
import { groupColorSyncQueryOptions, saveGroupColor } from "../../lib/groupColorSync.ts";
import { Button } from "../ui/Button.tsx";
import { Text } from "../ui/Text.tsx";
import { userMessage } from "../../lib/userMessage.ts";

export const GroupMapColorPicker = ({ groupId }: { groupId: string }) => {
  const { data: session } = authClient.useSession();
  const userId = session?.user.id;
  useGroupColorRevision();
  const queryClient = useQueryClient();
  const sync = useQuery(groupColorSyncQueryOptions(userId));
  const save = useMutation({
    mutationFn: saveGroupColor,
    onError: async (error) => {
      await queryClient.invalidateQueries({
        queryKey: groupColorSyncQueryOptions(userId).queryKey,
      });
      Alert.alert("Couldn’t save colour", userMessage(error));
    },
  });
  const locked = !userId || !sync.isSuccess || sync.isFetching || save.isPending;
  const selectedColor = save.isPending ? save.variables.color : getGroupColor(groupId);

  return (
    <View className="gap-3 rounded-3xl bg-card p-4">
      <View className="gap-1">
        <Text className="text-foreground font-medium">Map marker colour</Text>
        <Text className="text-tertiary text-sm">
          Used for this group’s ring on the live map. Only you see this colour.
        </Text>
      </View>
      {sync.isError ? (
        <View className="gap-2">
          <Text className="text-destructive-text text-sm">Couldn’t load your saved colour.</Text>
          <Button variant="secondary" onPress={() => sync.refetch()}>
            <Text>Try again</Text>
          </Button>
        </View>
      ) : (
        <View>
          <View className="flex-row flex-wrap gap-3" style={{ opacity: locked ? 0.5 : 1 }}>
            {GROUP_COLOR_PALETTE.map((color) => {
              const selected = selectedColor === color;

              return (
                <Pressable
                  key={color}
                  accessibilityRole="button"
                  accessibilityLabel={GROUP_COLOR_NAMES[color]}
                  accessibilityState={{ selected, disabled: locked }}
                  disabled={locked}
                  hitSlop={6}
                  onPress={() => {
                    if (userId) save.mutate({ userId, groupId, color });
                  }}
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 18,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: color,
                    borderWidth: selected ? 3 : 1,
                    borderColor: selected ? "#1A1025" : "#FFFFFF",
                  }}
                >
                  {save.isPending && selected && <ActivityIndicator size="small" color="#FFFFFF" />}
                </Pressable>
              );
            })}
          </View>
          {sync.isFetching && (
            <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
              <ActivityIndicator className="text-primary" />
            </View>
          )}
        </View>
      )}
    </View>
  );
};
