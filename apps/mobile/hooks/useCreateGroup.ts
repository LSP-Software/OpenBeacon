import type { createGroupSchema } from "@openbeacon/schemas";
import { tryCatch } from "@openbeacon/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { z } from "zod";
import { Alert } from "../lib/alert.ts";
import { trpc } from "../lib/api.ts";
import { buildCreateGroupInput, submitEpochChange } from "../lib/groupEncryption.ts";
import { groupLimitAlert } from "../lib/groupLimitAlert.ts";
import { storeOwnImageKeyInGroup } from "../lib/imageKeys.ts";
import { requestTrackingSync } from "../lib/trackingEvents.ts";
import { userMessage } from "../lib/userMessage.ts";
import { useSingleFlight } from "../lib/useSingleFlight.ts";

export const useCreateGroup = () => {
  const queryClient = useQueryClient();
  const mutation = useMutation(trpc.groupLifecycle.create.mutationOptions());
  const submission = useSingleFlight<"create-group">();

  const createGroup = (
    { name }: z.infer<typeof createGroupSchema>,
    onCreated?: (groupId: string) => void,
  ) =>
    submission.run("create-group", async () => {
      const result = await tryCatch(
        submitEpochChange({
          build: () => buildCreateGroupInput({ name }),
          submit: mutation.mutateAsync,
        }),
      );
      const limit = groupLimitAlert(result.error);
      if (limit) {
        Alert.alert(limit.title, limit.message);
        return;
      }
      if (result.error) {
        Alert.alert("Couldn’t create group", userMessage(result.error));
        return;
      }
      const { newGroup } = result.data;
      queryClient.setQueryData(trpc.groupMembership.list.queryKey(), (previous) => [
        newGroup,
        ...(previous ?? []),
      ]);
      void tryCatch(storeOwnImageKeyInGroup(newGroup.id));
      requestTrackingSync();
      onCreated?.(newGroup.id);
    });

  return { createGroup, creating: submission.isPending };
};
